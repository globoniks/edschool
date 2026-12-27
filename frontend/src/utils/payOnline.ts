import api from '../lib/api';

export interface CheckoutOrder {
  orderId: string;
  keyId: string;
  amountPaise: number;
  name: string;
  description: string;
  email: string;
}

/**
 * paid: credited. review: money arrived but someone at the office has to look at
 * it. pending: paid in the browser, not confirmed yet. cancelled: nothing paid.
 */
export type PaymentOutcome = 'paid' | 'review' | 'pending' | 'cancelled';

interface CheckoutResult {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
  }
}

const SCRIPT = 'https://checkout.razorpay.com/v1/checkout.js';

const loadCheckout = (): Promise<void> =>
  new Promise((resolve, reject) => {
    if (window.Razorpay) return resolve();
    const script = document.createElement('script');
    script.src = SCRIPT;
    script.onload = () => resolve();
    script.onerror = () => {
      // Removed, so that trying again loads it afresh.
      script.remove();
      reject(new Error('The payment window could not be loaded. Check your connection and try again.'));
    };
    document.head.appendChild(script);
  });

const OUTCOMES: Record<string, PaymentOutcome> = { PAID: 'paid', REVIEW: 'review' };

/**
 * Takes one payment. `base` is the API that owns the order: /online-payments for
 * school fees, /billing for the school's own plan.
 */
export async function payOnline(base: '/online-payments' | '/billing', request: Record<string, string>): Promise<PaymentOutcome> {
  const [{ data: order }] = await Promise.all([
    api.post<CheckoutOrder | { settled: string }>(`${base}/orders`, request),
    loadCheckout(),
  ]);
  // An earlier payment turned out to have gone through.
  if ('settled' in order) return OUTCOMES[order.settled] ?? 'pending';

  const result = await new Promise<CheckoutResult | null>((resolve) => {
    new window.Razorpay!({
      key: order.keyId,
      order_id: order.orderId,
      amount: order.amountPaise,
      currency: 'INR',
      name: order.name,
      description: order.description,
      prefill: { email: order.email },
      handler: resolve,
      modal: { ondismiss: () => resolve(null) },
    }).open();
  });
  if (!result) return 'cancelled';

  try {
    const { data } = await api.post<{ status: string }>(`${base}/verify`, {
      orderId: result.razorpay_order_id,
      paymentId: result.razorpay_payment_id,
      signature: result.razorpay_signature,
    });
    return OUTCOMES[data.status] ?? 'pending';
  } catch {
    // The money has left the customer's account, so this must not read as "payment failed".
    return 'pending';
  }
}

export const OUTCOME_TEXT: Record<Exclude<PaymentOutcome, 'cancelled'>, string> = {
  paid: 'Payment received. Thank you.',
  review: 'Your payment arrived, but could not be applied automatically. The office will sort it out; please do not pay again.',
  pending: 'Your payment is being confirmed. This can take a few minutes; please do not pay again.',
};
