import { Request, Response, NextFunction } from 'express';
import { AppError } from '../middleware/errorHandler.js';
import { generateToken } from '../utils/jwt.util.js';
import { hashPassword, comparePassword } from '../utils/password.util.js';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { getUserPermissions } from '../utils/permissions.js';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { recordAudit } from '../utils/auditLog.js';
import { generateTempPassword } from '../utils/tempPassword.js';

const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  /** Omit to have a temporary one generated and returned once. */
  password: z.string().min(8).max(128).optional(),
  role: z.enum([
    'SUPER_ADMIN',
    'SCHOOL_ADMIN',
    'SUB_ADMIN',
    'TEACHER',
    'PARENT',
    'DRIVER',
  ]),
  schoolId: z.string().optional(),
  profile: z.object({
    firstName: z.string(),
    lastName: z.string(),
    phone: z.string().optional(),
  }).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().max(128),
});

/** Compared against when the account doesn't exist, so both failures take the same time. */
const DUMMY_HASH = '$2a$10$CwTycUXWue0Thq9StjUM0uJ8i1Q0v7i9l0p7eE1Hn6E6m1Yz0y6bW';

/**
 * Create a user account.
 *
 * This is an administrative endpoint, never a public sign-up: the role and
 * schoolId come from the request body, so leaving it unauthenticated would let
 * anyone mint a SUPER_ADMIN in any tenant. The route requires an authenticated
 * admin, and a SCHOOL_ADMIN is further confined to non-super roles inside their
 * own school. The very first SUPER_ADMIN is created by `prisma db seed`.
 */
export const register = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const data = registerSchema.parse(req.body);
    const actor = req.user;

    if (!actor) {
      throw new AppError('Authentication required', 401);
    }

    const isSuperAdmin = actor.role === 'SUPER_ADMIN';

    if (!isSuperAdmin) {
      if (actor.role !== 'SCHOOL_ADMIN') {
        throw new AppError('Insufficient permissions', 403);
      }
      if (data.role === 'SUPER_ADMIN') {
        throw new AppError('Only a super admin can create super admin accounts', 403);
      }
      if (data.schoolId && data.schoolId !== actor.schoolId) {
        throw new AppError('Access denied to this school', 403);
      }
    }

    // A school admin always creates inside their own tenant; a super admin may
    // name one and otherwise creates in their own.
    const schoolId = isSuperAdmin ? data.schoolId ?? actor.schoolId : actor.schoolId;
    if (!(await prisma.school.findUnique({ where: { id: schoolId }, select: { id: true } }))) {
      throw new AppError('School not found', 404);
    }

    // Check if user exists
    const existingUser = await prisma.user.findUnique({
      where: { email: data.email },
    });

    if (existingUser) {
      throw new AppError('User already exists', 400);
    }

    // Hash password
    const password = data.password ?? generateTempPassword();
    const hashedPassword = await hashPassword(password);

    // Create user
    const user = await prisma.user.create({
      data: {
        email: data.email,
        password: hashedPassword,
        role: data.role,
        schoolId,
        // The admin chose this password, so the owner must set their own.
        mustChangePassword: true,
        profile: data.profile ? {
          create: data.profile,
        } : undefined,
      },
      include: {
        profile: true,
        school: true,
      },
    });

    await recordAudit(req, {
      action: 'user.created',
      entity: 'User',
      entityId: user.id,
      summary: `Created ${user.role} account ${user.email}`,
      schoolId: user.schoolId || undefined,
    });

    res.status(201).json({
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        profile: user.profile,
      },
      // Shown once, for the admin to hand over. No token: the admin has no
      // business holding a live session for someone else's account.
      ...(data.password ? {} : { temporaryPassword: password }),
    });
  } catch (error) {
    next(error);
  }
};

export const login = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const data = loginSchema.parse(req.body);

    const findByEmail = (email: string) =>
      prisma.user.findUnique({
        where: { email },
        omit: { password: false },
        include: {
          profile: true,
          school: true,
          userTags: { include: { tag: true } },
        },
      });

    // Phone keyboards capitalise the first letter. Accounts are stored in lower
    // case; the exact spelling is tried first for older ones that weren't.
    const user =
      (await findByEmail(data.email)) ?? (await findByEmail(data.email.toLowerCase()));

    const isValid = await comparePassword(data.password, user?.password ?? DUMMY_HASH);

    if (!user || !isValid || !user.isActive || !user.school.isActive) {
      throw new AppError('Invalid email or password', 401);
    }

    // Update last login
    await prisma.user.update({
      where: { id: user.id },
      data: { lastLogin: new Date() },
    });

    // Generate token
    const token = generateToken({
      id: user.id,
      email: user.email,
      role: user.role,
      schoolId: user.schoolId,
    });

    const permissions = getUserPermissions(user);
    const tags = (user.userTags ?? []).map((ut) => ut.tag.slug);

    res.json({
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        profile: user.profile,
        school: user.school,
        tags,
        permissions,
        mustChangePassword: user.mustChangePassword,
      },
      token,
    });
  } catch (error) {
    next(error);
  }
};

export const getProfile = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const userId = (req as any).user.id;

    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        profile: true,
        school: true,
        teacher: true,
        parent: true,
        student: true,
        userTags: { include: { tag: true } },
      },
    });

    if (!user) {
      throw new AppError('User not found', 404);
    }

    const permissions = getUserPermissions(user);
    const tags = (user.userTags ?? []).map((ut) => ut.tag.slug);

    res.json({
      id: user.id,
      email: user.email,
      role: user.role,
      profile: user.profile,
      school: user.school,
      teacher: user.teacher,
      parent: user.parent,
      student: user.student,
      tags,
      permissions,
      mustChangePassword: user.mustChangePassword,
    });
  } catch (error) {
    next(error);
  }
};


const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: z
    .string()
    .min(8, 'New password must be at least 8 characters')
    .max(128, 'New password is too long'),
});

/**
 * POST /api/auth/change-password — the signed-in user rotates their own password.
 *
 * Stamping `passwordChangedAt` invalidates every token issued before now (see
 * authenticate()), so a rotation after a suspected compromise actually ends the
 * attacker's session instead of leaving it valid for the rest of the 7 days.
 */
export const changePassword = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const data = changePasswordSchema.parse(req.body);
    const userId = req.user!.id;

    const user = await prisma.user.findUnique({
      where: { id: userId },
      omit: { password: false },
    });
    if (!user) {
      throw new AppError('User not found', 404);
    }

    const isValid = await comparePassword(data.currentPassword, user.password);
    if (!isValid) {
      // 400, not 401: the session is fine, and clients sign out on a 401.
      throw new AppError('Current password is incorrect', 400);
    }

    if (data.currentPassword === data.newPassword) {
      throw new AppError('New password must be different from the current one', 400);
    }

    await prisma.user.update({
      where: { id: userId },
      data: {
        password: await hashPassword(data.newPassword),
        mustChangePassword: false,
        passwordChangedAt: new Date(),
      },
    });

    await recordAudit(req, {
      action: 'user.password_changed',
      entity: 'User',
      entityId: userId,
      summary: `${user.email} changed their own password`,
    });

    // The caller's current token is now invalid, so they need a fresh login.
    // Sessions from the second of the change are refused too (see
    // auth.middleware), so answer once it is over: otherwise signing in straight
    // away would fail.
    await new Promise((resolve) => setTimeout(resolve, 1000 - (Date.now() % 1000)));
    res.json({
      message: 'Password changed. Please sign in again with your new password.',
      reauthenticate: true,
    });
  } catch (error) {
    next(error);
  }
};
