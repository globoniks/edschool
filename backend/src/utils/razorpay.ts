import { AppError } from '../middleware/errorHandler.js';
import { hmacHex, safeEqual } from './secretBox.js';

/**
 * Everything that knows Razorpay's API. Nothing outside this file builds a
 * Razorpay request, so another gateway would replace this file.
 */
export interface GatewayKeys {
  keyId: string;
  keySecret: string;
}

export interface GatewayPayment {
  id: string;
  order_id: string | null;
  amount: number;
  currency: string;
  status: string;
  method?: string;
}

async function call<T>(keys: GatewayKeys, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    // Overridden only by the tests, which run a stand-in for Razorpay.
    res = await fetch(`${process.env.RAZORPAY_API_BASE || 'https://api.razorpay.com/v1'}${path}`, {
      method,
      headers: {
        Authorization: `Basic ${Buffer.from(`${keys.keyId}:${keys.keySecret}`).toString('base64')}`,
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    console.error('[razorpay] no answer', method, path, error);
    throw new AppError('Razorpay could not be reached. Please try again in a moment.', 502);
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: { description?: string } }) | null;
  // Not passed on as 401: in this app that means the user's own session has ended.
  if (res.status === 401) throw new AppError('Razorpay did not accept the API keys', 422);
  if (!res.ok || !data) {
    console.error('[razorpay]', method, path, res.status, data?.error);
    throw new AppError('Razorpay could not process this request. Please try again later.', 502);
  }
  return data;
}

/** Throws unless the keys belong to a working account. */
export const checkKeys = (keys: GatewayKeys) => call(keys, 'GET', '/orders?count=1');

export const createGatewayOrder = (
  keys: GatewayKeys,
  order: { amountPaise: number; receipt: string; notes?: Record<string, string> }
) =>
  call<{ id: string }>(keys, 'POST', '/orders', {
    amount: order.amountPaise,
    currency: 'INR',
    receipt: order.receipt,
    notes: order.notes,
  });

/** The money received for an order, or null while there is none. */
export async function findCapturedPayment(keys: GatewayKeys, orderId: string): Promise<GatewayPayment | null> {
  const { items } = await call<{ items: GatewayPayment[] }>(keys, 'GET', `/orders/${encodeURIComponent(orderId)}/payments`);
  const captured = items.find((p) => p.status === 'captured');
  if (captured) return captured;
  // Accounts set to capture by hand hold the money and return it days later unless it is claimed.
  const held = items.find((p) => p.status === 'authorized');
  if (!held) return null;
  const claimed = await call<GatewayPayment>(keys, 'POST', `/payments/${encodeURIComponent(held.id)}/capture`, {
    amount: held.amount,
    currency: held.currency,
  });
  return claimed.status === 'captured' ? claimed : null;
}

/** What the browser hands back after paying; proves it came from Razorpay. */
export const isCheckoutSignature = (orderId: string, paymentId: string, signature: string, keySecret: string) =>
  safeEqual(signature, hmacHex(`${orderId}|${paymentId}`, keySecret));

export const isWebhookSignature = (rawBody: Buffer, signature: string, webhookSecret: string) =>
  safeEqual(signature, hmacHex(rawBody, webhookSecret));

/** The account that school subscriptions are paid into, or null when billing online is not set up. */
export function platformKeys(): GatewayKeys | null {
  const { RAZORPAY_KEY_ID: keyId, RAZORPAY_KEY_SECRET: keySecret } = process.env;
  return keyId && keySecret ? { keyId, keySecret } : null;
}
