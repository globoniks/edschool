import { Response, NextFunction } from 'express';
import { AppError } from '../middleware/errorHandler.js';
import { recordAudit } from '../utils/auditLog.js';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { prisma } from '../lib/prisma.js';
import { appUrl, APP_ROUTES } from '../utils/appUrl.js';
import { PaymentStatus, type Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import { assertInSchool, feeStudentScope } from '../utils/accessScope.js';
import { queryDateRange, queryEnum, queryString, zDate, zText } from '../utils/validation.js';
import { sendPushToUsers } from '../utils/pushNotification.js';
import { money, statusFor } from '../utils/money.js';

const createFeeStructureSchema = z.object({
  name: z.string().trim().min(1),
  type: z.enum(['TUITION', 'TRANSPORT', 'HOSTEL', 'LIBRARY', 'LAB', 'SPORTS', 'OTHER']),
  amount: z.number().positive(),
  classId: zText,
  billingCycle: z.enum(['MONTHLY', 'QUARTERLY', 'YEARLY', 'ONE_TIME']),
  dueDate: z.number().min(1).max(31),
});

const createPaymentSchema = z.object({
  studentId: z.string(),
  feeStructureId: z.string(),
  amount: z.number().positive(),
  discount: z.number().min(0).optional(),
  scholarship: z.number().min(0).optional(),
  dueDate: zDate,
  paymentMethod: zText,
  transactionId: zText,
  remarks: zText,
});

/** Money received against a charge, or a correction to its reference details. */
const updatePaymentSchema = z.object({
  /** Amount being received now; added to what was already paid. */
  receive: z.number().positive().optional(),
  /** Corrects the running total outright, e.g. 0 to undo a mistaken receipt. */
  amountPaid: z.number().min(0).optional(),
  paymentDate: zDate.optional(),
  paymentMethod: zText,
  transactionId: zText,
  remarks: zText,
});

export const createFeeStructure = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const data = createFeeStructureSchema.parse(req.body);
    const schoolId = req.user!.schoolId;
    await assertInSchool(schoolId, { classId: data.classId });

    const feeStructure = await prisma.feeStructure.create({
      data: {
        ...data,
        schoolId,
      },
    });

    res.status(201).json(feeStructure);
  } catch (error) {
    next(error);
  }
};

export const getFeeStructures = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const schoolId = req.user!.schoolId;
    const classId = queryString(req.query.classId);

    // A structure with no class applies to every class.
    const where: Prisma.FeeStructureWhereInput = {
      schoolId,
      isActive: true,
      ...(classId && { OR: [{ classId }, { classId: null }] }),
    };

    const feeStructures = await prisma.feeStructure.findMany({
      where,
      include: {
        _count: {
          select: {
            payments: true,
          },
        },
      },
    });

    res.json(feeStructures);
  } catch (error) {
    next(error);
  }
};

export const createPayment = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const data = createPaymentSchema.parse(req.body);

    await assertInSchool(req.user!.schoolId, {
      studentId: data.studentId,
      feeStructureId: data.feeStructureId,
    });

    const discount = data.discount || 0;
    const scholarship = data.scholarship || 0;
    const finalAmount = money(data.amount - discount - scholarship);
    if (finalAmount < 0) {
      throw new AppError('Discount and scholarship cannot exceed the amount', 400);
    }

    const receiptNumber = `RCP-${Date.now()}-${randomBytes(4).toString('hex').toUpperCase()}`;

    const payment = await prisma.feePayment.create({
      data: {
        ...data,
        discount,
        scholarship,
        finalAmount,
        receiptNumber,
        status: finalAmount <= 0 ? 'PAID' : 'PENDING',
        paymentDate: finalAmount <= 0 ? new Date() : null,
      },
      include: {
        student: true,
        feeStructure: true,
      },
    });

    // Fire-and-forget push to parents of this student
    try {
      const parents = await prisma.parentStudent.findMany({
        where: { studentId: data.studentId },
        include: { parent: { select: { userId: true } } },
      });
      const userIds = parents.map((p) => p.parent.userId).filter((id): id is string => id != null);
      if (userIds.length > 0) {
        sendPushToUsers(userIds, {
          title: 'New Fee',
          body: `${payment.feeStructure.name}: ₹${payment.finalAmount} due ${payment.dueDate.toISOString().slice(0, 10)}.`,
          url: appUrl(APP_ROUTES.parentFees),
        });
      }
    } catch (_) {}

    await recordAudit(req, {
      action: 'fee_payment.created',
      entity: 'FeePayment',
      entityId: payment.id,
      summary:
        `Recorded ${payment.feeStructure.name} of ${payment.finalAmount} ` +
        `(receipt ${payment.receiptNumber}) for ` +
        `${payment.student.firstName} ${payment.student.lastName}`,
      metadata: {
        studentId: data.studentId,
        amount: data.amount,
        discount,
        scholarship,
        finalAmount,
        receiptNumber: payment.receiptNumber,
      },
    });

    res.status(201).json(payment);
  } catch (error) {
    next(error);
  }
};

export const updatePayment = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { id } = req.params;
    const data = updatePaymentSchema.parse(req.body);

    // FeePayment has no schoolId of its own — the tenant comes from the student.
    const payment = await prisma.feePayment.findFirst({
      where: {
        id,
        ...(req.user!.role !== 'SUPER_ADMIN'
          ? { student: { schoolId: req.user!.schoolId } }
          : {}),
      },
    });

    if (!payment) {
      throw new AppError('Payment not found', 404);
    }

    const amountPaid = money(
      (data.amountPaid ?? payment.amountPaid) + (data.receive ?? 0)
    );
    const changesMoney = data.receive !== undefined || data.amountPaid !== undefined;
    if (changesMoney && amountPaid > payment.finalAmount) {
      throw new AppError(
        `Only ₹${money(payment.finalAmount - payment.amountPaid)} is outstanding on this fee`,
        400
      );
    }

    if (changesMoney) {
      // Guarded on the total just read, so two clerks recording a receipt at the
      // same moment can't overwrite one another.
      const { count } = await prisma.feePayment.updateMany({
        where: { id, amountPaid: payment.amountPaid },
        data: {
          amountPaid,
          status: statusFor(payment.finalAmount, amountPaid),
          paymentDate: amountPaid > 0 ? data.paymentDate ?? new Date() : null,
        },
      });
      if (count === 0) {
        throw new AppError('This fee was just updated by someone else. Reload and try again.', 409);
      }
    }

    const updated = await prisma.feePayment.update({
      where: { id },
      data: {
        paymentMethod: data.paymentMethod,
        transactionId: data.transactionId,
        remarks: data.remarks,
      },
      include: {
        student: true,
        feeStructure: true,
      },
    });

    await recordAudit(req, {
      action: 'fee_payment.updated',
      entity: 'FeePayment',
      entityId: updated.id,
      summary:
        `Receipt ${updated.receiptNumber}: paid ${payment.amountPaid} -> ${updated.amountPaid}` +
        ` of ${updated.finalAmount} (${updated.status})`,
      metadata: {
        previousAmountPaid: payment.amountPaid,
        newAmountPaid: updated.amountPaid,
        previousStatus: payment.status,
        newStatus: updated.status,
        paymentMethod: updated.paymentMethod,
        transactionId: updated.transactionId,
      },
    });

    res.json(updated);
  } catch (error) {
    next(error);
  }
};

export const getPayments = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { page, limit } = req.query;
    const studentId = queryString(req.query.studentId);
    const status = queryEnum(req.query.status, PaymentStatus);
    const dueDate = queryDateRange(req.query.startDate, req.query.endDate);
    const search = queryString(req.query.search);

    const where: Prisma.FeePaymentWhereInput = {
      student: {
        AND: [
          await feeStudentScope(req),
          search
            ? {
                OR: [
                  { firstName: { contains: search, mode: 'insensitive' } },
                  { lastName: { contains: search, mode: 'insensitive' } },
                  { admissionNumber: { contains: search, mode: 'insensitive' } },
                ],
              }
            : {},
        ],
      },
      ...(studentId && { studentId }),
      ...(status && { status }),
      ...(dueDate && { dueDate }),
    };

    const MAX_PAYMENTS_LIST = 5000;
    const include = { student: true, feeStructure: true };
    const orderBy = { createdAt: 'desc' as const };

    // Pagination is opt-in: callers that need the whole set (the dashboard's
    // fee totals) still get a plain array, while list views ask for a page and
    // get an envelope. Changing the shape unconditionally would break every
    // existing caller.
    const wantsPage = page !== undefined || limit !== undefined;

    if (!wantsPage) {
      const payments = await prisma.feePayment.findMany({
        where,
        include,
        orderBy,
        take: MAX_PAYMENTS_LIST,
      });
      return res.json(payments);
    }

    const limitNum = Math.min(Math.max(1, Number(limit) || 25), MAX_PAYMENTS_LIST);
    const pageNum = Math.max(1, Number(page) || 1);

    const [payments, total] = await Promise.all([
      prisma.feePayment.findMany({
        where,
        include,
        orderBy,
        skip: (pageNum - 1) * limitNum,
        take: limitNum,
      }),
      prisma.feePayment.count({ where }),
    ]);

    res.json({
      payments,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.max(1, Math.ceil(total / limitNum)),
      },
    });
  } catch (error) {
    next(error);
  }
};

export const getFeeDues = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { studentId } = req.params;

    const student = await prisma.student.findFirst({
      where: { AND: [await feeStudentScope(req), { id: studentId }] },
      select: { id: true },
    });
    if (!student) {
      throw new AppError('Student not found', 404);
    }

    const payments = await prisma.feePayment.findMany({
      where: {
        studentId,
        status: {
          in: ['PENDING', 'PARTIAL'],
        },
      },
      include: {
        feeStructure: true,
      },
      orderBy: { dueDate: 'asc' },
    });

    const totalDue = money(
      payments.reduce((sum, p) => sum + Math.max(0, p.finalAmount - p.amountPaid), 0)
    );

    res.json({
      payments,
      totalDue,
      count: payments.length,
    });
  } catch (error) {
    next(error);
  }
};


/**
 * GET /api/fees/stats — fee totals computed in the database.
 *
 * The dashboard used to fetch every payment row and add them up in the browser,
 * which meant shipping thousands of records to render four numbers. These are
 * the same figures, aggregated server-side.
 *
 * Raw SQL rather than Prisma's aggregate because `pending` needs a per-row
 * GREATEST(0, due - paid): summing the two columns separately and subtracting
 * would let an overpaid row cancel out a genuine due elsewhere.
 */
export const getFeeStats = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const actor = req.user!;

    // SUPER_ADMIN may inspect one school; everyone else is pinned to their own.
    const requestedSchoolId =
      typeof req.query.schoolId === 'string' ? req.query.schoolId : undefined;
    const schoolId =
      actor.role === 'SUPER_ADMIN' ? requestedSchoolId ?? actor.schoolId : actor.schoolId;

    if (!schoolId) {
      throw new AppError('School context required', 400);
    }

    const [row] = await prisma.$queryRaw<
      { totalBilled: number; collected: number; pending: number; paymentCount: number }[]
    >`
      SELECT
        COALESCE(SUM(fp."finalAmount"), 0)::double precision AS "totalBilled",
        COALESCE(SUM(fp."amountPaid"), 0)::double precision AS "collected",
        COALESCE(SUM(CASE WHEN fp."status" IN ('PENDING', 'PARTIAL')
                          THEN GREATEST(0, fp."finalAmount" - fp."amountPaid")
                          ELSE 0 END), 0)::double precision AS "pending",
        COUNT(*)::int AS "paymentCount"
      FROM "FeePayment" fp
      JOIN "Student" s ON s."id" = fp."studentId"
      WHERE s."schoolId" = ${schoolId}
    `;

    const totalBilled = row?.totalBilled ?? 0;
    const collected = row?.collected ?? 0;

    res.json({
      totalBilled,
      collected,
      pending: row?.pending ?? 0,
      paymentCount: row?.paymentCount ?? 0,
      collectionRate: totalBilled > 0 ? (collected / totalBilled) * 100 : 0,
    });
  } catch (error) {
    next(error);
  }
};
