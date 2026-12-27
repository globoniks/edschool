import { formatRupees } from './dates';

export type PlanStatus = 'NONE' | 'TRIAL' | 'ACTIVE' | 'EXPIRED';

export interface Plan {
  id: string; name: string; description: string | null; pricePaise: number; interval: 'MONTHLY' | 'YEARLY';
  studentLimit: number | null; messagesIncluded: number; isActive: boolean;
  /** The price and the messages are for each student, counted from `minStudents` up. */
  perStudent: boolean; minStudents: number;
}

/** What one period of a plan costs this school now, in paise. `students` is null on a flat plan. */
export interface PlanCharge { students: number | null; netPaise: number; gstPaise: number; amountPaise: number }

export interface Billing {
  status: PlanStatus; paidUntil: string | null; plan: Plan | null;
  students: number; studentsPaidFor: number | null; gstPercent: number; messagesUsed: number; messageAllowance: number;
  plans: (Plan & { charge: PlanCharge })[]; canPayOnline: boolean;
  payments: { id: string; amountPaise: number; gstPaise: number; students: number | null; status: 'PAID' | 'REVIEW'; paidAt: string; gatewayPaymentId: string; plan: { name: string } | null }[];
}

export const STATUS: Record<PlanStatus, { label: string; tone: string }> = {
  NONE: { label: 'No plan', tone: 'bg-gray-100 text-gray-700' },
  TRIAL: { label: 'Trial', tone: 'bg-blue-100 text-blue-800' },
  ACTIVE: { label: 'Active', tone: 'bg-green-100 text-green-800' },
  EXPIRED: { label: 'Expired', tone: 'bg-red-100 text-red-800' },
};

export const priceText = (plan: Pick<Plan, 'pricePaise' | 'interval' | 'perStudent'>) =>
  `${formatRupees(plan.pricePaise / 100)} ${plan.perStudent ? 'per student ' : ''}a ${plan.interval === 'YEARLY' ? 'year' : 'month'}`;
