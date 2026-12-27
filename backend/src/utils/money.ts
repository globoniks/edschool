import type { PaymentStatus } from '@prisma/client';

/** Rupee amounts are floats in the database; keep them to whole paise. */
export const money = (n: number) => Math.round(n * 100) / 100;

/** Payment gateways count in paise, as whole numbers. */
export const toPaise = (rupees: number) => Math.round(rupees * 100);

export const formatPaise = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN')}`;

export const statusFor = (finalAmount: number, amountPaid: number): PaymentStatus =>
  amountPaid >= finalAmount ? 'PAID' : amountPaid > 0 ? 'PARTIAL' : 'PENDING';
