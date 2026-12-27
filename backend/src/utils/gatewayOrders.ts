import type { GatewayOrder, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { appUrl, APP_ROUTES } from './appUrl.js';
import { formatPaise, money, statusFor, toPaise } from './money.js';
import { sendPushToUsers } from './pushNotification.js';
import { findCapturedPayment, platformKeys, type GatewayKeys, type GatewayPayment } from './razorpay.js';
import { open } from './secretBox.js';
import { renewedUntil } from './subscription.js';

export const keySecretContext = (schoolId: string) => `${schoolId}:razorpay-key`;
export const webhookSecretContext = (schoolId: string) => `${schoolId}:razorpay-webhook`;

/** The keys of the account an order was created in. */
export async function keysFor(order: Pick<GatewayOrder, 'schoolId' | 'purpose' | 'keyId'>): Promise<GatewayKeys> {
  let keys: GatewayKeys | null;
  if (order.purpose === 'SUBSCRIPTION') {
    keys = platformKeys();
  } else {
    const account = await prisma.schoolPaymentAccount.findUnique({ where: { schoolId: order.schoolId } });
    keys = account && { keyId: account.keyId, keySecret: open(account.keySecretEnc, keySecretContext(order.schoolId)) };
  }
  if (!keys || keys.keyId !== order.keyId) {
    throw new AppError('This payment was started with Razorpay keys that have since been replaced. Look it up in Razorpay.', 409);
  }
  return keys;
}

/**
 * Applies money Razorpay says it has received. Every route to "paid" ends here:
 * the browser after checkout, the webhook, and looking an order up by hand. They
 * overlap and repeat, so only the first one changes anything.
 *
 * Money that cannot be applied is never dropped. The order goes to REVIEW, for a
 * person to refund or enter.
 */
export async function creditOrder(orderId: string, payment: GatewayPayment): Promise<GatewayOrder> {
  const { order, isNew, parents } = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "GatewayOrder" WHERE "orderId" = ${orderId} FOR UPDATE`;
    const order = await tx.gatewayOrder.findUniqueOrThrow({ where: { orderId } });
    if (order.status !== 'CREATED') return { order, isNew: false, parents: [] };

    let problem: string | null = null;
    let parents: string[] = [];
    if (payment.amount !== order.amountPaise || payment.currency !== 'INR') {
      problem = `Razorpay received ${payment.currency} ${payment.amount / 100}, not ${formatPaise(order.amountPaise)}`;
    } else if (order.purpose === 'FEE') {
      ({ problem, parents } = await applyToFee(tx, order, payment));
    } else {
      problem = await applyToSubscription(tx, order);
    }

    const updated = await tx.gatewayOrder.update({
      where: { id: order.id },
      data: {
        status: problem ? 'REVIEW' : 'PAID',
        reviewReason: problem,
        gatewayPaymentId: payment.id,
        paidAt: new Date(),
      },
    });
    const what = order.purpose === 'FEE' ? 'Online fee payment' : 'Subscription payment';
    // Written here and not with recordAudit: a webhook has no signed-in user.
    await tx.auditLog.create({
      data: {
        schoolId: order.schoolId,
        actorId: null,
        actorEmail: 'Razorpay',
        actorRole: 'SYSTEM',
        action: order.purpose === 'FEE' ? 'fee_payment.online' : 'subscription.paid',
        entity: order.purpose === 'FEE' ? 'FeePayment' : 'SchoolSubscription',
        entityId: order.feePaymentId ?? order.planId,
        summary: `${what} of ${formatPaise(payment.amount)} received (${payment.id})${problem ? `, needs review: ${problem}` : ''}`,
        metadata: { orderId, paymentId: payment.id, amountPaise: payment.amount, method: payment.method ?? null },
      },
    });
    return { order: updated, isNew: !problem, parents };
  }, { timeout: 15_000 });

  if (isNew && parents.length > 0) {
    void sendPushToUsers(parents, {
      title: 'Payment received',
      body: `${formatPaise(order.amountPaise)} in school fees has been received. Thank you.`,
      url: appUrl(APP_ROUTES.parentFees),
    });
  }
  return order;
}

async function applyToFee(tx: Prisma.TransactionClient, order: GatewayOrder, payment: GatewayPayment) {
  const refuse = (problem: string) => ({ problem, parents: [] as string[] });
  if (!order.feePaymentId) return refuse('The fee was deleted before the payment arrived');
  await tx.$queryRaw`SELECT id FROM "FeePayment" WHERE id = ${order.feePaymentId} FOR UPDATE`;
  const fee = await tx.feePayment.findUniqueOrThrow({
    where: { id: order.feePaymentId },
    include: { student: { select: { parents: { select: { parent: { select: { userId: true } } } } } } },
  });
  // A clerk may have taken cash, or the other parent paid, while this one was at the checkout.
  if (order.amountPaise > toPaise(fee.finalAmount - fee.amountPaid) || fee.status === 'FAILED') {
    return refuse(`Only ${formatPaise(Math.max(0, toPaise(fee.finalAmount - fee.amountPaid)))} was still due when it arrived`);
  }
  const amountPaid = money(fee.amountPaid + order.amountPaise / 100);
  await tx.feePayment.update({
    where: { id: fee.id },
    data: {
      amountPaid,
      status: statusFor(fee.finalAmount, amountPaid),
      paymentDate: new Date(),
      paymentMethod: payment.method ? `Online (${payment.method})` : 'Online',
      transactionId: payment.id,
    },
  });
  return { problem: null, parents: fee.student.parents.flatMap(({ parent }) => parent.userId ?? []) };
}

async function applyToSubscription(tx: Prisma.TransactionClient, order: GatewayOrder): Promise<string | null> {
  const plan = order.planId ? await tx.plan.findUnique({ where: { id: order.planId } }) : null;
  if (!plan) return 'The plan was deleted before the payment arrived';
  // Two different payments at once: the second must extend what the first one set.
  await tx.$queryRaw`SELECT id FROM "School" WHERE id = ${order.schoolId} FOR UPDATE`;
  const current = await tx.schoolSubscription.findUnique({ where: { schoolId: order.schoolId } });
  const data = { planId: plan.id, isTrial: false, students: order.students, paidUntil: renewedUntil(current?.paidUntil, plan.interval) };
  await tx.schoolSubscription.upsert({
    where: { schoolId: order.schoolId },
    create: { schoolId: order.schoolId, ...data },
    update: data,
  });
  return null;
}

/** Asks Razorpay whether an open order has been paid, and applies the money if so. */
export async function reconcile(order: GatewayOrder): Promise<GatewayOrder> {
  if (order.status !== 'CREATED') return order;
  const payment = await findCapturedPayment(await keysFor(order), order.orderId);
  return payment ? creditOrder(order.orderId, payment) : order;
}

/**
 * Before asking for money again, settles open orders for the same thing: a paid
 * order whose confirmation never reached us would otherwise be paid twice.
 * Returns the order to use if one still fits, or the one that turned out paid.
 */
export async function settleOpenOrders(
  where: Prisma.GatewayOrderWhereInput,
  keyId: string,
  amountPaise: number
): Promise<GatewayOrder | null> {
  const open = await prisma.gatewayOrder.findMany({
    where: { ...where, status: 'CREATED', keyId },
    orderBy: { createdAt: 'desc' },
    take: 5,
  });
  const checked = await Promise.all(open.map(reconcile));
  return checked.find((o) => o.status !== 'CREATED') ?? checked.find((o) => o.amountPaise === amountPaise) ?? null;
}
