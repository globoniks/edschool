import { randomUUID } from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { AppError } from '../middleware/errorHandler.js';
import { prisma } from '../lib/prisma.js';
import { settleOpenOrders } from '../utils/gatewayOrders.js';
import { createGatewayOrder, platformKeys } from '../utils/razorpay.js';
import { gstPercent, messageAllowance, planCharge, subscriptionStatus, usedMessages } from '../utils/subscription.js';
import { confirmCheckout, MIN_PAISE, verifySchema } from './onlinePayment.controller.js';

/** The database holds amounts as 32-bit whole numbers. */
const MAX_PAISE = 2_000_000_000;

const activeStudents = (schoolId: string) => prisma.student.count({ where: { schoolId, isActive: true } });

/** The plans a school may pay for: its own while that is running, otherwise any on offer. */
async function payablePlans(schoolId: string) {
  const subscription = await prisma.schoolSubscription.findUnique({ where: { schoolId }, include: { plan: true } });
  // Switching halfway through a paid period needs a price for the difference, so the platform does it.
  if (subscription && subscriptionStatus(subscription) === 'ACTIVE') return { subscription, plans: [subscription.plan] };
  return { subscription, plans: await prisma.plan.findMany({ where: { isActive: true }, orderBy: { pricePaise: 'asc' } }) };
}

/** GET /api/public/plans - the price list on the homepage; no sign-in */
export const listPublicPlans = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const plans = await prisma.plan.findMany({
      where: { isActive: true },
      orderBy: { pricePaise: 'asc' },
      select: {
        id: true, name: true, description: true, pricePaise: true, interval: true,
        perStudent: true, minStudents: true, studentLimit: true, messagesIncluded: true,
      },
    });
    res.set('Cache-Control', 'public, max-age=300').json({ plans, gstPercent: gstPercent() });
  } catch (error) {
    next(error);
  }
};

/** GET /api/billing - the school's plan, what it has used, and what it can pay for */
export const getBilling = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { schoolId } = req.user!;
    const [{ subscription, plans }, students, messagesUsed, payments] = await Promise.all([
      payablePlans(schoolId),
      activeStudents(schoolId),
      prisma.outboundMessage.count({ where: usedMessages(schoolId) }),
      prisma.gatewayOrder.findMany({
        where: { schoolId, purpose: 'SUBSCRIPTION', status: { not: 'CREATED' } },
        orderBy: { paidAt: 'desc' },
        take: 24,
        select: { id: true, amountPaise: true, gstPaise: true, students: true, status: true, paidAt: true, gatewayPaymentId: true, plan: { select: { name: true } } },
      }),
    ]);
    res.json({
      status: subscriptionStatus(subscription),
      paidUntil: subscription?.paidUntil ?? null,
      plan: subscription?.plan ?? null,
      students,
      studentsPaidFor: subscription?.students ?? null,
      gstPercent: gstPercent(),
      messagesUsed,
      messageAllowance: messageAllowance(subscription),
      plans: plans.map((plan) => ({ ...plan, charge: planCharge(plan, students) })),
      payments,
      canPayOnline: platformKeys() !== null,
    });
  } catch (error) {
    next(error);
  }
};

/** POST /api/billing/orders - the school pays for one more period */
export const createPlanOrder = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { planId } = z.object({ planId: z.string().min(1) }).parse(req.body);
    const { schoolId, id: userId, email } = req.user!;
    const plan = (await payablePlans(schoolId)).plans.find((p) => p.id === planId);
    if (!plan) throw new AppError('That plan is not available to your school', 404);
    const { students, gstPaise, amountPaise } = planCharge(plan, await activeStudents(schoolId));
    if (amountPaise > MAX_PAISE) throw new AppError('This amount is too large to pay online. Please contact us.', 409);
    if (amountPaise < MIN_PAISE) throw new AppError('There is nothing to pay for this plan', 409);
    const keys = platformKeys();
    if (!keys) throw new AppError('Plans cannot be paid for online yet', 409);

    let order = await settleOpenOrders({ schoolId, purpose: 'SUBSCRIPTION', planId, students }, keys.keyId, amountPaise);
    if (order && order.status !== 'CREATED') {
      res.json({ settled: order.status });
      return;
    }
    if (!order) {
      const created = await createGatewayOrder(keys, { amountPaise, receipt: randomUUID() });
      order = await prisma.gatewayOrder.create({
        data: {
          schoolId, purpose: 'SUBSCRIPTION', planId, orderId: created.id, keyId: keys.keyId,
          amountPaise, gstPaise, students, createdById: userId,
        },
      });
    }
    res.status(201).json({
      orderId: order.orderId, keyId: order.keyId, amountPaise: order.amountPaise,
      name: process.env.PLATFORM_NAME || 'Globoniks Schools', description: `${plan.name} plan`, email,
    });
  } catch (error) {
    next(error);
  }
};

/** POST /api/billing/verify */
export const verifyPlanOrder = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { orderId, paymentId, signature } = verifySchema.parse(req.body);
    const order = await prisma.gatewayOrder.findFirst({
      where: { orderId, purpose: 'SUBSCRIPTION', schoolId: req.user!.schoolId },
    });
    if (!order) throw new AppError('Payment not found', 404);
    const { status } = await confirmCheckout(order, paymentId, signature);
    res.json({ status });
  } catch (error) {
    next(error);
  }
};
