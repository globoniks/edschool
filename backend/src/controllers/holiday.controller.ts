import { Response, NextFunction } from 'express';
import { HolidayType, type Prisma } from '@prisma/client';
import { AppError } from '../middleware/errorHandler.js';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { prisma } from '../lib/prisma.js';
import { monthRange, queryDateRange, queryEnum, zDay, zText } from '../utils/validation.js';

const createHolidaySchema = z.object({
  title: z.string().trim().min(1),
  description: zText,
  date: zDay,
  type: z.enum(['HOLIDAY', 'EXAM_EVENT', 'OTHER']).optional(),
  isFullDay: z.boolean().optional(),
});

export const createHoliday = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const data = createHolidaySchema.parse(req.body);
    const schoolId = req.user!.schoolId;

    const holiday = await prisma.holiday.create({
      data: {
        ...data,
        schoolId,
        type: data.type || 'HOLIDAY',
        isFullDay: data.isFullDay ?? true,
      },
    });

    res.status(201).json(holiday);
  } catch (error) {
    next(error);
  }
};

export const getHolidays = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const schoolId = req.user!.schoolId;
    const { month, year, startDate, endDate } = req.query;
    const type = queryEnum(req.query.type, HolidayType);
    const date = queryDateRange(startDate, endDate) ?? (month || year ? monthRange(month, year) : undefined);
    const where: Prisma.HolidayWhereInput = { schoolId, ...(type && { type }), ...(date && { date }) };

    const holidays = await prisma.holiday.findMany({
      where,
      orderBy: { date: 'asc' },
    });

    res.json(holidays);
  } catch (error) {
    next(error);
  }
};

export const updateHoliday = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { id } = req.params;
    const data = createHolidaySchema.partial().parse(req.body);

    // findFirst scoped to the caller's school, not findUnique by id: otherwise
    // a school admin can edit another school's calendar. A miss returns 404
    // rather than 403 so the id's existence isn't disclosed.
    const holiday = await prisma.holiday.findFirst({
      where: {
        id,
        ...(req.user!.role !== 'SUPER_ADMIN' ? { schoolId: req.user!.schoolId } : {}),
      },
    });

    if (!holiday) {
      throw new AppError('Holiday not found', 404);
    }

    const updated = await prisma.holiday.update({
      where: { id },
      data,
    });

    res.json(updated);
  } catch (error) {
    next(error);
  }
};

export const deleteHoliday = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { id } = req.params;

    // Same scoping as update — deleting another school's holiday is worse.
    const holiday = await prisma.holiday.findFirst({
      where: {
        id,
        ...(req.user!.role !== 'SUPER_ADMIN' ? { schoolId: req.user!.schoolId } : {}),
      },
    });

    if (!holiday) {
      throw new AppError('Holiday not found', 404);
    }

    await prisma.holiday.delete({
      where: { id },
    });

    res.json({ message: 'Holiday deleted successfully' });
  } catch (error) {
    next(error);
  }
};



