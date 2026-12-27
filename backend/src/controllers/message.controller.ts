import { Response, NextFunction } from 'express';
import type { Prisma } from '@prisma/client';
import { AppError } from '../middleware/errorHandler.js';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { prisma } from '../lib/prisma.js';
import { appUrl, APP_ROUTES } from '../utils/appUrl.js';
import { assertInSchool, taughtClassIds } from '../utils/accessScope.js';
import { sendPushToUsers } from '../utils/pushNotification.js';
import { zText } from '../utils/validation.js';

const createMessageSchema = z.object({
  receiverId: z.string().min(1),
  subject: zText,
  content: z.string().trim().min(1).max(10_000),
  attachments: z.array(z.string()).max(10).optional(),
});

const sendToClassSchema = z.object({
  classId: z.string().min(1),
  subject: zText,
  content: z.string().trim().min(1).max(10_000),
});

/** Parents and drivers write to staff; only staff can write to families. */
const isStaff = (role: string) => role !== 'PARENT' && role !== 'DRIVER';

/** Active accounts at the caller's school that the caller may write to. */
const recipientWhere = (req: AuthRequest): Prisma.UserWhereInput => ({
  schoolId: req.user!.schoolId,
  isActive: true,
  id: { not: req.user!.id },
  ...(!isStaff(req.user!.role) && { role: { in: ['SCHOOL_ADMIN', 'SUB_ADMIN', 'TEACHER'] } }),
});

const ROLE_LABEL: Record<string, string> = {
  SUPER_ADMIN: 'Admin',
  SCHOOL_ADMIN: 'Admin',
  SUB_ADMIN: 'Office',
  TEACHER: 'Teacher',
  PARENT: 'Parent',
  DRIVER: 'Driver',
};

const person = {
  id: true,
  role: true,
  email: true,
  profile: { select: { firstName: true, lastName: true } },
  teacher: { select: { firstName: true, lastName: true } },
  parent: { select: { firstName: true, lastName: true } },
} satisfies Prisma.UserSelect;

/** The person's name, falling back to their role rather than exposing an email address. */
const nameOf = (u: Prisma.UserGetPayload<{ select: typeof person }>) => {
  const n = u.teacher ?? u.parent ?? u.profile;
  return n ? `${n.firstName} ${n.lastName}`.trim() : ROLE_LABEL[u.role];
};

const preview = (m: { subject?: string | null; content: string }) => {
  const text = m.subject || m.content;
  return text.length > 80 ? `${text.slice(0, 80)}…` : text;
};

/** GET /messages/recipients - people the current user can message */
export const getRecipients = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const users = await prisma.user.findMany({
      where: recipientWhere(req),
      select: {
        ...person,
        parent: {
          select: {
            firstName: true,
            lastName: true,
            students: { take: 2, select: { student: { select: { firstName: true, lastName: true } } } },
          },
        },
      },
      take: 6000,
    });

    res.json(
      users
        .map((u) => {
          const children = u.parent?.students.map((s) => `${s.student.firstName} ${s.student.lastName}`).join(', ');
          return {
            userId: u.id,
            label: `${nameOf(u)} (${ROLE_LABEL[u.role]})${children ? ` – ${children}` : ''}`,
            type: ROLE_LABEL[u.role].toLowerCase(),
          };
        })
        .sort((a, b) => a.label.localeCompare(b.label))
    );
  } catch (error) {
    next(error);
  }
};

/** GET /messages/recipient-classes - classes the current user can send a message to (for "Send to class") */
export const getRecipientClasses = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    if (!isStaff(req.user!.role)) {
      return res.json([]);
    }
    const where: Prisma.ClassWhereInput = {
      schoolId: req.user!.schoolId,
      ...(req.user!.role === 'TEACHER' && { id: { in: await taughtClassIds(req) } }),
    };

    const classes = await prisma.class.findMany({
      where,
      orderBy: [{ name: 'asc' }, { section: 'asc' }],
      select: { id: true, name: true, section: true },
    });

    res.json(classes);
  } catch (error) {
    next(error);
  }
};

/** POST /messages/send-to-class - send one message per parent of students in the class (teachers: own classes only) */
export const sendToClass = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const data = sendToClassSchema.parse(req.body);
    const senderId = req.user!.id;
    const schoolId = req.user!.schoolId;

    if (!isStaff(req.user!.role)) {
      throw new AppError('Insufficient permissions', 403);
    }
    await assertInSchool(schoolId, { classId: data.classId });
    if (req.user!.role === 'TEACHER' && !(await taughtClassIds(req)).includes(data.classId)) {
      throw new AppError('You do not have access to this class', 403);
    }

    const studentsInClass = await prisma.student.findMany({
      where: { classId: data.classId, schoolId, isActive: true },
      select: { id: true },
    });
    const studentIds = studentsInClass.map((s) => s.id);
    if (studentIds.length === 0) {
      throw new AppError('No students in this class', 400);
    }

    const parentLinks = await prisma.parentStudent.findMany({
      where: { studentId: { in: studentIds } },
      include: { parent: { select: { userId: true } } },
    });
    const parentUserIds = [...new Set(
      parentLinks.map((pl) => pl.parent.userId).filter((id): id is string => !!id)
    )];
    if (parentUserIds.length === 0) {
      throw new AppError('No parents of this class have a login yet', 400);
    }

    const created = await prisma.message.createMany({
      data: parentUserIds.map((receiverId) => ({
        senderId,
        receiverId,
        subject: data.subject,
        content: data.content,
        attachments: [],
      })),
    });

    void sendPushToUsers(parentUserIds, {
      title: 'New Message (Class)',
      body: preview(data),
      url: appUrl(APP_ROUTES.messages),
    });

    res.status(201).json({ count: created.count, message: `Message sent to ${created.count} parent(s)` });
  } catch (error) {
    next(error);
  }
};

export const sendMessage = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const data = createMessageSchema.parse(req.body);
    const senderId = req.user!.id;

    const receiver = await prisma.user.findFirst({
      where: { AND: [recipientWhere(req), { id: data.receiverId }] },
      select: { id: true },
    });
    if (!receiver) {
      throw new AppError('Recipient not found', 404);
    }

    const message = await prisma.message.create({
      data: {
        ...data,
        senderId,
        attachments: data.attachments || [],
      },
    });

    void sendPushToUsers([receiver.id], {
      title: 'New Message',
      body: preview(data),
      url: appUrl(APP_ROUTES.messages),
    });

    res.status(201).json(message);
  } catch (error) {
    next(error);
  }
};

export const getMessages = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const userId = req.user!.id;
    const { type = 'received' } = req.query;

    const where: any = type === 'sent' ? { senderId: userId } : { receiverId: userId };

    const messages = await prisma.message.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 300,
    });

    const people = await prisma.user.findMany({
      where: { id: { in: [...new Set(messages.flatMap((m) => [m.senderId, m.receiverId]))] } },
      select: person,
    });
    const byId = new Map(people.map((u) => [u.id, { id: u.id, name: nameOf(u), role: u.role }]));

    res.json(
      messages.map((m) => ({
        ...m,
        sender: byId.get(m.senderId) ?? null,
        receiver: byId.get(m.receiverId) ?? null,
      }))
    );
  } catch (error) {
    next(error);
  }
};

export const markAsRead = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { id } = req.params;
    const userId = req.user!.id;

    const message = await prisma.message.findUnique({
      where: { id },
    });

    if (!message || message.receiverId !== userId) {
      throw new AppError('Message not found', 404);
    }

    const updated = await prisma.message.update({
      where: { id },
      data: { isRead: true },
    });

    res.json(updated);
  } catch (error) {
    next(error);
  }
};

