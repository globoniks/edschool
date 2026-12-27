import { Response, NextFunction } from 'express';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { ensureSubmissions } from '../utils/homeworkSubmissions.js';
import { daysUntil } from '../utils/schoolTime.js';

const plural = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

const dueText = (days: number) =>
  days < 0 ? `was due ${plural(-days)} ago` : days === 0 ? 'is due today' : `is due in ${plural(days)}`;

/** Build raw alerts for a parent (no read state). */
async function buildAlertsForParent(userId: string) {
  await ensureSubmissions(
    await prisma.student.findMany({
      where: { parents: { some: { parent: { userId } } } },
      select: { id: true, classId: true, createdAt: true },
    })
  );
  const parent = await prisma.parent.findFirst({
      where: { userId },
      include: {
        students: {
          include: {
            student: {
              include: {
                class: true,
                attendances: {
                  where: {
                    status: 'ABSENT',
                    date: {
                      gte: new Date(new Date().setDate(new Date().getDate() - 7)), // Last 7 days
                    },
                  },
                  orderBy: { date: 'desc' },
                },
                feePayments: {
                  where: {
                    status: {
                      in: ['PENDING', 'PARTIAL'],
                    },
                    dueDate: {
                      lte: new Date(new Date().setDate(new Date().getDate() + 7)), // Due in next 7 days
                    },
                  },
                  orderBy: { dueDate: 'asc' },
                },
                homeworkSubmissions: {
                  include: {
                    homework: {
                      include: {
                        class: true,
                      },
                    },
                  },
                  where: {
                    status: 'PENDING',
                    homework: {
                      status: 'ACTIVE',
                      // Due within two days, or missed in the past week.
                      dueDate: {
                        gte: new Date(Date.now() - 8 * 86_400_000),
                        lte: new Date(Date.now() + 3 * 86_400_000),
                      },
                    },
                  },
                  orderBy: { homework: { dueDate: 'asc' } },
                },
                examMarks: {
                  include: {
                    exam: true,
                    subject: true,
                  },
                  where: { createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) } },
                  orderBy: { createdAt: 'desc' },
                },
              },
            },
          },
        },
      },
    });

  if (!parent) return [];

  const alerts: any[] = [];

  parent.students.forEach((ps) => {
    const student = ps.student;
    if (!student) return;

    student.feePayments?.forEach((fee) => {
      const days = daysUntil(fee.dueDate);
      const amount = Math.max(0, fee.finalAmount - fee.amountPaid).toLocaleString('en-IN');
      alerts.push({
        // Its own id once overdue, so having read the reminder does not hide it.
        id: `fee-${days < 0 ? 'overdue-' : ''}${fee.id}`,
        title: days < 0 ? 'Fee Overdue' : 'Fee Payment Due',
        message: `Fee payment of ₹${amount} for ${student.firstName} ${student.lastName} ${dueText(days)}`,
        type: days <= 0 ? 'urgent' : 'warning',
        createdAt: fee.dueDate,
      });
    });
  });

  parent.students.forEach((ps) => {
    const student = ps.student;
    if (!student) return;

    student.homeworkSubmissions?.forEach((sub) => {
      const days = daysUntil(sub.homework.dueDate);
      if (days > 2) return;
      alerts.push({
        id: `homework-${days < 0 ? 'overdue' : 'due'}-${sub.id}`,
        title: days < 0 ? 'Homework Overdue' : 'Homework Due Soon',
        message: `${sub.homework.title} for ${student.firstName} ${student.lastName} ${dueText(days)}`,
        type: days <= 0 ? 'urgent' : 'warning',
        createdAt: sub.homework.dueDate,
      });
    });
  });

  parent.students.forEach((ps) => {
    const student = ps.student;
    if (!student) return;

    student.examMarks?.forEach((mark) => {
      alerts.push({
        id: `exam-result-${mark.id}`,
        title: 'New Exam Result',
        message: `Exam result for ${mark.exam?.name || 'Exam'} - ${mark.subject?.name || 'Subject'} is available for ${student.firstName} ${student.lastName}`,
        type: 'info',
        createdAt: mark.createdAt,
      });
    });
  });

  parent.students.forEach((ps) => {
    const student = ps.student;
    if (!student) return;

    student.attendances?.forEach((absence) => {
      alerts.push({
        id: `attendance-${absence.id}`,
        title: 'Absence Recorded',
        message: `${student.firstName} ${student.lastName} was marked absent on ${absence.date.toLocaleDateString('en-IN', { timeZone: 'UTC', dateStyle: 'medium' })}`,
        type: 'warning',
        createdAt: absence.date,
      });
    });
  });

  alerts.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return alerts;
}

export const getAlerts = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const userId = req.user!.id;

    const [alerts, readRecords] = await Promise.all([
      buildAlertsForParent(userId),
      prisma.alertRead.findMany({ where: { userId }, select: { alertId: true } }),
    ]);

    const parent = await prisma.parent.findFirst({ where: { userId } });
    if (!parent) {
      throw new AppError('Parent not found', 404);
    }

    const readSet = new Set(readRecords.map((r) => r.alertId));
    const alertsWithRead = alerts.map((a) => ({ ...a, read: readSet.has(a.id) }));

    res.json(alertsWithRead);
  } catch (error) {
    next(error);
  }
};

export const markAlertAsRead = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const userId = req.user!.id;
    const { id: alertId } = req.params;

    await prisma.alertRead.upsert({
      where: {
        userId_alertId: { userId, alertId },
      },
      create: { userId, alertId },
      update: {},
    });

    res.json({ message: 'Alert marked as read', id: alertId });
  } catch (error) {
    next(error);
  }
};

export const markAllAlertsAsRead = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const userId = req.user!.id;
    const alerts = await buildAlertsForParent(userId);

    await prisma.alertRead.createMany({
      data: alerts.map((a) => ({ userId, alertId: a.id })),
      skipDuplicates: true,
    });

    res.json({ message: 'All alerts marked as read' });
  } catch (error) {
    next(error);
  }
};
