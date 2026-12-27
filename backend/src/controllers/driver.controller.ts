import { Response, NextFunction } from 'express';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { createLogin } from '../utils/account.js';
import { recordAudit } from '../utils/auditLog.js';
import { zDate, zOptionalDate, zOptionalEmail, zText } from '../utils/validation.js';

function getSchoolId(req: AuthRequest): string {
  const schoolId = req.user!.schoolId;
  if (!schoolId) throw new AppError('School context required', 403);
  return schoolId;
}

const createDriverSchema = z.object({
  employeeId: z.string().trim().min(1, 'Employee ID is required'),
  firstName: z.string().trim().min(1, 'First name is required'),
  lastName: z.string().trim().min(1, 'Last name is required'),
  phone: z.string().trim().min(1, 'Phone is required'),
  email: zOptionalEmail,
  dateOfBirth: zOptionalDate,
  gender: zText,
  address: zText,
  bloodGroup: zText,
  photo: zText,
  licenseNumber: z.string().trim().min(1, 'License number is required'),
  licenseType: z.string().trim().min(1, 'License type is required'),
  licenseExpiry: zDate,
  experience: z.number().int().min(0).optional(),
  previousEmployer: zText,
  emergencyContactName: zText,
  emergencyContactPhone: zText,
  emergencyContactRelation: zText,
  salary: z.number().min(0).nullable().optional(),
  joiningDate: zOptionalDate,
  createLogin: z.boolean().optional().default(true),
});

export const listDrivers = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const schoolId = getSchoolId(req);

    const drivers = await prisma.driver.findMany({
      where: { schoolId },
      include: {
        user: {
          select: { id: true, email: true, isActive: true, lastLogin: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const driverIds = drivers
      .filter((d) => d.userId)
      .map((d) => d.userId!);

    const busAssignments = driverIds.length
      ? await prisma.bus.findMany({
          where: { driverId: { in: driverIds }, schoolId },
          select: { id: true, busNumber: true, driverId: true },
        })
      : [];

    const busMap = new Map<string, { id: string; busNumber: string }[]>();
    for (const bus of busAssignments) {
      if (!bus.driverId) continue;
      const list = busMap.get(bus.driverId) ?? [];
      list.push({ id: bus.id, busNumber: bus.busNumber });
      busMap.set(bus.driverId, list);
    }

    const result = drivers.map((d) => ({
      ...d,
      assignedBuses: d.userId ? busMap.get(d.userId) ?? [] : [],
    }));

    res.json(result);
  } catch (error) {
    next(error);
  }
};

export const getDriver = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const schoolId = getSchoolId(req);
    const { id } = req.params;

    const driver = await prisma.driver.findFirst({
      where: { id, schoolId },
      include: {
        user: {
          select: { id: true, email: true, isActive: true, lastLogin: true },
        },
      },
    });

    if (!driver) throw new AppError('Driver not found', 404);

    const assignedBuses = driver.userId
      ? await prisma.bus.findMany({
          where: { driverId: driver.userId, schoolId },
          select: { id: true, busNumber: true },
        })
      : [];

    res.json({ ...driver, assignedBuses });
  } catch (error) {
    next(error);
  }
};

const forEmail = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';

export const createDriver = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const schoolId = getSchoolId(req);
    const data = createDriverSchema.parse(req.body);

    const existingEmp = await prisma.driver.findUnique({
      where: { schoolId_employeeId: { schoolId, employeeId: data.employeeId } },
    });
    if (existingEmp) throw new AppError('Employee ID already exists', 400);

    const { createLogin: wantsLogin, joiningDate, ...fields } = data;
    const school = await prisma.school.findUniqueOrThrow({ where: { id: schoolId }, select: { code: true } });
    const { driver, credentials } = await prisma.$transaction(async (tx) => {
      const login = wantsLogin
        ? await createLogin(tx, {
            // Logins are unique across all schools and employee ids are not, so the school is part of it.
            email: data.email || `${forEmail(data.employeeId)}@${forEmail(school.code)}.driver.local`,
            role: 'DRIVER',
            schoolId,
            firstName: data.firstName,
            lastName: data.lastName,
            phone: data.phone,
          })
        : null;
      const driver = await tx.driver.create({
        data: { ...fields, schoolId, userId: login?.userId, joiningDate: joiningDate ?? new Date(), isActive: true },
        include: { user: { select: { id: true, email: true } } },
      });
      return {
        driver,
        credentials: login && { loginEmail: login.loginEmail, temporaryPassword: login.temporaryPassword },
      };
    });

    await recordAudit(req, {
      action: 'driver.created',
      entity: 'Driver',
      entityId: driver.id,
      summary: `Added driver ${driver.firstName} ${driver.lastName} (${driver.employeeId})`,
      metadata: { loginCreated: credentials !== null },
    });

    // The temporary password is shown to the admin once and never stored in clear.
    res.status(201).json({ ...driver, ...credentials });
  } catch (error) {
    next(error);
  }
};

const updateDriverSchema = createDriverSchema.omit({ createLogin: true }).partial();

export const updateDriver = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const schoolId = getSchoolId(req);
    const { id } = req.params;
    const { joiningDate, ...data } = updateDriverSchema.parse(req.body);

    const existing = await prisma.driver.findFirst({ where: { id, schoolId } });
    if (!existing) throw new AppError('Driver not found', 404);

    if (data.employeeId && data.employeeId !== existing.employeeId) {
      const dup = await prisma.driver.findUnique({ where: { schoolId_employeeId: { schoolId, employeeId: data.employeeId } } });
      if (dup) throw new AppError('Employee ID already exists', 400);
    }

    const driver = await prisma.driver.update({
      where: { id },
      data: {
        ...data,
        ...(joiningDate && { joiningDate }),
      },
      include: {
        user: { select: { id: true, email: true } },
      },
    });

    if (existing.userId) {
      await prisma.userProfile.updateMany({
        where: { userId: existing.userId },
        data: {
          ...(data.firstName ? { firstName: data.firstName } : {}),
          ...(data.lastName ? { lastName: data.lastName } : {}),
          ...(data.phone ? { phone: data.phone } : {}),
        },
      });
    }

    res.json(driver);
  } catch (error) {
    next(error);
  }
};

export const deleteDriver = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const schoolId = getSchoolId(req);
    const { id } = req.params;

    const driver = await prisma.driver.findFirst({ where: { id, schoolId } });
    if (!driver) throw new AppError('Driver not found', 404);

    // Together: a driver removed but still able to sign in would be worse than neither.
    await prisma.$transaction([
      ...(driver.userId
        ? [
            prisma.bus.updateMany({ where: { driverId: driver.userId }, data: { driverId: null } }),
            prisma.user.update({ where: { id: driver.userId }, data: { isActive: false } }),
          ]
        : []),
      prisma.driver.delete({ where: { id } }),
    ]);

    await recordAudit(req, {
      action: 'driver.deleted',
      entity: 'Driver',
      entityId: id,
      summary: `Removed driver ${driver.firstName} ${driver.lastName} (${driver.employeeId})`,
    });

    res.json({ message: 'Driver deleted' });
  } catch (error) {
    next(error);
  }
};

export const toggleDriverStatus = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const schoolId = getSchoolId(req);
    const { id } = req.params;

    const driver = await prisma.driver.findFirst({ where: { id, schoolId } });
    if (!driver) throw new AppError('Driver not found', 404);

    const updated = await prisma.driver.update({
      where: { id },
      data: { isActive: !driver.isActive },
    });

    if (driver.userId) {
      await prisma.user.update({
        where: { id: driver.userId },
        data: { isActive: !driver.isActive },
      });
    }

    res.json(updated);
  } catch (error) {
    next(error);
  }
};
