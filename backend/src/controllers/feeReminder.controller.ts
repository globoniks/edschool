import { Response, NextFunction } from 'express';
import { z } from 'zod';
import type { MessageChannel } from '@prisma/client';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { AppError } from '../middleware/errorHandler.js';
import { prisma } from '../lib/prisma.js';
import { recordAudit } from '../utils/auditLog.js';
import { appUrl, APP_ROUTES } from '../utils/appUrl.js';
import { availableChannels, BATCH_SIZE, indianMobile, sendBatch, type TemplateMessage } from '../utils/msg91.js';
import { sendPushToUsers } from '../utils/pushNotification.js';
import { messageAllowance, usedMessages } from '../utils/subscription.js';
import { daysUntil, schoolNow } from '../utils/schoolTime.js';

/** A family is not reminded twice within this time, however often the button is pressed. */
const QUIET_MS = 24 * 60 * 60 * 1000;

const sendSchema = z.object({
  studentIds: z.array(z.string().min(1)).min(1).max(1000),
  /** Paid messages to parents' phones, on top of the free one in the app. */
  channels: z.array(z.enum(['WHATSAPP', 'SMS'])).max(2).default([]).transform((c) => [...new Set(c)]),
});

/** Students with fees past their due date, the longest overdue first. */
async function findDefaulters(schoolId: string, studentIds?: string[]) {
  const students = await prisma.student.findMany({
    where: {
      schoolId,
      ...(studentIds && { id: { in: studentIds } }),
      feePayments: { some: { status: { in: ['PENDING', 'PARTIAL'] }, dueDate: { lt: schoolNow().today } } },
    },
    select: {
      id: true, firstName: true, lastName: true, admissionNumber: true, isActive: true,
      class: { select: { name: true, section: true } },
      feePayments: {
        where: { status: { in: ['PENDING', 'PARTIAL'] }, dueDate: { lt: schoolNow().today } },
        select: { finalAmount: true, amountPaid: true, dueDate: true },
      },
      parents: { select: { parent: { select: { firstName: true, lastName: true, phone: true, userId: true, user: { select: { isActive: true } } } } } },
      feeReminders: { orderBy: { sentAt: 'desc' }, take: 1, select: { sentAt: true } },
    },
  });

  return students
    .map(({ feePayments, parents, feeReminders, ...student }) => {
      const owed = feePayments.filter((p) => p.finalAmount > p.amountPaid);
      const lastRemindedAt = feeReminders[0]?.sentAt ?? null;
      return {
        ...student,
        // Rounded: summed paise would otherwise print as 599.4999999.
        outstanding: Math.round(owed.reduce((sum, p) => sum + p.finalAmount - p.amountPaid, 0) * 100) / 100,
        daysOverdue: Math.max(0, ...owed.map((p) => -daysUntil(p.dueDate))),
        guardians: parents.map(({ parent }) => ({ name: `${parent.firstName} ${parent.lastName}`, phone: parent.phone })),
        /** Parents with a working login. Without one there is nobody to message; someone must phone. */
        userIds: parents.filter(({ parent }) => parent.user?.isActive).map(({ parent }) => parent.userId!),
        /** Mobile numbers a paid message can go to. */
        phones: [...new Set(parents.flatMap(({ parent }) => indianMobile(parent.phone) ?? []))],
        lastRemindedAt,
        recentlyReminded: lastRemindedAt !== null && Date.now() - lastRemindedAt.getTime() < QUIET_MS,
      };
    })
    .filter((s) => s.outstanding > 0)
    .sort((a, b) => b.daysOverdue - a.daysOverdue || b.outstanding - a.outstanding);
}

/** GET /api/fee-reminders - who is overdue, by how much, and who can be reached */
export const listDefaulters = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const defaulters = await findDefaulters(req.user!.schoolId);
    res.json(defaulters.map(({ userIds, phones, ...d }) => ({ ...d, reachable: userIds.length > 0, phoneCount: phones.length })));
  } catch (error) {
    next(error);
  }
};

/** POST /api/fee-reminders - message the parents of the chosen students */
export const sendReminders = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { studentIds, channels } = sendSchema.parse(req.body);
    const { schoolId, id: senderId } = req.user!;

    const missing = channels.filter((c) => !availableChannels().includes(c));
    if (missing.length > 0) throw new AppError(`${missing.map(channelName).join(' and ')} messages are not set up`, 409);

    const { sent, outbound, recentlyReminded, unreachable } = await prisma.$transaction(async (tx) => {
      // Two people pressing Send together: the second waits, then sees everyone already reminded.
      await tx.$queryRaw`SELECT id FROM "School" WHERE id = ${schoolId} FOR UPDATE`;
      const all = await findDefaulters(schoolId, studentIds);
      const due = all.filter((d) => !d.recentlyReminded);
      const sent = due.filter((d) => d.userIds.length > 0 || (channels.length > 0 && d.phones.length > 0));

      const paid = sent.flatMap((d) =>
        channels.flatMap((channel) => d.phones.map((phone) => ({ schoolId, studentId: d.id, channel, phone })))
      );
      if (paid.length > 0) {
        // Counted under the lock above, so two senders cannot both take the last messages.
        const subscription = await tx.schoolSubscription.findUnique({ where: { schoolId }, include: { plan: true } });
        const left = messageAllowance(subscription) - (await tx.outboundMessage.count({ where: usedMessages(schoolId) }));
        if (paid.length > left) {
          throw new AppError(
            `This needs ${paid.length} WhatsApp/SMS messages and your plan has ${Math.max(0, left)} left this month`,
            409
          );
        }
      }
      const outbound = await tx.outboundMessage.createManyAndReturn({ data: paid });

      await tx.message.createMany({
        data: sent.flatMap((d) =>
          d.userIds.map((receiverId) => ({ senderId, receiverId, subject: 'Fee reminder', content: reminderText(d) }))
        ),
      });
      await tx.feeReminder.createMany({
        data: sent.map((d) => ({ schoolId, studentId: d.id, amount: d.outstanding, sentById: senderId })),
      });
      return { sent, outbound, recentlyReminded: all.length - due.length, unreachable: due.length - sent.length };
    }, { timeout: 30_000 });

    const messages = await deliver(schoolId, outbound, sent);

    // The message is in the app either way; push is the nudge, where a parent allowed it.
    for (const d of sent) {
      void sendPushToUsers(d.userIds, {
        title: 'Fee reminder',
        body: reminderText(d),
        url: appUrl(APP_ROUTES.parentFees),
      });
    }
    if (sent.length > 0) {
      await recordAudit(req, {
        action: 'fee_reminder.sent',
        entity: 'FeeReminder',
        summary: `Sent fee reminders for ${sent.length} student${sent.length === 1 ? '' : 's'}`,
        metadata: { studentIds: sent.map((d) => d.id), channels, messages: outbound.length },
      });
    }
    res.json({ sent: sent.length - messages.notReached, recentlyReminded, unreachable, messages });
  } catch (error) {
    next(error);
  }
};

const channelName = (c: MessageChannel) => (c === 'WHATSAPP' ? 'WhatsApp' : 'SMS');

type Defaulter = Awaited<ReturnType<typeof findDefaulters>>[number];
type Outbound = { id: string; studentId: string | null; channel: MessageChannel; phone: string };

/** Hands the reserved messages to MSG91 and records what became of them. */
async function deliver(schoolId: string, outbound: Outbound[], students: Defaulter[]) {
  if (outbound.length === 0) return { accepted: 0, failed: 0, notReached: 0, error: null };
  const school = await prisma.school.findUniqueOrThrow({ where: { id: schoolId }, select: { name: true } });
  const byId = new Map(students.map((s) => [s.id, s]));
  let error: string | null = null;
  const failed = new Set<string>();

  for (const channel of ['WHATSAPP', 'SMS'] as const) {
    const rows = outbound.filter((m) => m.channel === channel);
    for (let i = 0; i < rows.length; i += BATCH_SIZE) {
      const batch = rows.slice(i, i + BATCH_SIZE);
      const ids = batch.map((m) => m.id);
      const result = await sendBatch(channel, batch.map(({ id, phone, studentId }): TemplateMessage => {
        const s = byId.get(studentId!)!;
        return {
          id, phone,
          values: { student: `${s.firstName} ${s.lastName}`, amount: s.outstanding.toLocaleString('en-IN'), school: school.name },
        };
      }));
      if (result.outcome === 'accepted') {
        await prisma.outboundMessage.updateMany({ where: { id: { in: ids } }, data: { requestId: result.requestId } });
        // A delivery report can overtake this line; it must not be set back to SENT.
        await prisma.outboundMessage.updateMany({ where: { id: { in: ids }, status: 'QUEUED' }, data: { status: 'SENT' } });
        continue;
      }
      error = result.error;
      const rejected = result.outcome === 'rejected';
      if (rejected) ids.forEach((id) => failed.add(id));
      await prisma.outboundMessage.updateMany({
        where: { id: { in: ids } },
        data: { error: result.error, ...(rejected && { status: 'FAILED' }) },
      });
    }
  }

  // Someone with no login whose every message was refused was not reminded, so the 24-hour wait must not apply.
  const notReached = students.filter(
    (s) => s.userIds.length === 0 && outbound.filter((m) => m.studentId === s.id).every((m) => failed.has(m.id))
  );
  if (notReached.length > 0) {
    await prisma.feeReminder.deleteMany({
      where: { studentId: { in: notReached.map((s) => s.id) }, sentAt: { gte: new Date(Date.now() - QUIET_MS) } },
    });
  }
  return { accepted: outbound.length - failed.size, failed: failed.size, notReached: notReached.length, error };
}

/** GET /api/fee-reminders/messages - which channels are set up, what the plan has left, and recent messages */
export const listMessages = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { schoolId } = req.user!;
    const [subscription, used, recent] = await Promise.all([
      prisma.schoolSubscription.findUnique({ where: { schoolId }, include: { plan: true } }),
      prisma.outboundMessage.count({ where: usedMessages(schoolId) }),
      prisma.outboundMessage.findMany({
        where: { schoolId },
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: {
          id: true, channel: true, phone: true, status: true, error: true, createdAt: true,
          student: { select: { firstName: true, lastName: true } },
        },
      }),
    ]);
    res.json({ channels: availableChannels(), allowance: messageAllowance(subscription), used, recent });
  } catch (error) {
    next(error);
  }
};

const reminderText = (d: { firstName: string; lastName: string; outstanding: number }) =>
  `₹${d.outstanding.toLocaleString('en-IN')} in school fees for ${d.firstName} ${d.lastName} is past its due date. ` +
  'If you have already paid, please ignore this message or contact the school office.';
