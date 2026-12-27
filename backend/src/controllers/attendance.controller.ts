import { Response, NextFunction } from 'express';
import { AppError } from '../middleware/errorHandler.js';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { prisma } from '../lib/prisma.js';
import { appUrl, APP_ROUTES } from '../utils/appUrl.js';
import { AttendanceStatus, type Prisma } from '@prisma/client';
import { assertInSchool, studentScope, taughtClassIds } from '../utils/accessScope.js';
import { monthRange, queryDateRange, queryString, zDay, zOptionalDate, zText } from '../utils/validation.js';
import { sendPushToUsers } from '../utils/pushNotification.js';

const mark = {
  studentId: z.string(),
  status: z.nativeEnum(AttendanceStatus),
  remarks: zText,
};

const markAttendanceSchema = z.object({ classId: z.string(), date: zDay, ...mark });

const bulkAttendanceSchema = z.object({
  classId: z.string(),
  date: zDay,
  attendances: z.array(z.object(mark)).min(1).max(500),
});

const teacherAttendanceSchema = z.object({
  teacherId: z.string(),
  date: zDay,
  status: z.nativeEnum(AttendanceStatus),
  checkIn: zOptionalDate,
  checkOut: zOptionalDate,
  remarks: zText,
});

/** Saves a day's marks for one class, and tells parents about newly recorded absences. */
async function saveAttendance(
  req: AuthRequest,
  { classId, date, attendances }: z.infer<typeof bulkAttendanceSchema>
) {
  const { schoolId, role, id: markedBy } = req.user!;

  await assertInSchool(schoolId, { classId });
  if (role === 'TEACHER' && !(await taughtClassIds(req)).includes(classId)) {
    throw new AppError('You do not have access to this class', 403);
  }
  // Tomorrow in UTC is already today for schools east of Greenwich.
  if (date.getTime() > Date.now() + 24 * 60 * 60 * 1000) {
    throw new AppError('Attendance cannot be marked for a future date', 400);
  }

  const studentIds = [...new Set(attendances.map((a) => a.studentId))];
  const inClass = await prisma.student.count({
    where: { id: { in: studentIds }, classId, schoolId },
  });
  if (inClass !== studentIds.length) {
    throw new AppError('Some of these students are not in this class', 400);
  }

  const before = await prisma.attendance.findMany({
    where: { studentId: { in: studentIds }, date },
    select: { studentId: true, status: true },
  });
  const alreadyAbsent = new Set(before.filter((b) => b.status === 'ABSENT').map((b) => b.studentId));

  // One transaction: a class is saved whole or not at all. Upsert, because the
  // page auto-saves and two saves can overlap.
  const saved = await prisma.$transaction(
    attendances.map(({ studentId, status, remarks }) =>
      prisma.attendance.upsert({
        where: { studentId_date: { studentId, date } },
        create: { schoolId, classId, date, studentId, status, remarks, markedBy },
        update: { classId, status, remarks, markedBy },
      })
    )
  );

  // Only on the change to ABSENT, or every re-save would alert parents again.
  const newlyAbsent = attendances
    .filter((a) => a.status === 'ABSENT' && !alreadyAbsent.has(a.studentId))
    .map((a) => a.studentId);
  if (newlyAbsent.length > 0) notifyAbsence(newlyAbsent, date);

  return saved;
}

/** Best effort: a failed notification must not fail the register. */
async function notifyAbsence(studentIds: string[], date: Date) {
  try {
    const links = await prisma.parentStudent.findMany({
      where: { studentId: { in: studentIds } },
      select: { parent: { select: { userId: true } } },
    });
    const userIds = links.map((l) => l.parent.userId).filter((id): id is string => id !== null);
    const day = date.toLocaleDateString('en-IN', { timeZone: 'UTC', dateStyle: 'medium' });
    await sendPushToUsers([...new Set(userIds)], {
      title: 'Absence Recorded',
      body: `Your child was marked absent on ${day}.`,
      url: appUrl(APP_ROUTES.parentAlerts),
    });
  } catch (error) {
    console.error('[attendance] absence notification failed', error);
  }
}

export const markAttendance = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { classId, date, ...one } = markAttendanceSchema.parse(req.body);
    const [saved] = await saveAttendance(req, { classId, date, attendances: [one] });
    res.status(201).json(saved);
  } catch (error) {
    next(error);
  }
};

export const markBulkAttendance = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const attendances = await saveAttendance(req, bulkAttendanceSchema.parse(req.body));
    res.status(201).json({ attendances });
  } catch (error) {
    next(error);
  }
};

/** Attendance the caller may see, narrowed by the studentId and classId filters. */
async function attendanceWhere(req: AuthRequest): Promise<Prisma.AttendanceWhereInput> {
  const studentId = queryString(req.query.studentId);
  const classId = queryString(req.query.classId);
  return {
    schoolId: req.user!.schoolId,
    student: await studentScope(req),
    ...(studentId && { studentId }),
    ...(classId && { classId }),
  };
}

export const getAttendance = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    // `date` is one day; startDate/endDate are a range.
    const day = req.query.date;
    const date = queryDateRange(day ?? req.query.startDate, day ?? req.query.endDate);
    const where = { ...(await attendanceWhere(req)), ...(date && { date }) };

    const MAX_ATTENDANCE_LIST = 5000;
    const attendances = await prisma.attendance.findMany({
      where,
      include: {
        student: true,
        class: true,
      },
      orderBy: { date: 'desc' },
      take: MAX_ATTENDANCE_LIST,
    });

    res.setHeader('X-List-Limit', MAX_ATTENDANCE_LIST.toString());
    if (attendances.length === MAX_ATTENDANCE_LIST) {
      const total = await prisma.attendance.count({ where });
      if (total > MAX_ATTENDANCE_LIST) {
        res.setHeader('X-List-Truncated', 'true');
        res.setHeader('X-Total-Count', total.toString());
      }
    }
    res.json(attendances);
  } catch (error) {
    next(error);
  }
};

export const getAttendanceStats = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const where = {
      ...(await attendanceWhere(req)),
      date: monthRange(req.query.month, req.query.year),
    };

    // Aggregate in DB for 5k scale (avoid loading all rows)
    const grouped = await prisma.attendance.groupBy({
      by: ['status'],
      where,
      _count: { status: true },
    });

    const total = grouped.reduce((sum, g) => sum + g._count.status, 0);
    const present = grouped.find((g) => g.status === 'PRESENT')?._count.status ?? 0;
    const absent = grouped.find((g) => g.status === 'ABSENT')?._count.status ?? 0;
    const late = grouped.find((g) => g.status === 'LATE')?._count.status ?? 0;
    const excused = grouped.find((g) => g.status === 'EXCUSED')?._count.status ?? 0;
    const presentOrLate = present + late;

    const stats = {
      total,
      present,
      absent,
      late,
      excused,
      percentage: total > 0 ? ((presentOrLate / total) * 100).toFixed(2) : '0',
    };

    res.json(stats);
  } catch (error) {
    next(error);
  }
};

export const markTeacherAttendance = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const schoolId = req.user!.schoolId;
    const { teacherId, date, ...details } = teacherAttendanceSchema.parse(req.body);

    const teacher = await prisma.teacher.findFirst({
      where: { id: teacherId, schoolId },
    });
    if (!teacher) {
      throw new AppError('Teacher not found', 404);
    }

    const attendance = await prisma.teacherAttendance.upsert({
      where: { teacherId_date: { teacherId, date } },
      create: { teacherId, date, ...details },
      update: details,
      include: { teacher: true },
    });

    res.status(201).json(attendance);
  } catch (error) {
    next(error);
  }
};

/** GET /attendance/teacher - list teacher attendance (teachers: own only; admin/HR: all or by teacherId) */
export const getTeacherAttendance = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const schoolId = req.user!.schoolId;
    const { teacherId, startDate, endDate } = req.query;

    const where: any = { teacher: { schoolId } };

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

    const range = queryDateRange(startDate, endDate);
    if (range) where.date = range;

    const list = await prisma.teacherAttendance.findMany({
      where,
      include: { teacher: { select: { id: true, firstName: true, lastName: true, employeeId: true } } },
      orderBy: { date: 'desc' },
      take: 500,
    });
    res.json(list);
  } catch (error) {
    next(error);
  }
};

/** GET /attendance/teacher/stats - stats for a teacher or all (admin) */
export const getTeacherAttendanceStats = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const schoolId = req.user!.schoolId;
    const { teacherId, month, year } = req.query;

    const where: any = {
      teacher: { schoolId },
      date: monthRange(month, year),
    };

    if (req.user!.role === 'TEACHER') {
      const teacher = await prisma.teacher.findFirst({
        where: { userId: req.user!.id, schoolId },
        select: { id: true },
      });
      if (!teacher) return res.json({ total: 0, present: 0, absent: 0, late: 0, excused: 0, percentage: '0' });
      where.teacherId = teacher.id;
    } else if (teacherId) {
      where.teacherId = teacherId as string;
    }

    const grouped = await prisma.teacherAttendance.groupBy({
      by: ['status'],
      where,
      _count: { status: true },
    });

    const total = grouped.reduce((sum, g) => sum + g._count.status, 0);
    const present = grouped.find((g) => g.status === 'PRESENT')?._count.status ?? 0;
    const absent = grouped.find((g) => g.status === 'ABSENT')?._count.status ?? 0;
    const late = grouped.find((g) => g.status === 'LATE')?._count.status ?? 0;
    const excused = grouped.find((g) => g.status === 'EXCUSED')?._count.status ?? 0;
    const presentOrLate = present + late;

    res.json({
      total,
      present,
      absent,
      late,
      excused,
      percentage: total > 0 ? ((presentOrLate / total) * 100).toFixed(2) : '0',
    });
  } catch (error) {
    next(error);
  }
};
