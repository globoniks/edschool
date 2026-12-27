import { Response, NextFunction } from 'express';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { AppError } from '../middleware/errorHandler.js';
import { prisma } from '../lib/prisma.js';
import { createLogin } from '../utils/account.js';
import { recordAudit } from '../utils/auditLog.js';
import { formatPaise } from '../utils/money.js';
import { schoolNow } from '../utils/schoolTime.js';
import { messageAllowance, subscriptionStatus, usedMessages } from '../utils/subscription.js';
import { zDay, zText } from '../utils/validation.js';

/** The business side of the platform. Super admin only; see billing.routes.ts. */

/** GET /api/platform/schools - every school, its plan and its use of it */
export const listSchools = async (_req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const [schools, messages] = await Promise.all([
      prisma.school.findMany({
        select: {
          id: true, name: true, code: true, isActive: true, createdAt: true,
          subscription: { include: { plan: true } },
          paymentAccount: { select: { enabled: true } },
          _count: { select: { students: { where: { isActive: true } } } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.outboundMessage.groupBy({ by: ['schoolId'], where: usedMessages(), _count: true }),
    ]);
    const used = new Map(messages.map((m) => [m.schoolId, m._count]));
    res.json(
      schools.map(({ subscription, paymentAccount, _count, ...school }) => ({
        ...school,
        plan: subscription?.plan ?? null,
        status: subscriptionStatus(subscription),
        paidUntil: subscription?.paidUntil ?? null,
        studentsPaidFor: subscription?.students ?? null,
        messageAllowance: messageAllowance(subscription),
        students: _count.students,
        messagesUsed: used.get(school.id) ?? 0,
        takesFeesOnline: paymentAccount?.enabled ?? false,
      }))
    );
  } catch (error) {
    next(error);
  }
};

const newSchoolSchema = z.object({
  name: z.string().trim().min(1).max(200),
  code: z.string().trim().min(1).max(40),
  admin: z.object({
    firstName: z.string().trim().min(1).max(100),
    lastName: z.string().trim().min(1).max(100),
    email: z.string().trim().toLowerCase().email(),
    phone: zText,
  }),
  planId: zText,
  trialDays: z.number().int().min(1).max(365).default(30),
});

/** POST /api/platform/schools - a new customer: the school, its first admin, and a trial */
export const onboardSchool = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { name, code, admin, planId, trialDays } = newSchoolSchema.parse(req.body);
    const result = await prisma.$transaction(async (tx) => {
      if (await tx.school.findUnique({ where: { code }, select: { id: true } })) {
        throw new AppError(`The code ${code} is already used by another school`, 409);
      }
      if (planId && !(await tx.plan.findFirst({ where: { id: planId, isActive: true } }))) {
        throw new AppError('Plan not found', 404);
      }
      const school = await tx.school.create({
        data: {
          name, code,
          ...(planId && {
            subscription: {
              // The last day is included, so a 30-day trial starting today ends 29 days from now.
              create: { planId, isTrial: true, paidUntil: new Date(schoolNow().today.getTime() + (trialDays - 1) * 86_400_000) },
            },
          }),
        },
      });
      const { loginEmail, temporaryPassword } = await createLogin(tx, { ...admin, role: 'SCHOOL_ADMIN', schoolId: school.id });
      return { school, login: { loginEmail, temporaryPassword } };
    });
    await recordAudit(req, {
      action: 'school.created',
      entity: 'School',
      entityId: result.school.id,
      summary: `Added school ${name} (${code}) with admin ${result.login.loginEmail}`,
      schoolId: result.school.id,
    });
    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
};

const subscriptionSchema = z.object({ planId: z.string().min(1), isTrial: z.boolean(), paidUntil: zDay,
  // Only a per-student plan counts them.
  students: z.number().int().positive().max(1_000_000).nullable().default(null),
});

/** PUT /api/platform/schools/:id/subscription - set by hand: a trial, a bank transfer, a change of plan */
export const setSubscription = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const input = subscriptionSchema.parse(req.body);
    const schoolId = req.params.id;
    const [school, plan] = await Promise.all([
      prisma.school.findUnique({ where: { id: schoolId }, select: { id: true } }),
      prisma.plan.findUnique({ where: { id: input.planId } }),
    ]);
    if (!school) throw new AppError('School not found', 404);
    if (!plan) throw new AppError('Plan not found', 404);
    const data = { ...input, students: plan.perStudent ? input.students : null };
    const subscription = await prisma.schoolSubscription.upsert({
      where: { schoolId },
      create: { schoolId, ...data },
      update: data,
    });
    await recordAudit(req, {
      action: 'subscription.updated',
      entity: 'SchoolSubscription',
      entityId: subscription.id,
      summary: `Set plan ${plan.name}${data.isTrial ? ' (trial)' : ''} until ${data.paidUntil.toISOString().slice(0, 10)}`,
      schoolId,
    });
    res.json({ status: subscriptionStatus(subscription) });
  } catch (error) {
    next(error);
  }
};

const planFields = {
  name: z.string().trim().min(1).max(100),
  description: zText,
  pricePaise: z.number().int().min(0).max(1_000_000_000),
  studentLimit: z.number().int().positive().max(1_000_000).nullable().optional(),
  messagesIncluded: z.number().int().min(0).max(1_000_000),
  minStudents: z.number().int().positive().max(1_000_000).optional(),
};
const newPlanSchema = z.object({ ...planFields, interval: z.enum(['MONTHLY', 'YEARLY']), perStudent: z.boolean().default(false) });
// Not the interval, nor whether it is per student: a payment already under way would then buy something else.
const editPlanSchema = z.object({ ...planFields, isActive: z.boolean() }).partial();

/** GET /api/platform/plans */
export const listPlans = async (_req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    res.json(
      await prisma.plan.findMany({
        include: { _count: { select: { subscriptions: true } } },
        orderBy: [{ isActive: 'desc' }, { pricePaise: 'asc' }],
      })
    );
  } catch (error) {
    next(error);
  }
};

/** POST /api/platform/plans */
export const createPlan = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const plan = await prisma.plan.create({ data: newPlanSchema.parse(req.body) });
    await recordAudit(req, {
      action: 'plan.created', entity: 'Plan', entityId: plan.id,
      summary: `Created plan ${plan.name} at ${formatPaise(plan.pricePaise)}${plan.perStudent ? ' per student' : ''} ${plan.interval.toLowerCase()}`,
    });
    res.status(201).json(plan);
  } catch (error) {
    next(error);
  }
};

/** PATCH /api/platform/plans/:id - a new price applies from each school's next payment */
export const updatePlan = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = editPlanSchema.parse(req.body);
    const plan = await prisma.plan.update({ where: { id: req.params.id }, data });
    await recordAudit(req, {
      action: 'plan.updated', entity: 'Plan', entityId: plan.id,
      summary: `Updated plan ${plan.name}`,
      metadata: data,
    });
    res.json(plan);
  } catch (error) {
    next(error);
  }
};
