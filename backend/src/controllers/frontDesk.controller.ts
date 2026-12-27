import { Response, NextFunction } from 'express';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { AppError } from '../middleware/errorHandler.js';
import { prisma } from '../lib/prisma.js';
import { recordAudit } from '../utils/auditLog.js';
import { appUrl, APP_ROUTES } from '../utils/appUrl.js';
import { sendPushToUsers } from '../utils/pushNotification.js';
import { schoolDay } from '../utils/schoolDay.js';
import { queryString, zText } from '../utils/validation.js';

const zRequired = z.string().trim().min(1);

const visitorSchema = z.object({
  name: zRequired,
  phone: zRequired,
  purpose: zRequired,
  personToMeet: zText,
  badgeNumber: zText,
});

const gatePassSchema = z
  .object({
    studentId: zRequired,
    reason: zRequired,
    /** A guardian on the student's record... */
    parentId: zText,
    /** ...or anyone else, named by hand. */
    collectedBy: zText,
    relationship: zText,
    collectorPhone: zText,
  })
  .refine((d) => d.parentId || (d.collectedBy && d.relationship && d.collectorPhone), {
    path: ['collectedBy'],
    message: 'Choose a guardian, or give the name, relationship and phone of who is collecting',
  });

const passInclude = {
  student: {
    select: {
      id: true, firstName: true, lastName: true, admissionNumber: true,
      class: { select: { name: true, section: true } },
    },
  },
};

/** GET /api/front-desk/visitors?date= - that day's visitors, plus anyone still inside */
export const listVisitors = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { gte, lt } = schoolDay(queryString(req.query.date));
    res.json(
      await prisma.visitor.findMany({
        where: {
          schoolId: req.user!.schoolId,
          OR: [{ checkedInAt: { gte, lt } }, { checkedOutAt: null, checkedInAt: { lt } }],
        },
        orderBy: { checkedInAt: 'desc' },
        take: 500,
      })
    );
  } catch (error) {
    next(error);
  }
};

/** POST /api/front-desk/visitors */
export const checkInVisitor = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = visitorSchema.parse(req.body);
    res.status(201).json(
      await prisma.visitor.create({
        data: { ...data, schoolId: req.user!.schoolId, createdById: req.user!.id },
      })
    );
  } catch (error) {
    next(error);
  }
};

/** POST /api/front-desk/visitors/:id/checkout */
export const checkOutVisitor = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const where = { id: req.params.id, schoolId: req.user!.schoolId };
    const { count } = await prisma.visitor.updateMany({
      where: { ...where, checkedOutAt: null },
      data: { checkedOutAt: new Date() },
    });
    const visitor = await prisma.visitor.findFirst({ where });
    if (!visitor) throw new AppError('Visitor not found', 404);
    if (count === 0) throw new AppError('This visitor has already checked out', 409);
    res.json(visitor);
  } catch (error) {
    next(error);
  }
};

/** GET /api/front-desk/gate-passes?date= */
export const listGatePasses = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    res.json(
      await prisma.gatePass.findMany({
        where: { schoolId: req.user!.schoolId, leftAt: schoolDay(queryString(req.query.date)) },
        include: passInclude,
        orderBy: { leftAt: 'desc' },
        take: 500,
      })
    );
  } catch (error) {
    next(error);
  }
};

/** POST /api/front-desk/gate-passes - a student leaves early; every linked parent is told */
export const issueGatePass = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { parentId, collectedBy, relationship, collectorPhone, studentId, reason } = gatePassSchema.parse(req.body);
    const schoolId = req.user!.schoolId;

    const student = await prisma.student.findFirst({
      where: { id: studentId, schoolId, isActive: true },
      include: { parents: { include: { parent: true } } },
    });
    if (!student) throw new AppError('Student not found', 404);

    const guardian = parentId ? student.parents.find((p) => p.parentId === parentId) : undefined;
    if (parentId && !guardian) throw new AppError('That guardian is not linked to this student', 400);

    const pass = await prisma.gatePass.create({
      data: {
        schoolId,
        studentId,
        reason,
        issuedById: req.user!.id,
        ...(guardian
          ? {
              collectedBy: `${guardian.parent.firstName} ${guardian.parent.lastName}`,
              relationship: guardian.relationship,
              collectorPhone: guardian.parent.phone,
              knownGuardian: true,
            }
          : { collectedBy: collectedBy!, relationship: relationship!, collectorPhone }),
      },
      include: passInclude,
    });

    void sendPushToUsers(
      student.parents.map((p) => p.parent.userId).filter((id): id is string => id !== null),
      {
        title: `${student.firstName} has left school`,
        body: `Collected by ${pass.collectedBy} (${pass.relationship}). Reason: ${reason}`,
        url: appUrl(APP_ROUTES.parentAlerts),
      }
    );
    await recordAudit(req, {
      action: 'gate_pass.issued',
      entity: 'GatePass',
      entityId: pass.id,
      summary: `${student.firstName} ${student.lastName} left early with ${pass.collectedBy} (${pass.relationship})`,
      metadata: { studentId, knownGuardian: pass.knownGuardian },
    });
    res.status(201).json(pass);
  } catch (error) {
    next(error);
  }
};
