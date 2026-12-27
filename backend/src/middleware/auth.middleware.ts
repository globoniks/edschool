import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { AppError } from './errorHandler.js';
import { prisma } from '../lib/prisma.js';
import { getUserPermissions } from '../utils/permissions.js';

export interface AuthRequest extends Request {
  user?: {
    id: string;
    email: string;
    role: string;
    schoolId: string;
    tags?: string[];
    permissions?: string[];
  };
}

/**
 * Turns a token into the user it stands for, checked against the database so
 * that a deactivated account or a changed password takes effect at once. Shared
 * by the HTTP middleware and the socket handshake.
 */
export async function resolveUser(token: string): Promise<NonNullable<AuthRequest['user']>> {
  const decoded = jwt.verify(token, process.env.JWT_SECRET!) as { id: string; iat?: number };

  const user = await prisma.user.findUnique({
    where: { id: decoded.id },
    include: {
      school: true,
      userTags: { include: { tag: true } },
    },
  });

  if (!user || !user.isActive || user.school?.isActive === false) {
    throw new AppError('User not found or inactive', 401);
  }

  // A password change (self-service or an admin reset) retires every token
  // issued before it, so a rotation actually ends existing sessions instead
  // of leaving them valid for the remainder of the token's lifetime.
  //
  // `iat` only has second granularity, so a token minted in the *same* second
  // as the change would survive a strict `<` comparison — a small but real
  // hole. No legitimate token is ever issued in the same second as a password
  // change (neither login nor register stamps passwordChangedAt), so tokens
  // from that second are retired too.
  if (user.passwordChangedAt && decoded.iat) {
    const changedAtSeconds = Math.floor(user.passwordChangedAt.getTime() / 1000);
    if (decoded.iat <= changedAtSeconds) {
      throw new AppError('Session expired, please sign in again', 401);
    }
  }

  const permissions = getUserPermissions(user);
  const tags = (user.userTags ?? []).map((ut) => ut.tag.slug);

  return {
    id: user.id,
    email: user.email,
    role: user.role,
    schoolId: user.schoolId,
    tags,
    permissions,
  };
}

export const authenticate = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '');

    if (!token) {
      throw new AppError('Authentication required', 401);
    }

    const user = await resolveUser(token);
    req.user = user;

    // If user is a parent, check if they have children linked
    if (user.role === 'PARENT') {
      const parent = await prisma.parent.findFirst({
        where: { userId: user.id },
        include: {
          students: {
            select: { id: true },
          },
        },
      });

      if (!parent) {
        throw new AppError('Parent profile not found', 404);
      }

      if (!parent.students || parent.students.length === 0) {
        throw new AppError('Access denied: No children linked to your account. Please contact the school administrator.', 403);
      }
    }

    next();
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError) {
      next(new AppError('Invalid token', 401));
    } else {
      next(error);
    }
  }
};

export const authorize = (...roles: string[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(new AppError('Authentication required', 401));
    }

    if (!roles.includes(req.user.role)) {
      return next(new AppError('Insufficient permissions', 403));
    }

    next();
  };
};

/** Spec name: require one of the given roles (SUPER_ADMIN bypass not applied here). */
export const authorizeRoles = (...roles: string[]) => authorize(...roles);

/**
 * Allow if user has any of the given permission keys.
 * SUPER_ADMIN bypasses. SCHOOL_ADMIN bypasses tag checks (full school control).
 * SUB_ADMIN and TEACHER: permissions come from merged tag permissions.
 * PARENT: only own child-related routes (handled separately).
 */
export const authorizePermissions = (...permissionKeys: string[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(new AppError('Authentication required', 401));
    }
    if (req.user.role === 'SUPER_ADMIN' || req.user.role === 'SCHOOL_ADMIN') {
      return next();
    }
    const userPerms = req.user.permissions ?? [];
    const hasAny = permissionKeys.some((p) => userPerms.includes(p));
    if (!hasAny) {
      return next(new AppError('Insufficient permissions', 403));
    }
    next();
  };
};

/**
 * Allow if user is TEACHER or has any of the given permission keys (or is SUPER_ADMIN/SCHOOL_ADMIN).
 * Use for routes where both teachers and HOD/academic sub-admins can access.
 */
export const allowTeacherOrPermission = (...permissionKeys: string[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(new AppError('Authentication required', 401));
    }
    if (req.user.role === 'SUPER_ADMIN' || req.user.role === 'SCHOOL_ADMIN') {
      return next();
    }
    if (req.user.role === 'TEACHER') {
      return next();
    }
    const userPerms = req.user.permissions ?? [];
    const hasAny = permissionKeys.some((p) => userPerms.includes(p));
    if (!hasAny) {
      return next(new AppError('Insufficient permissions', 403));
    }
    next();
  };
};

/** Backward-compat alias for authorizePermissions */
export const authorizeByPermission = (...permissionKeys: string[]) =>
  authorizePermissions(...permissionKeys);

/**
 * Check if user has any of the specified permissions
 */
export const hasPermission = (req: AuthRequest, ...allowedRoles: string[]): boolean => {
  if (!req.user) return false;
  return allowedRoles.includes(req.user.role);
};

/**
 * Middleware to check if user can access multi-school (SUPER_ADMIN only)
 */
export const requireSuperAdmin = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (!req.user || req.user.role !== 'SUPER_ADMIN') {
    return next(new AppError('Super admin access required', 403));
  }
  next();
};

/**
 * Middleware to check if a parent has children linked to their account
 * Parents without children should not have access to the system
 */
export const requireParentWithChildren = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    if (!req.user) {
      return next(new AppError('Authentication required', 401));
    }

    if (req.user.role !== 'PARENT') {
      // Not a parent, skip this check
      return next();
    }

    // Check if parent exists and has children
    const parent = await prisma.parent.findFirst({
      where: { userId: req.user.id },
      include: {
        students: {
          select: { id: true },
        },
      },
    });

    if (!parent) {
      return next(new AppError('Parent profile not found', 404));
    }

    if (!parent.students || parent.students.length === 0) {
      return next(new AppError('Access denied: No children linked to your account. Please contact the school administrator.', 403));
    }

    next();
  } catch (error) {
    next(error);
  }
};

