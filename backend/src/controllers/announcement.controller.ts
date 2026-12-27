import { schoolNow } from '../utils/schoolTime.js';
import { Response, NextFunction } from 'express';
import { AnnouncementTarget, type Prisma } from '@prisma/client';
import { AppError } from '../middleware/errorHandler.js';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { prisma } from '../lib/prisma.js';
import { queryEnum, zOptionalDate } from '../utils/validation.js';
import { appUrl, APP_ROUTES } from '../utils/appUrl.js';
import { sendPushToSchool, sendPushToSchoolRole } from '../utils/pushNotification.js';

const createAnnouncementSchema = z.object({
  title: z.string().trim().min(1),
  content: z.string().trim().min(1),
  targetAudience: z.array(z.nativeEnum(AnnouncementTarget)).min(1),
  attachments: z.array(z.string()).optional(),
  isImportant: z.boolean().optional(),
  expiresAt: zOptionalDate,
});

/** Staff see every live announcement; everyone else only what is addressed to them. */
function audienceScope(req: AuthRequest): Prisma.AnnouncementWhereInput {
  const { role, schoolId } = req.user!;
  const audience: Partial<Record<string, AnnouncementTarget[]>> = {
    PARENT: ['ALL', 'PARENTS'],
    TEACHER: ['ALL', 'TEACHERS'],
    DRIVER: ['ALL'],
  };
  const mine = audience[role];
  return {
    schoolId,
    // Shown up to and including the expiry day.
    OR: [{ expiresAt: null }, { expiresAt: { gte: schoolNow().today } }],
    ...(mine && { targetAudience: { hasSome: mine } }),
  };
}

export const createAnnouncement = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const data = createAnnouncementSchema.parse(req.body);
    const schoolId = req.user!.schoolId;
    const createdBy = req.user!.id;

    const announcement = await prisma.announcement.create({
      data: {
        title: data.title,
        content: data.content,
        targetAudience: data.targetAudience,
        attachments: data.attachments || [],
        isImportant: data.isImportant || false,
        expiresAt: data.expiresAt || null,
        schoolId,
        createdBy,
      },
    });

    // Fire-and-forget push to target audience
    try {
      const payload = {
        title: data.title,
        body: data.content.slice(0, 120) + (data.content.length > 120 ? '…' : ''),
        url: appUrl(APP_ROUTES.announcements),
      };
      if (data.targetAudience.includes('ALL')) {
        sendPushToSchool(schoolId, payload);
      } else {
        if (data.targetAudience.includes('PARENTS')) sendPushToSchoolRole(schoolId, 'PARENT', payload);
        if (data.targetAudience.includes('TEACHERS')) sendPushToSchoolRole(schoolId, 'TEACHER', payload);
      }
    } catch (_) {}

    res.status(201).json(announcement);
  } catch (error) {
    next(error);
  }
};

export const getAnnouncements = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const targetAudience = queryEnum(req.query.targetAudience, AnnouncementTarget);
    const where: Prisma.AnnouncementWhereInput = {
      AND: [audienceScope(req), targetAudience ? { targetAudience: { has: targetAudience } } : {}],
    };

    const MAX_ANNOUNCEMENTS = 500;
    const announcements = await prisma.announcement.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: MAX_ANNOUNCEMENTS,
    });

    res.json(announcements);
  } catch (error) {
    next(error);
  }
};

export const getAnnouncement = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { id } = req.params;

    const announcement = await prisma.announcement.findFirst({
      where: { ...audienceScope(req), id },
    });

    if (!announcement) {
      throw new AppError('Announcement not found', 404);
    }

    res.json(announcement);
  } catch (error) {
    next(error);
  }
};

