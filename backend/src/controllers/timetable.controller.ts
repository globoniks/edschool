import { Response, NextFunction } from 'express';
import { AppError } from '../middleware/errorHandler.js';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { prisma } from '../lib/prisma.js';
import { getParentAccessibleClasses } from '../utils/permissions.js';
import { assertInSchool, teacherIdOf } from '../utils/accessScope.js';
import { schoolNow } from '../utils/schoolTime.js';
import { zText } from '../utils/validation.js';

/** Zero-padded 24-hour time, so that comparing the strings compares the times. */
const zTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');

const createTimetableSchema = z.object({
  classId: z.string().min(1),
  subjectId: z.string().min(1),
  teacherId: zText,
  dayOfWeek: z.number().int().min(0).max(6),
  startTime: zTime,
  endTime: zTime,
  room: zText,
  academicYear: z.string().trim().min(1),
  /** Set once the user has confirmed: split groups and combined classes really do overlap. */
  allowClash: z.boolean().optional(),
});

const slotInclude = {
  class: true,
  subject: true,
  // Parents read timetables too: names only, not the teacher's whole record.
  teacher: { select: { id: true, firstName: true, lastName: true } },
};

/** Checks a whole slot, whether new or an edit merged over the existing one. */
async function checkSlot(
  schoolId: string,
  slot: { classId: string; subjectId: string; teacherId?: string | null; startTime: string; endTime: string }
) {
  if (slot.endTime <= slot.startTime) {
    throw new AppError('End time must be after the start time', 400);
  }
  await assertInSchool(schoolId, { classId: slot.classId, teacherId: slot.teacherId });
  const classSubject = await prisma.classSubject.findFirst({
    where: { classId: slot.classId, subjectId: slot.subjectId, class: { schoolId } },
  });
  if (!classSubject) {
    throw new AppError('This subject is not assigned to the class. Assign it first via Academic > Class setup (Subjects & teachers).', 400);
  }
}

/**
 * 409 when the class or the teacher already has a lesson at that time. An edit
 * checks only what it changes, so an overlap accepted earlier isn't raised again.
 */
async function assertNoClash(
  schoolId: string,
  slot: { classId: string; teacherId?: string | null; dayOfWeek: number; startTime: string; endTime: string },
  { exceptId, checkClass = true, checkTeacher = true }: { exceptId?: string; checkClass?: boolean; checkTeacher?: boolean } = {}
) {
  const busy = [
    ...(checkClass ? [{ classId: slot.classId }] : []),
    ...(checkTeacher && slot.teacherId ? [{ teacherId: slot.teacherId }] : []),
  ];
  if (busy.length === 0) return;
  const { academicYear } = await prisma.class.findUniqueOrThrow({ where: { id: slot.classId }, select: { academicYear: true } });
  const clashes = await prisma.timetable.findMany({
    where: {
      schoolId,
      id: { not: exceptId },
      dayOfWeek: slot.dayOfWeek,
      // Last year's classes keep their timetables; they are not taking up anyone's time now.
      class: { academicYear },
      startTime: { lt: slot.endTime },
      endTime: { gt: slot.startTime },
      OR: busy,
    },
    include: slotInclude,
    orderBy: { startTime: 'asc' },
  });
  if (clashes.length === 0) return;
  const className = (c: { name: string; section: string | null }) => [c.name, c.section].filter(Boolean).join(' - ');
  const messages = clashes.map((c) =>
    checkClass && c.classId === slot.classId
      ? `${className(c.class)} already has ${c.subject.name} from ${c.startTime} to ${c.endTime}`
      : `${c.teacher!.firstName} ${c.teacher!.lastName} already teaches ${className(c.class)} from ${c.startTime} to ${c.endTime}`
  );
  throw new AppError(`${messages.join('. ')}.`, 409);
}

export const createTimetable = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { allowClash, ...data } = createTimetableSchema.parse(req.body);
    const schoolId = req.user!.schoolId;

    await checkSlot(schoolId, data);
    if (!allowClash) await assertNoClash(schoolId, data);

    const timetable = await prisma.timetable.create({
      data: {
        ...data,
        schoolId,
      },
      include: slotInclude,
    });

    res.status(201).json(timetable);
  } catch (error) {
    next(error);
  }
};

export const getTimetables = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const schoolId = req.user!.schoolId;
    const { classId, teacherId, dayOfWeek } = req.query;

    const where: Prisma.TimetableWhereInput = { schoolId };

    // Parents can only see timetables for their children's classes
    if (req.user!.role === 'PARENT') {
      const parent = await prisma.parent.findFirst({
        where: { userId: req.user!.id },
        select: { id: true },
      });
      if (parent) {
        const accessibleClassIds = await getParentAccessibleClasses(parent.id);
        if (accessibleClassIds.length === 0) {
          // No children, return empty array
          return res.json([]);
        }
        // If classId is specified, verify parent has access to it
        if (classId) {
          if (!accessibleClassIds.includes(classId as string)) {
            return res.json([]); // Return empty instead of error
          }
          where.classId = classId as string;
        } else {
          // Filter to only show timetables for classes where parent has children
          where.classId = { in: accessibleClassIds };
        }
      } else {
        return res.json([]); // No access
      }
    } else if (classId) {
      where.classId = classId as string;
    }

    if (teacherId === 'me') {
      const own = await teacherIdOf(req);
      if (!own) return res.json([]);
      where.teacherId = own;
    } else if (teacherId) {
      where.teacherId = teacherId as string;
    }

    if (dayOfWeek !== undefined) {
      where.dayOfWeek = Number(dayOfWeek);
    }

    const timetables = await prisma.timetable.findMany({
      where,
      include: slotInclude,
      orderBy: [
        { dayOfWeek: 'asc' },
        { startTime: 'asc' },
      ],
    });

    res.json(timetables);
  } catch (error) {
    next(error);
  }
};

export const updateTimetable = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { id } = req.params;
    const { allowClash, ...data } = createTimetableSchema.partial().parse(req.body);

    const existing = await prisma.timetable.findFirst({ where: { id, schoolId: req.user!.schoolId } });
    if (!existing) {
      throw new AppError('Timetable entry not found', 404);
    }
    const slot = { ...existing, ...data };
    await checkSlot(existing.schoolId, slot);
    const changed = (...keys: (keyof typeof data)[]) => keys.some((k) => data[k] !== undefined && data[k] !== existing[k]);
    const newTime = changed('dayOfWeek', 'startTime', 'endTime');
    const moved = newTime || changed('classId', 'teacherId');
    if (!allowClash) {
      await assertNoClash(existing.schoolId, slot, {
        exceptId: id,
        checkClass: newTime || changed('classId'),
        checkTeacher: newTime || changed('teacherId'),
      });
    }

    const [timetable] = await prisma.$transaction([
      prisma.timetable.update({ where: { id }, data, include: slotInclude }),
      // Cover arranged for the old time or teacher no longer applies.
      ...(moved ? [prisma.substitution.deleteMany({ where: { timetableId: id, date: { gte: schoolNow().today } } })] : []),
    ]);

    res.json(timetable);
  } catch (error) {
    next(error);
  }
};

export const deleteTimetable = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { id } = req.params;

    const { count } = await prisma.timetable.deleteMany({
      where: { id, schoolId: req.user!.schoolId },
    });
    if (count === 0) {
      throw new AppError('Timetable entry not found', 404);
    }

    res.json({ message: 'Timetable deleted successfully' });
  } catch (error) {
    next(error);
  }
};

