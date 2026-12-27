import { Request, Response, NextFunction } from 'express';
import type { GatewayPurpose, OutboundStatus, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { creditOrder, webhookSecretContext } from '../utils/gatewayOrders.js';
import { isWebhookSignature, type GatewayPayment } from '../utils/razorpay.js';
import { open, safeEqual } from '../utils/secretBox.js';

/**
 * Calls from Razorpay and MSG91. There is no session here: what proves the
 * sender is the signature or token, checked before anything else is read.
 * A 5xx makes the sender try again; a 2xx means "do not send this again".
 */

async function handleRazorpay(
  req: Request,
  res: Response,
  secret: string | null,
  scope: { purpose: GatewayPurpose; schoolId?: string }
) {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!secret || !isWebhookSignature(raw, req.get('x-razorpay-signature') ?? '', secret)) {
    res.status(400).json({ error: 'Invalid signature' });
    return;
  }
  const event = JSON.parse(raw.toString('utf8')) as { payload?: { payment?: { entity?: GatewayPayment } } };
  const payment = event.payload?.payment?.entity;
  if (payment?.status === 'captured' && payment.order_id) {
    // A school knows its own webhook secret, so its calls may only ever touch its own fees.
    const order = await prisma.gatewayOrder.findFirst({ where: { orderId: payment.order_id, ...scope } });
    if (order) await creditOrder(order.orderId, payment);
  }
  res.json({ ok: true });
}

/** POST /api/webhooks/razorpay/platform - schools paying for their plan */
export const razorpayPlatformWebhook = async (req: Request, res: Response, next: NextFunction) => {
  try {
    await handleRazorpay(req, res, process.env.RAZORPAY_WEBHOOK_SECRET || null, { purpose: 'SUBSCRIPTION' });
  } catch (error) {
    next(error);
  }
};

/** POST /api/webhooks/razorpay/:schoolId - parents paying a school */
export const razorpaySchoolWebhook = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { schoolId } = req.params;
    const account = await prisma.schoolPaymentAccount.findUnique({ where: { schoolId } });
    const secret = account && open(account.webhookSecretEnc, webhookSecretContext(schoolId));
    await handleRazorpay(req, res, secret, { purpose: 'FEE', schoolId });
  } catch (error) {
    next(error);
  }
};

/** Reports arrive late and out of order; a message only ever moves forward. */
const BEFORE: Record<OutboundStatus, OutboundStatus[]> = {
  QUEUED: [],
  SENT: ['QUEUED'],
  DELIVERED: ['QUEUED', 'SENT'],
  READ: ['QUEUED', 'SENT', 'DELIVERED'],
  FAILED: ['QUEUED', 'SENT'],
};

const SMS_STATUS: Record<string, OutboundStatus> = {
  '0': 'SENT', '1': 'DELIVERED', '2': 'FAILED', '9': 'FAILED', '16': 'FAILED', '17': 'FAILED', '20': 'FAILED', '25': 'FAILED',
};

const reportedStatus = (report: Record<string, unknown>): OutboundStatus | undefined => {
  const event = String(report.eventName ?? '').toUpperCase();
  return event in BEFORE && event !== 'QUEUED' ? (event as OutboundStatus) : SMS_STATUS[String(report.status ?? '')];
};

/** POST /api/webhooks/msg91 - delivery reports */
export const msg91Webhook = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const token = process.env.MSG91_WEBHOOK_TOKEN;
    if (!token || !safeEqual(req.get('x-webhook-token') ?? '', token)) {
      res.status(401).json({ error: 'Invalid token' });
      return;
    }
    let reports: unknown[] = [];
    try {
      const parsed: unknown = JSON.parse(String(req.body));
      reports = Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      // Not JSON: nothing to record, and a 4xx would make MSG91 pause the webhook.
    }
    for (const report of reports) {
      if (typeof report !== 'object' || report === null) continue;
      const r = report as Record<string, unknown>;
      const text = (v: unknown) => (typeof v === 'string' && v !== '' ? v : undefined);
      const status = reportedStatus(r);
      const id = text(r.crqid) ?? text(r.CRQID);
      const requestId = text(r.requestId);
      const phone = String(r.telNum ?? r.customerNumber ?? '').replace(/\D/g, '');
      // SMS reports are matched by request and number; WhatsApp ones carry our own id.
      const routes: Prisma.OutboundMessageWhereInput[] = [
        ...(id ? [{ id }] : []),
        ...(requestId && phone ? [{ requestId, phone }] : []),
      ];
      if (!status || routes.length === 0) continue;
      await prisma.outboundMessage.updateMany({
        where: { OR: routes, status: { in: BEFORE[status] } },
        data: {
          status,
          error: status === 'FAILED' ? (text(r.reason) ?? text(r.failureReason) ?? 'Not delivered').slice(0, 300) : null,
        },
      });
    }
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
};
