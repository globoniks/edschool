import { randomBytes, randomUUID } from 'crypto';
import { Response, NextFunction } from 'express';
import { GatewayOrderStatus, type GatewayOrder } from '@prisma/client';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { AppError } from '../middleware/errorHandler.js';
import { prisma } from '../lib/prisma.js';
import { feeStudentScope } from '../utils/accessScope.js';
import { recordAudit } from '../utils/auditLog.js';
import { keySecretContext, keysFor, reconcile, settleOpenOrders, webhookSecretContext } from '../utils/gatewayOrders.js';
import { toPaise } from '../utils/money.js';
import { checkKeys, createGatewayOrder, isCheckoutSignature } from '../utils/razorpay.js';
import { open, seal } from '../utils/secretBox.js';
import { queryEnum } from '../utils/validation.js';

/** Razorpay's smallest payment. */
export const MIN_PAISE = 100;

export const verifySchema = z.object({
  orderId: z.string().min(1).max(100),
  paymentId: z.string().min(1).max(100),
  signature: z.string().min(1).max(200),
});

/** Checks what the browser brought back, then asks Razorpay itself whether the money arrived. */
export async function confirmCheckout(order: GatewayOrder, paymentId: string, signature: string) {
  const { keySecret } = await keysFor(order);
  if (!isCheckoutSignature(order.orderId, paymentId, signature, keySecret)) {
    throw new AppError('This payment could not be verified', 400);
  }
  return reconcile(order);
}

/** GET /api/online-payments/config - whether this school takes fees online */
export const getConfig = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const account = await prisma.schoolPaymentAccount.findUnique({
      where: { schoolId: req.user!.schoolId },
      select: { enabled: true },
    });
    res.json({ enabled: account?.enabled ?? false });
  } catch (error) {
    next(error);
  }
};

/** POST /api/online-payments/orders - a parent starts paying what is left of one fee */
export const createFeeOrder = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { feePaymentId } = z.object({ feePaymentId: z.string().min(1) }).parse(req.body);
    const { schoolId, id: userId, email } = req.user!;
    const student = await feeStudentScope(req);
    const findFee = () =>
      prisma.feePayment.findFirst({
        where: { id: feePaymentId, student },
        include: { feeStructure: { select: { name: true } }, student: { select: { firstName: true, lastName: true } } },
      });
    const fee = await findFee();
    if (!fee) throw new AppError('Fee not found', 404);

    const account = await prisma.schoolPaymentAccount.findUnique({ where: { schoolId }, include: { school: true } });
    if (!account?.enabled) throw new AppError('This school does not take payments online', 409);

    // The amount is always worked out here; the browser never gets to name it.
    const amountPaise = toPaise(fee.finalAmount - fee.amountPaid);
    if (amountPaise <= 0 || fee.status === 'FAILED') throw new AppError('Nothing is due on this fee', 409);
    if (amountPaise < MIN_PAISE) throw new AppError('Amounts under ₹1 cannot be paid online', 409);

    let order = await settleOpenOrders({ feePaymentId, purpose: 'FEE' }, account.keyId, amountPaise);
    if (order && order.status !== 'CREATED') {
      res.json({ settled: order.status });
      return;
    }
    if (!order) {
      const keys = { keyId: account.keyId, keySecret: open(account.keySecretEnc, keySecretContext(schoolId)) };
      const created = await createGatewayOrder(keys, { amountPaise, receipt: randomUUID() });
      order = await prisma.gatewayOrder.create({
        data: { schoolId, purpose: 'FEE', feePaymentId, orderId: created.id, keyId: keys.keyId, amountPaise, createdById: userId },
      });
    }
    res.status(201).json({
      orderId: order.orderId,
      keyId: order.keyId,
      amountPaise,
      name: account.school.name,
      description: `${fee.feeStructure.name} - ${fee.student.firstName} ${fee.student.lastName}`,
      email,
    });
  } catch (error) {
    next(error);
  }
};

/** POST /api/online-payments/verify - the parent's browser reports a finished checkout */
export const verifyFeeOrder = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { orderId, paymentId, signature } = verifySchema.parse(req.body);
    const order = await prisma.gatewayOrder.findFirst({
      where: { orderId, purpose: 'FEE', schoolId: req.user!.schoolId, feePayment: { student: await feeStudentScope(req) } },
    });
    if (!order) throw new AppError('Payment not found', 404);
    const { status } = await confirmCheckout(order, paymentId, signature);
    res.json({ status });
  } catch (error) {
    next(error);
  }
};

/** GET /api/online-payments?status= - finance's list, unresolved problems first */
export const listOnlinePayments = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const status = queryEnum(req.query.status, GatewayOrderStatus);
    const orders = await prisma.gatewayOrder.findMany({
      where: { schoolId: req.user!.schoolId, purpose: 'FEE', ...(status && { status }) },
      select: {
        id: true, orderId: true, gatewayPaymentId: true, amountPaise: true, status: true,
        reviewReason: true, resolvedAt: true, resolutionNote: true, paidAt: true, createdAt: true,
        feePayment: {
          select: {
            receiptNumber: true,
            feeStructure: { select: { name: true } },
            student: { select: { firstName: true, lastName: true, admissionNumber: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const isOpenProblem = (o: (typeof orders)[number]) => o.status === 'REVIEW' && !o.resolvedAt;
    res.json([...orders.filter(isOpenProblem), ...orders.filter((o) => !isOpenProblem(o))]);
  } catch (error) {
    next(error);
  }
};

const findOwnOrder = async (req: AuthRequest) => {
  const order = await prisma.gatewayOrder.findFirst({
    where: { id: req.params.id, schoolId: req.user!.schoolId, purpose: 'FEE' },
  });
  if (!order) throw new AppError('Payment not found', 404);
  return order;
};

/** POST /api/online-payments/:id/check - "the parent says they paid": ask Razorpay */
export const checkOnlinePayment = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { status } = await reconcile(await findOwnOrder(req));
    res.json({ status });
  } catch (error) {
    next(error);
  }
};

/** POST /api/online-payments/:id/resolve - finance has refunded or entered the money by hand */
export const resolveOnlinePayment = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { note } = z.object({ note: z.string().trim().min(1).max(500) }).parse(req.body);
    const order = await findOwnOrder(req);
    const { count } = await prisma.gatewayOrder.updateMany({
      where: { id: order.id, status: 'REVIEW', resolvedAt: null },
      data: { resolvedAt: new Date(), resolutionNote: note },
    });
    if (count === 0) throw new AppError('This payment is not waiting for review', 409);
    await recordAudit(req, {
      action: 'online_payment.resolved',
      entity: 'GatewayOrder',
      entityId: order.id,
      summary: `Resolved online payment ${order.gatewayPaymentId}: ${note}`,
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
};

const settingsSchema = z.object({
  keyId: z.string().trim().regex(/^rzp_(test|live)_\w+$/, 'A Razorpay key id starts with rzp_live_ or rzp_test_').optional(),
  keySecret: z.string().trim().min(1).max(200).optional(),
  enabled: z.boolean().optional(),
});

/** Null when the server's encryption key has changed; the admin must still be able to enter the keys again. */
const readWebhookSecret = (sealed: string, schoolId: string): string | null => {
  try {
    return open(sealed, webhookSecretContext(schoolId));
  } catch {
    return null;
  }
};

/** GET /api/payment-settings - never includes the key secret */
export const getPaymentSettings = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { schoolId } = req.user!;
    const account = await prisma.schoolPaymentAccount.findUnique({ where: { schoolId } });
    res.json(
      account && {
        keyId: account.keyId,
        enabled: account.enabled,
        // Ours, not Razorpay's: the admin has to paste it into their dashboard.
        webhookSecret: readWebhookSecret(account.webhookSecretEnc, schoolId),
        webhookPath: `/webhooks/razorpay/${schoolId}`,
      }
    );
  } catch (error) {
    next(error);
  }
};

/** PUT /api/payment-settings - connect the school's Razorpay account, or switch it on and off */
export const savePaymentSettings = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { keyId, keySecret, enabled } = settingsSchema.parse(req.body);
    const { schoolId } = req.user!;
    if (Boolean(keyId) !== Boolean(keySecret)) throw new AppError('Enter the key id and the key secret together', 400);

    const existing = await prisma.schoolPaymentAccount.findUnique({ where: { schoolId } });
    if (keyId && keySecret) {
      const keySecretEnc = seal(keySecret, keySecretContext(schoolId));
      // An existing webhook secret stays, so payments already under way are still confirmed.
      const webhookSecret = existing && readWebhookSecret(existing.webhookSecretEnc, schoolId);
      const webhookSecretEnc = seal(webhookSecret ?? randomBytes(24).toString('hex'), webhookSecretContext(schoolId));
      await checkKeys({ keyId, keySecret });
      await prisma.schoolPaymentAccount.upsert({
        where: { schoolId },
        create: { schoolId, keyId, keySecretEnc, webhookSecretEnc, enabled },
        update: { keyId, keySecretEnc, webhookSecretEnc, enabled },
      });
    } else {
      if (!existing) throw new AppError('Enter the Razorpay keys first', 400);
      await prisma.schoolPaymentAccount.update({ where: { schoolId }, data: { enabled } });
    }
    await recordAudit(req, {
      action: 'payment_settings.updated',
      entity: 'SchoolPaymentAccount',
      summary: keyId ? `Connected Razorpay account ${keyId}` : `Turned online payments ${enabled ? 'on' : 'off'}`,
    });
    await getPaymentSettings(req, res, next);
  } catch (error) {
    next(error);
  }
};
