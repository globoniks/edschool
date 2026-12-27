import { Response, NextFunction } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { AppError } from '../middleware/errorHandler.js';
import { prisma } from '../lib/prisma.js';
import { teacherIdOf } from '../utils/accessScope.js';
import { appUrl } from '../utils/appUrl.js';
import { sendPushToUsers } from '../utils/pushNotification.js';
import { schoolNow } from '../utils/schoolTime.js';
import { zDay, zText } from '../utils/validation.js';

const assignSchema = z.object({
  timetableId: z.string().min(1),
  date: zDay,
  substituteTeacherId: z.string().min(1),
  note: zText,
});

const name = { select: { id: true, firstName: true, lastName: true } };
const slotInclude = {
  class: { select: { id: true, name: true, section: true } },
  subject: { select: { id: true, name: true } },
  teacher: name,
};

type Slot = { startTime: string; endTime: string };
const overlaps = (a: Slot, b: Slot) => a.startTime < b.endTime && b.startTime < a.endTime;

type Db = Pick<typeof prisma, 'leave' | 'teacherAttendance'>;

/** Teachers away on a day: approved leave, or marked absent that morning. */
async function absentTeacherIds(db: Db, schoolId: string, date: Date): Promise<Set<string>> {
  const nextDay = new Date(date.getTime() + 86_400_000);
  const [leaves, marked] = await Promise.all([
    db.leave.findMany({
      where: { schoolId, status: 'APPROVED', startDate: { lt: nextDay }, endDate: { gte: date } },
      select: { teacherId: true },
    }),
    db.teacherAttendance.findMany({
      where: { teacher: { schoolId }, status: { in: ['ABSENT', 'EXCUSED'] }, date: { gte: date, lt: nextDay } },
      select: { teacherId: true },
    }),
  ]);
  return new Set([...leaves, ...marked].map((row) => row.teacherId));
}

/** GET /api/substitutions?date=YYYY-MM-DD - every period needing cover, with who is free to take it */
export const getDayPlan = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const schoolId = req.user!.schoolId;
    const date = req.query.date ? zDay.parse(req.query.date) : schoolNow().today;
    const monthAgo = new Date(date.getTime() - 30 * 86_400_000);

    const [absent, daySlots, teachers, assigned, recent, taught, holiday] = await Promise.all([
      absentTeacherIds(prisma, schoolId, date),
      prisma.timetable.findMany({
        where: { schoolId, dayOfWeek: date.getUTCDay() },
        include: slotInclude,
        orderBy: { startTime: 'asc' },
      }),
      prisma.teacher.findMany({ where: { schoolId, isActive: true }, ...name }),
      prisma.substitution.findMany({
        where: { schoolId, date },
        include: { substituteTeacher: name, absentTeacher: name, timetable: { include: slotInclude } },
      }),
      prisma.substitution.groupBy({
        by: ['substituteTeacherId'],
        where: { schoolId, date: { gte: monthAgo, lte: date } },
        _count: true,
      }),
      prisma.classSubject.findMany({
        where: { class: { schoolId }, teacherId: { not: null } },
        select: { teacherId: true, subjectId: true },
      }),
      prisma.holiday.findFirst({
        where: {
          schoolId, type: 'HOLIDAY', isFullDay: true,
          date: { gte: date, lt: new Date(date.getTime() + 86_400_000) },
        },
        select: { title: true },
      }),
    ]);

    const load = new Map(recent.map((r) => [r.substituteTeacherId, r._count]));
    const teaches = new Set(taught.map((t) => `${t.teacherId}:${t.subjectId}`));
    const bySlot = new Map(assigned.map((s) => [s.timetableId, s]));
    // A teacher who has come back keeps showing if cover was arranged, so it can be undone.
    const affected = daySlots.filter((s) => (s.teacherId && absent.has(s.teacherId)) || bySlot.has(s.id));

    const periods = affected.map((slot) => {
      const cover = bySlot.get(slot.id);
      const candidates = teachers
        .filter(
          (t) =>
            t.id !== slot.teacherId &&
            !absent.has(t.id) &&
            !daySlots.some((s) => s.teacherId === t.id && overlaps(s, slot)) &&
            !assigned.some((s) => s.substituteTeacherId === t.id && s.timetableId !== slot.id && overlaps(s.timetable, slot))
        )
        .map((t) => ({
          ...t,
          sameSubject: teaches.has(`${t.id}:${slot.subjectId}`),
          recentCovers: load.get(t.id) ?? 0,
        }))
        // Someone who knows the subject, then whoever has covered least lately.
        .sort((a, b) => Number(b.sameSubject) - Number(a.sameSubject) || a.recentCovers - b.recentCovers);
      return {
        timetableId: slot.id,
        startTime: slot.startTime,
        endTime: slot.endTime,
        room: slot.room,
        class: slot.class,
        subject: slot.subject,
        absentTeacher: cover?.absentTeacher ?? slot.teacher,
        cover: cover ? { id: cover.id, teacher: cover.substituteTeacher, note: cover.note } : null,
        coverUnavailable: cover ? absent.has(cover.substituteTeacherId) : false,
        candidates,
      };
    });

    res.json({
      date: date.toISOString().slice(0, 10),
      holiday: holiday?.title ?? null,
      absentTeachers: teachers.filter((t) => absent.has(t.id)),
      periods: holiday ? [] : periods,
    });
  } catch (error) {
    next(error);
  }
};

/** POST /api/substitutions - assign or change the cover for one period */
export const assignSubstitute = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = assignSchema.parse(req.body);
    const schoolId = req.user!.schoolId;
    if (data.date < schoolNow().today) throw new AppError('That day has passed', 400);

    const substitution = await prisma.$transaction(async (tx) => {
      const substitute = await tx.teacher.findFirst({
        where: { id: data.substituteTeacherId, schoolId, isActive: true },
      });
      if (!substitute) throw new AppError('Teacher not found', 404);
      // Two admins giving one teacher two classes at once: the second waits here, then sees the clash.
      await tx.$queryRaw`SELECT id FROM "Teacher" WHERE id = ${substitute.id} FOR UPDATE`;

      const slot = await tx.timetable.findFirst({ where: { id: data.timetableId, schoolId } });
      if (!slot || !slot.teacherId) throw new AppError('Timetable period not found', 404);
      if (slot.dayOfWeek !== data.date.getUTCDay()) {
        throw new AppError('This period is not taught on that day', 400);
      }
      if (slot.teacherId === substitute.id) throw new AppError('This is already their class', 400);

      const absent = await absentTeacherIds(tx, schoolId, data.date);
      if (!absent.has(slot.teacherId)) throw new AppError('The teacher is not marked absent or on approved leave that day', 400);
      if (absent.has(substitute.id)) throw new AppError('The substitute is also away that day', 400);

      const [own, covering] = await Promise.all([
        tx.timetable.findMany({ where: { schoolId, teacherId: substitute.id, dayOfWeek: slot.dayOfWeek } }),
        tx.substitution.findMany({
          where: { substituteTeacherId: substitute.id, date: data.date, timetableId: { not: slot.id } },
          include: { timetable: true },
        }),
      ]);
      if ([...own, ...covering.map((s) => s.timetable)].some((s) => overlaps(s, slot))) {
        throw new AppError(`${substitute.firstName} ${substitute.lastName} already has a class at that time`, 409);
      }

      const values = { substituteTeacherId: substitute.id, note: data.note ?? null, createdById: req.user!.id };
      return tx.substitution.upsert({
        where: { timetableId_date: { timetableId: slot.id, date: data.date } },
        create: { ...values, schoolId, timetableId: slot.id, date: data.date, absentTeacherId: slot.teacherId },
        update: { ...values, absentTeacherId: slot.teacherId },
        include: {
          substituteTeacher: { select: { id: true, firstName: true, lastName: true, userId: true } },
          timetable: { include: slotInclude },
        },
      });
    });

    const { timetable, substituteTeacher } = substitution;
    if (substituteTeacher.userId) {
      void sendPushToUsers([substituteTeacher.userId], {
        title: 'Substitution duty',
        body: `${timetable.subject.name}, ${timetable.class.name} ${timetable.class.section ?? ''} on ${data.date.toISOString().slice(0, 10)}, ${timetable.startTime}-${timetable.endTime}`,
        url: appUrl('/app/substitutions'),
      });
    }
    res.status(201).json(substitution);
  } catch (error) {
    next(error);
  }
};

/** DELETE /api/substitutions/:id */
export const removeSubstitute = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { count } = await prisma.substitution.deleteMany({
      where: { id: req.params.id, schoolId: req.user!.schoolId },
    });
    if (count === 0) throw new AppError('Substitution not found', 404);
    res.json({ message: 'Substitution removed' });
  } catch (error) {
    next(error);
  }
};

/** GET /api/substitutions/mine - the signed-in teacher's duties from today on */
export const getMyDuties = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const teacherId = await teacherIdOf(req);
    if (!teacherId) return res.json([]);
    const duties = await prisma.substitution.findMany({
      where: { schoolId: req.user!.schoolId, substituteTeacherId: teacherId, date: { gte: schoolNow().today } },
      include: { absentTeacher: name, timetable: { include: slotInclude } },
    });
    duties.sort((a, b) => a.date.getTime() - b.date.getTime() || a.timetable.startTime.localeCompare(b.timetable.startTime));
    res.json(duties);
  } catch (error) {
    next(error);
  }
};
