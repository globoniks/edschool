import { Response, NextFunction } from 'express';
import { HomeworkStatus, type Prisma } from '@prisma/client';
import { AppError } from '../middleware/errorHandler.js';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { prisma } from '../lib/prisma.js';
import { requireStudent, studentScope, teacherIdOf } from '../utils/accessScope.js';
import { appUrl, APP_ROUTES } from '../utils/appUrl.js';
import { ensureSubmissions, subjectNames } from '../utils/homeworkSubmissions.js';
import { sendPushToUsers } from '../utils/pushNotification.js';
import { queryEnum, queryString, zDate, zText } from '../utils/validation.js';

const createHomeworkSchema = z.object({
  classId: z.string().min(1),
  subjectId: zText,
  title: z.string().trim().min(1),
  description: zText,
  attachments: z.array(z.string()).max(20).optional(),
  dueDate: zDate,
});

const evaluateSchema = z.object({
  marks: z.number().min(0).max(1000).nullable().optional(),
  remarks: zText,
  /** SUBMITTED ticks the work as handed in without marking it; PENDING undoes that. */
  status: z.enum(['PENDING', 'SUBMITTED', 'EVALUATED']).default('EVALUATED'),
});

const homeworkInclude = {
  class: true,
  teacher: { select: { id: true, firstName: true, lastName: true } },
  // Every pupil has a row from the start, so count only work actually handed in.
  _count: { select: { submissions: { where: { status: { in: ['SUBMITTED', 'EVALUATED'] } } } } },
} satisfies Prisma.HomeworkInclude;

async function withSubjects<T extends { subjectId: string | null }>(rows: T[]) {
  const names = await subjectNames(rows.map((r) => r.subjectId));
  return rows.map((r) => ({
    ...r,
    subject: r.subjectId && names.has(r.subjectId) ? { id: r.subjectId, name: names.get(r.subjectId)! } : null,
  }));
}

export const createHomework = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const data = createHomeworkSchema.parse(req.body);
    const schoolId = req.user!.schoolId;
    const teacherId = await teacherIdOf(req);
    if (!teacherId) {
      throw new AppError('Teacher not found', 404);
    }

    const classSubjects = await prisma.classSubject.findMany({
      where: { classId: data.classId, class: { schoolId } },
      select: { subjectId: true, teacherId: true },
    });
    if (classSubjects.length === 0) {
      throw new AppError('This class has no subjects assigned. Assign subjects in Academic > Class setup (Subjects & teachers) first.', 400);
    }
    if (data.subjectId && !classSubjects.some((cs) => cs.subjectId === data.subjectId)) {
      throw new AppError('This subject is not assigned to the class. Assign it in Academic > Class setup first.', 400);
    }
    if (!classSubjects.some((cs) => cs.teacherId === teacherId)) {
      throw new AppError('Teacher does not have access to this class', 403);
    }

    const homework = await prisma.homework.create({
      data: { ...data, schoolId, teacherId, attachments: data.attachments || [] },
      include: homeworkInclude,
    });

    const students = await prisma.student.findMany({
      where: { classId: data.classId, schoolId, isActive: true },
      select: { id: true, classId: true, createdAt: true },
    });
    await ensureSubmissions(students, homework.id);

    const parents = await prisma.parentStudent.findMany({
      where: { studentId: { in: students.map((s) => s.id) } },
      select: { parent: { select: { userId: true } } },
    });
    // Fire-and-forget: never throws, and the teacher needn't wait for it.
    void sendPushToUsers(
      parents.map((p) => p.parent.userId).filter((id): id is string => id !== null),
      {
        title: 'New Homework',
        body: `${data.title} – due ${homework.dueDate.toLocaleDateString('en-IN', { timeZone: 'UTC', dateStyle: 'medium' })}`,
        url: appUrl(APP_ROUTES.parentHomework),
      }
    );

    res.status(201).json((await withSubjects([homework]))[0]);
  } catch (error) {
    next(error);
  }
};

/** Homework the caller may see: teachers their own, parents their children's classes, academic staff all. */
async function homeworkScope(req: AuthRequest): Promise<Prisma.HomeworkWhereInput> {
  const { role, schoolId } = req.user!;
  switch (role) {
    case 'SUPER_ADMIN':
    case 'SCHOOL_ADMIN':
    case 'SUB_ADMIN':
      return { schoolId };
    case 'TEACHER':
      return { schoolId, teacherId: (await teacherIdOf(req)) ?? '' };
    case 'PARENT':
      return { schoolId, class: { students: { some: await studentScope(req) } } };
    default:
      return { id: { in: [] } };
  }
}

export const getHomeworks = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const classId = queryString(req.query.classId);
    const teacherId = queryString(req.query.teacherId);
    const studentId = queryString(req.query.studentId);
    const status = queryEnum(req.query.status, HomeworkStatus);
    const student = studentId ? await requireStudent(req, studentId) : null;

    const homeworks = await prisma.homework.findMany({
      where: {
        AND: [
          await homeworkScope(req),
          {
            ...(classId && { classId }),
            ...(teacherId && { teacherId }),
            ...(status && { status }),
          },
          student ? { classId: student.classId ?? '' } : {},
        ],
      },
      include: {
        ...homeworkInclude,
        submissions: { where: { studentId: student?.id ?? '' } },
      },
      orderBy: { dueDate: 'desc' },
      take: 500,
    });

    const rows = await withSubjects(homeworks);
    res.json(
      rows.map(({ submissions, ...hw }) => (student ? { ...hw, submission: submissions[0] ?? null } : hw))
    );
  } catch (error) {
    next(error);
  }
};

export const getHomeworkSubmissions = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { id } = req.params;
    const { schoolId, role, permissions } = req.user!;

    // A teacher sees submissions to their own homework; a head of department, everyone's.
    const ownOnly = role === 'TEACHER' && !permissions?.includes('hodViewSubmissions');
    const homework = await prisma.homework.findFirst({
      where: { id, schoolId, ...(ownOnly && { teacherId: (await teacherIdOf(req)) ?? '' }) },
    });
    if (!homework) {
      throw new AppError('Homework not found', 404);
    }

    const students = await prisma.student.findMany({
      where: { classId: homework.classId, schoolId, isActive: true },
      select: { id: true, classId: true, createdAt: true },
    });
    await ensureSubmissions(students, id);

    const submissions = await prisma.homeworkSubmission.findMany({
      where: { homeworkId: id },
      include: {
        student: { select: { id: true, firstName: true, lastName: true, admissionNumber: true, photo: true } },
      },
      orderBy: [{ student: { firstName: 'asc' } }, { student: { lastName: 'asc' } }],
    });

    res.json(submissions);
  } catch (error) {
    next(error);
  }
};

export const evaluateHomework = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { id } = req.params;
    const { marks, remarks, status } = evaluateSchema.parse(req.body);

    // Only the teacher who set the homework marks it.
    const submission = await prisma.homeworkSubmission.findFirst({
      where: {
        id,
        homework: { schoolId: req.user!.schoolId, teacherId: (await teacherIdOf(req)) ?? '' },
      },
    });
    if (!submission) {
      throw new AppError('Submission not found', 404);
    }

    const now = new Date();
    const updated = await prisma.homeworkSubmission.update({
      where: { id },
      data: {
        marks,
        remarks,
        status,
        submittedAt: status === 'PENDING' ? null : submission.submittedAt ?? now,
        evaluatedAt: status === 'EVALUATED' ? now : null,
      },
      include: { homework: true, student: true },
    });

    res.json(updated);
  } catch (error) {
    next(error);
  }
};
