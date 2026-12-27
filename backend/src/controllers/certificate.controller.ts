import { Response, NextFunction } from 'express';
import { z } from 'zod';
import { CertificateType, Prisma } from '@prisma/client';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { AppError } from '../middleware/errorHandler.js';
import { prisma } from '../lib/prisma.js';
import { recordAudit } from '../utils/auditLog.js';
import { schoolNow } from '../utils/schoolTime.js';
import { queryEnum, queryString, zDay, zText } from '../utils/validation.js';

const issueSchema = z
  .object({
    studentId: z.string().min(1),
    type: z.nativeEnum(CertificateType),
    purpose: zText, // bonafide: what it is needed for
    conduct: zText,
    reason: zText, // transfer: why the student is leaving
    leavingDate: zDay.optional(),
    remarks: zText,
  })
  .superRefine((data, ctx) => {
    if (data.type !== 'TRANSFER') return;
    if (!data.reason) ctx.addIssue({ code: 'custom', path: ['reason'], message: 'Required for a transfer certificate' });
    if (!data.leavingDate) ctx.addIssue({ code: 'custom', path: ['leavingDate'], message: 'Required for a transfer certificate' });
  });

const PREFIX: Record<CertificateType, string> = { TRANSFER: 'TC', BONAFIDE: 'BC', CHARACTER: 'CC' };

const listInclude = {
  student: { select: { id: true, firstName: true, lastName: true, admissionNumber: true } },
};

const day = (d: Date) => d.toISOString().slice(0, 10);

/** GET /api/certificates?type=&search= - newest first */
export const listCertificates = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const type = queryEnum(req.query.type, CertificateType);
    const search = queryString(req.query.search);
    const contains = { contains: search, mode: 'insensitive' as const };
    res.json(
      await prisma.certificate.findMany({
        where: {
          schoolId: req.user!.schoolId,
          ...(type && { type }),
          ...(search && {
            OR: [
              { serial: contains },
              { student: { OR: [{ firstName: contains }, { lastName: contains }, { admissionNumber: contains }] } },
            ],
          }),
        },
        include: listInclude,
        orderBy: { issuedAt: 'desc' },
        take: 200,
      })
    );
  } catch (error) {
    next(error);
  }
};

/** POST /api/certificates */
export const issueCertificate = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = issueSchema.parse(req.body);
    const schoolId = req.user!.schoolId;
    const { type } = data;

    const student = await prisma.student.findFirst({
      where: { id: data.studentId, schoolId },
      include: {
        class: true,
        school: true,
        parents: { include: { parent: true }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] },
        feePayments: { select: { finalAmount: true, amountPaid: true, status: true } },
      },
    });
    if (!student) throw new AppError('Student not found', 404);
    if (data.leavingDate && data.leavingDate < student.admissionDate && day(data.leavingDate) !== day(student.admissionDate)) {
      throw new AppError('Leaving date is before the admission date', 400);
    }

    // Copied, not looked up later: a reprint must match the paper already handed out.
    const details = {
      schoolName: student.school.name,
      schoolAddress: student.school.address,
      schoolPhone: student.school.phone,
      schoolEmail: student.school.email,
      schoolLogo: student.school.logo,
      studentName: `${student.firstName} ${student.lastName}`,
      admissionNumber: student.admissionNumber,
      gender: student.gender,
      dateOfBirth: day(student.dateOfBirth),
      admissionDate: day(student.admissionDate),
      className: student.class ? [student.class.name, student.class.section].filter(Boolean).join(' - ') : null,
      academicYear: student.class?.academicYear ?? null,
      guardians: student.parents.map((p) => ({
        name: `${p.parent.firstName} ${p.parent.lastName}`,
        relationship: p.relationship,
      })),
      purpose: data.purpose ?? null,
      conduct: data.conduct ?? null,
      remarks: data.remarks ?? null,
      ...(type === 'TRANSFER' && {
        reason: data.reason,
        leavingDate: day(data.leavingDate!),
        // Yes or no only: whoever issues certificates may not be allowed to see fees.
        duesCleared: student.feePayments.every((p) => p.status === 'FAILED' || p.finalAmount - p.amountPaid <= 0),
      }),
    };

    const year = schoolNow().today.getUTCFullYear();
    const certificate = await prisma.$transaction(async (tx) => {
      // One at a time per school, so numbers have no gaps and no duplicates.
      await tx.$queryRaw`SELECT id FROM "School" WHERE id = ${schoolId} FOR UPDATE`;
      if (type === 'TRANSFER') {
        const existing = await tx.certificate.findFirst({
          where: { studentId: student.id, type, cancelledAt: null },
        });
        if (existing) {
          throw new AppError(`Transfer certificate ${existing.serial} has already been issued. Reprint it, or cancel it first`, 409);
        }
        await tx.student.update({ where: { id: student.id }, data: { isActive: false } });
      }
      const last = await tx.certificate.aggregate({ where: { schoolId, type, year }, _max: { number: true } });
      const number = (last._max.number ?? 0) + 1;
      return tx.certificate.create({
        data: {
          schoolId,
          studentId: student.id,
          type,
          year,
          number,
          serial: `${PREFIX[type]}/${year}/${String(number).padStart(4, '0')}`,
          details: details as Prisma.InputJsonValue,
          issuedById: req.user!.id,
        },
        include: listInclude,
      });
    });

    await recordAudit(req, {
      action: 'certificate.issued',
      entity: 'Certificate',
      entityId: certificate.id,
      summary: `Issued ${certificate.serial} to ${details.studentName} (${student.admissionNumber})`,
      metadata: { type, studentId: student.id },
    });
    res.status(201).json(certificate);
  } catch (error) {
    next(error);
  }
};

/** POST /api/certificates/:id/cancel - keeps the record and its number; a cancelled TC readmits the student */
export const cancelCertificate = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { reason } = z.object({ reason: z.string().trim().min(1) }).parse(req.body);
    const certificate = await prisma.certificate.findFirst({
      where: { id: req.params.id, schoolId: req.user!.schoolId },
      include: listInclude,
    });
    if (!certificate) throw new AppError('Certificate not found', 404);

    const updated = await prisma.$transaction(async (tx) => {
      const { count } = await tx.certificate.updateMany({
        where: { id: certificate.id, cancelledAt: null },
        data: { cancelledAt: new Date(), cancelReason: reason },
      });
      if (count === 0) throw new AppError('This certificate is already cancelled', 409);
      if (certificate.type === 'TRANSFER') {
        await tx.student.update({ where: { id: certificate.studentId }, data: { isActive: true } });
      }
      return tx.certificate.findUniqueOrThrow({ where: { id: certificate.id }, include: listInclude });
    });

    await recordAudit(req, {
      action: 'certificate.cancelled',
      entity: 'Certificate',
      entityId: certificate.id,
      summary: `Cancelled ${certificate.serial}: ${reason}`,
    });
    res.json(updated);
  } catch (error) {
    next(error);
  }
};
