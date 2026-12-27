import { Response, NextFunction } from 'express';
import { z } from 'zod';
import { LeaveStatus, type Prisma } from '@prisma/client';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { queryDateRange, queryEnum, zDay, zText } from '../utils/validation.js';

const createLeaveSchema = z.object({
  startDate: zDay,
  endDate: zDay,
  type: z.enum(['SICK', 'CASUAL', 'EARNED', 'UNPAID', 'OTHER']),
  reason: zText,
});

const updateLeaveStatusSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED']),
  remarks: zText,
});

/** GET /api/leave - list leave (teacher: own; admin/HR: all or by teacherId) */
export const listLeave = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const schoolId = req.user!.schoolId;
    const { teacherId, startDate, endDate } = req.query;
    const status = queryEnum(req.query.status, LeaveStatus);

    const where: Prisma.LeaveWhereInput = { schoolId };

    if (req.user!.role === 'TEACHER') {
      const teacher = await prisma.teacher.findFirst({
        where: { userId: req.user!.id, schoolId },
        select: { id: true },
      });
      if (!teacher) return res.json([]);
      where.teacherId = teacher.id;
    } else if (teacherId) {
      const teacher = await prisma.teacher.findFirst({
        where: { id: teacherId as string, schoolId },
      });
      if (!teacher) throw new AppError('Teacher not found', 404);
      where.teacherId = teacherId as string;
    }

    if (status) where.status = status;
    // Any leave overlapping the range.
    const range = queryDateRange(startDate, endDate);
    if (range?.gte) where.endDate = { gte: range.gte };
    if (range?.lte) where.startDate = { lte: range.lte };

    const list = await prisma.leave.findMany({
      where,
      include: {
        teacher: { select: { id: true, firstName: true, lastName: true, employeeId: true } },
      },
      orderBy: { startDate: 'desc' },
      take: 200,
    });
    res.json(list);
  } catch (error) {
    next(error);
  }
};

/** POST /api/leave - apply for leave (teacher only) */
export const createLeave = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const schoolId = req.user!.schoolId;
    const data = createLeaveSchema.parse(req.body);

    const teacher = await prisma.teacher.findFirst({
      where: { userId: req.user!.id, schoolId },
    });
    if (!teacher) throw new AppError('Teacher profile not found', 404);

    if (data.endDate < data.startDate) {
      throw new AppError('End date must be on or after start date', 400);
    }

    const overlap = await prisma.leave.findFirst({
      where: {
        teacherId: teacher.id,
        status: { not: 'REJECTED' },
        startDate: { lte: data.endDate },
        endDate: { gte: data.startDate },
      },
    });
    if (overlap) {
      throw new AppError('You already have leave on some of these dates', 400);
    }

    const leave = await prisma.leave.create({
      data: {
        teacherId: teacher.id,
        schoolId,
        startDate: data.startDate,
        endDate: data.endDate,
        type: data.type,
        reason: data.reason,
      },
      include: {
        teacher: { select: { id: true, firstName: true, lastName: true } },
      },
    });
    res.status(201).json(leave);
  } catch (error) {
    next(error);
  }
};

/** PATCH /api/leave/:id - approve/reject (admin/HR only) */
export const updateLeaveStatus = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { id } = req.params;
    const schoolId = req.user!.schoolId;
    const body = updateLeaveStatusSchema.parse(req.body);

    const leave = await prisma.leave.findFirst({
      where: { id, schoolId },
    });
    if (!leave) throw new AppError('Leave not found', 404);
    const own = await prisma.teacher.findFirst({ where: { id: leave.teacherId, userId: req.user!.id } });
    if (own) throw new AppError('You cannot approve or reject your own leave', 403);
    if (leave.status !== 'PENDING') throw new AppError('Leave has already been processed', 400);

    const updated = await prisma.leave.update({
      where: { id },
      data: {
        status: body.status,
        remarks: body.remarks,
        approvedById: req.user!.id,
        approvedAt: new Date(),
      },
      include: {
        teacher: { select: { id: true, firstName: true, lastName: true } },
      },
    });
    res.json(updated);
  } catch (error) {
    next(error);
  }
};
