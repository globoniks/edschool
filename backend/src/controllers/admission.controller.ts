import { Response, NextFunction } from 'express';
import { z } from 'zod';
import { EnquiryStage, type Prisma } from '@prisma/client';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { AppError } from '../middleware/errorHandler.js';
import { prisma } from '../lib/prisma.js';
import { recordAudit } from '../utils/auditLog.js';
import { assertInSchool } from '../utils/accessScope.js';
import { schoolNow } from '../utils/schoolTime.js';
import { queryEnum, queryString, zDate, zDay, zOptionalEmail, zText } from '../utils/validation.js';

const zOptionalDay = z.union([z.literal('').transform(() => null), zDay]).nullable().optional();
const zRequired = z.string().trim().min(1);

const enquirySchema = z.object({
  firstName: zRequired,
  lastName: zRequired,
  dateOfBirth: zOptionalDay,
  gender: zText,
  gradeSought: zRequired,
  guardianName: zRequired,
  phone: zRequired,
  email: zOptionalEmail,
  source: zText,
  followUpOn: zOptionalDay,
});

const updateSchema = enquirySchema.partial().extend({
  // ADMITTED is missing on purpose: only admitting creates the student it implies.
  stage: z.enum(['NEW', 'CONTACTED', 'VISITED', 'OFFERED', 'LOST']).optional(),
  lostReason: zText,
});

const admitSchema = z.object({
  admissionNumber: zRequired,
  dateOfBirth: zDate,
  gender: zRequired,
  classId: zRequired,
});

const PAGE_SIZE = 25;
const CLOSED: EnquiryStage[] = ['ADMITTED', 'LOST'];

const findEnquiry = async (req: AuthRequest) => {
  const enquiry = await prisma.admissionEnquiry.findFirst({
    where: { id: req.params.id, schoolId: req.user!.schoolId },
  });
  if (!enquiry) throw new AppError('Enquiry not found', 404);
  return enquiry;
};

const authorName = async (userId: string, email: string) => {
  const profile = await prisma.userProfile.findUnique({ where: { userId } });
  return profile ? `${profile.firstName} ${profile.lastName}`.trim() : email;
};

/** GET /api/admissions?stage=&search=&due=true&page= */
export const listEnquiries = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const schoolId = req.user!.schoolId;
    const stage = queryEnum(req.query.stage, EnquiryStage);
    const search = queryString(req.query.search);
    const page = Math.max(1, Math.trunc(Number(req.query.page)) || 1);
    const due: Prisma.AdmissionEnquiryWhereInput = {
      followUpOn: { lte: schoolNow().today },
      stage: { notIn: CLOSED },
    };

    const where: Prisma.AdmissionEnquiryWhereInput = {
      AND: [
        { schoolId },
        stage ? { stage } : {},
        req.query.due === 'true' ? due : {},
        search
          ? {
              OR: ['firstName', 'lastName', 'guardianName', 'phone'].map((field) => ({
                [field]: { contains: search, mode: 'insensitive' },
              })),
            }
          : {},
      ],
    };

    const [enquiries, total, byStage, dueCount] = await Promise.all([
      prisma.admissionEnquiry.findMany({
        where,
        include: { notes: { orderBy: { createdAt: 'desc' } } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
      prisma.admissionEnquiry.count({ where }),
      prisma.admissionEnquiry.groupBy({ by: ['stage'], where: { schoolId }, _count: true }),
      prisma.admissionEnquiry.count({ where: { AND: [{ schoolId }, due] } }),
    ]);

    const counts = Object.fromEntries(Object.values(EnquiryStage).map((s) => [s, 0]));
    byStage.forEach((row) => (counts[row.stage] = row._count));
    res.json({
      enquiries,
      counts,
      dueCount,
      pagination: { page, limit: PAGE_SIZE, total, pages: Math.ceil(total / PAGE_SIZE) },
    });
  } catch (error) {
    next(error);
  }
};

/** POST /api/admissions */
export const createEnquiry = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = enquirySchema.parse(req.body);
    const enquiry = await prisma.admissionEnquiry.create({
      data: { ...data, schoolId: req.user!.schoolId, createdById: req.user!.id },
      include: { notes: true },
    });
    res.status(201).json(enquiry);
  } catch (error) {
    next(error);
  }
};

/** PATCH /api/admissions/:id */
export const updateEnquiry = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = updateSchema.parse(req.body);
    const enquiry = await findEnquiry(req);
    if (enquiry.stage === 'ADMITTED') {
      throw new AppError('This child has been admitted. Edit the student record instead', 400);
    }
    if (data.stage === 'LOST' && !(data.lostReason ?? enquiry.lostReason)) {
      throw new AppError('Say why the enquiry was lost', 400);
    }
    // The stage condition stops an edit from reopening an enquiry admitted meanwhile.
    const { count } = await prisma.admissionEnquiry.updateMany({
      where: { id: enquiry.id, stage: { not: 'ADMITTED' } },
      data: { ...data, ...(data.stage && data.stage !== 'LOST' && { lostReason: null }) },
    });
    if (count === 0) throw new AppError('This child has just been admitted', 409);
    res.json(
      await prisma.admissionEnquiry.findUnique({
        where: { id: enquiry.id },
        include: { notes: { orderBy: { createdAt: 'desc' } } },
      })
    );
  } catch (error) {
    next(error);
  }
};

/** POST /api/admissions/:id/notes */
export const addEnquiryNote = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { content } = z.object({ content: zRequired.max(2000) }).parse(req.body);
    const enquiry = await findEnquiry(req);
    const note = await prisma.enquiryNote.create({
      data: { enquiryId: enquiry.id, content, authorName: await authorName(req.user!.id, req.user!.email) },
    });
    res.status(201).json(note);
  } catch (error) {
    next(error);
  }
};

/** POST /api/admissions/:id/admit - turns the enquiry into a student */
export const admitEnquiry = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = admitSchema.parse(req.body);
    const schoolId = req.user!.schoolId;
    const enquiry = await findEnquiry(req);
    await assertInSchool(schoolId, { classId: data.classId });

    const student = await prisma.$transaction(async (tx) => {
      // Claim it first, so a double click cannot admit the child twice.
      const { count } = await tx.admissionEnquiry.updateMany({
        where: { id: enquiry.id, stage: { not: 'ADMITTED' } },
        data: { stage: 'ADMITTED', followUpOn: null, lostReason: null },
      });
      if (count === 0) throw new AppError('This child has already been admitted', 409);
      const created = await tx.student.create({
        data: {
          ...data,
          schoolId,
          firstName: enquiry.firstName,
          lastName: enquiry.lastName,
          phone: enquiry.phone,
          email: enquiry.email,
        },
        include: { class: true },
      });
      await tx.admissionEnquiry.update({ where: { id: enquiry.id }, data: { studentId: created.id } });
      return created;
    });

    await recordAudit(req, {
      action: 'student.created',
      entity: 'Student',
      entityId: student.id,
      summary: `Admitted student ${student.firstName} ${student.lastName} (${student.admissionNumber}) from an enquiry`,
      metadata: { classId: student.classId, enquiryId: enquiry.id },
    });
    res.status(201).json(student);
  } catch (error) {
    next(error);
  }
};
