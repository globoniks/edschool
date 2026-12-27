import type { Plan, PlanInterval, Prisma, SchoolSubscription } from '@prisma/client';
import { daysUntil, schoolNow } from './schoolTime.js';

export type SubscriptionStatus = 'NONE' | 'TRIAL' | 'ACTIVE' | 'EXPIRED';

export const subscriptionStatus = (s: Pick<SchoolSubscription, 'isTrial' | 'paidUntil'> | null): SubscriptionStatus =>
  !s ? 'NONE' : daysUntil(s.paidUntil) < 0 ? 'EXPIRED' : s.isTrial ? 'TRIAL' : 'ACTIVE';

/** One billing period later; 31 January plus a month is the last day of February. */
export function addInterval(from: Date, interval: PlanInterval): Date {
  const months = interval === 'YEARLY' ? 12 : 1;
  const lastDay = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + months, Math.min(from.getUTCDate(), lastDay)));
}

/** Paying early must not cost the days already paid for. */
export const renewedUntil = (current: Date | null | undefined, interval: PlanInterval): Date => {
  const { today } = schoolNow();
  return addInterval(current && current > today ? current : today, interval);
};

const monthStart = () => {
  const { today } = schoolNow();
  return new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
};

/** Messages that count against this month's allowance. Failed ones cost nothing. */
export const usedMessages = (schoolId?: string): Prisma.OutboundMessageWhereInput => ({
  ...(schoolId && { schoolId }),
  createdAt: { gte: monthStart() },
  status: { not: 'FAILED' },
});

/** Paid messages come out of the platform's pocket, so only a current plan includes any. */
export const messageAllowance = (s: (SchoolSubscription & { plan: Plan }) | null): number =>
  s && ['ACTIVE', 'TRIAL'].includes(subscriptionStatus(s))
    ? s.plan.messagesIncluded * (s.plan.perStudent ? s.students ?? s.plan.minStudents : 1)
    : 0;

/** GST added to plan prices. Zero until the business is registered and sets it. */
export const gstPercent = (): number => Number(process.env.PLATFORM_GST_PERCENT || 0);

/** What a school pays for one period of a plan, in paise. */
export function planCharge(plan: Pick<Plan, 'pricePaise' | 'perStudent' | 'minStudents'>, activeStudents: number) {
  const students = plan.perStudent ? Math.max(plan.minStudents, activeStudents) : null;
  const netPaise = plan.pricePaise * (students ?? 1);
  const gstPaise = Math.round((netPaise * gstPercent()) / 100);
  return { students, netPaise, gstPaise, amountPaise: netPaise + gstPaise };
}
