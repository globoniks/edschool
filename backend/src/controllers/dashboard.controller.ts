import { Response, NextFunction } from 'express';
import type { AuthRequest } from '../middleware/auth.middleware.js';
import { AppError } from '../middleware/errorHandler.js';
import { prisma } from '../lib/prisma.js';
import { hasAnyPermission } from '../utils/accessScope.js';
import { schoolNow } from '../utils/schoolTime.js';

const DAY = 86_400_000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

const GRADE_BANDS = ['90-100%', '75-89%', '60-74%', '40-59%', 'Below 40%'];

/**
 * Everything the admin dashboard shows, from real records. A section the caller
 * has no permission for is null, so the page can leave it out instead of
 * showing a zero that looks like a figure.
 */
export const getOverview = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { schoolId } = req.user!;
    if (!schoolId) throw new AppError('School context required', 400);

    const canSeeFees = hasAnyPermission(req, 'manageFees', 'manageFinance', 'viewReports');
    const canSeeAcademics = hasAnyPermission(req, 'manageAcademic', 'viewResults', 'viewReports', 'enterMarks', 'createExam');
    const canSeePeople = hasAnyPermission(req, 'manageHR', 'manageAcademic', 'viewReports');

    const { today } = schoolNow();
    const weekStart = new Date(today.getTime() - 6 * DAY);
    const firstMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 5, 1));
    const nextMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1));

    const [students, teachers, attendance, feeMonths, grades, upcomingExams] = await Promise.all([
      canSeePeople ? prisma.student.count({ where: { schoolId, isActive: true } }) : null,
      canSeePeople ? prisma.teacher.count({ where: { schoolId, isActive: true } }) : null,
      canSeePeople
        ? prisma.attendance.groupBy({
            by: ['date', 'status'],
            where: { schoolId, date: { gte: weekStart, lte: today } },
            _count: { _all: true },
          })
        : null,
      // By due month: what was billed for the month, and how much of it has come in.
      canSeeFees
        ? prisma.$queryRaw<{ month: string; collected: number; pending: number }[]>`
            SELECT to_char(fp."dueDate", 'YYYY-MM') AS "month",
                   SUM(fp."amountPaid")::double precision AS "collected",
                   SUM(CASE WHEN fp."status" IN ('PENDING', 'PARTIAL')
                            THEN GREATEST(0, fp."finalAmount" - fp."amountPaid")
                            ELSE 0 END)::double precision AS "pending"
            FROM "FeePayment" fp
            JOIN "Student" s ON s."id" = fp."studentId"
            WHERE s."schoolId" = ${schoolId}
              AND fp."dueDate" >= ${firstMonth} AND fp."dueDate" < ${nextMonth}
            GROUP BY 1`
        : null,
      canSeeAcademics
        ? prisma.$queryRaw<{ band: number; count: number }[]>`
            SELECT CASE WHEN pct >= 90 THEN 0 WHEN pct >= 75 THEN 1 WHEN pct >= 60 THEN 2
                        WHEN pct >= 40 THEN 3 ELSE 4 END AS "band",
                   COUNT(*)::int AS "count"
            FROM (SELECT m."marksObtained" / m."maxMarks" * 100 AS pct
                  FROM "ExamMark" m JOIN "Exam" e ON e."id" = m."examId"
                  WHERE e."schoolId" = ${schoolId} AND m."maxMarks" > 0
                    AND e."endDate" >= ${new Date(today.getTime() - 365 * DAY)}) marks
            GROUP BY 1`
        : null,
      canSeeAcademics
        ? prisma.exam.count({
            where: { schoolId, startDate: { gte: today, lte: new Date(today.getTime() + 7 * DAY) } },
          })
        : null,
    ]);

    // Late pupils were at school, so they count as attending. Days on which
    // nobody was marked are null, not 0%.
    const attendanceDays =
      attendance &&
      Array.from({ length: 7 }, (_, i) => {
        const date = isoDay(new Date(weekStart.getTime() + i * DAY));
        const rows = attendance.filter((r) => isoDay(r.date) === date);
        const total = rows.reduce((sum, r) => sum + r._count._all, 0);
        const attended = rows
          .filter((r) => r.status === 'PRESENT' || r.status === 'LATE')
          .reduce((sum, r) => sum + r._count._all, 0);
        return { date, marked: total, percentage: total ? Math.round((attended / total) * 1000) / 10 : null };
      });

    res.json({
      students,
      teachers,
      attendance: attendanceDays,
      fees:
        feeMonths &&
        Array.from({ length: 6 }, (_, i) => {
          const month = isoDay(
            new Date(Date.UTC(firstMonth.getUTCFullYear(), firstMonth.getUTCMonth() + i, 1))
          ).slice(0, 7);
          const row = feeMonths.find((r) => r.month === month);
          return { month, collected: row?.collected ?? 0, pending: row?.pending ?? 0 };
        }),
      grades: grades && GRADE_BANDS.map((name, i) => ({ name, count: grades.find((g) => g.band === i)?.count ?? 0 })),
      upcomingExams,
    });
  } catch (error) {
    next(error);
  }
};
