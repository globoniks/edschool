import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import api from '../../lib/api';
import { DEMO_MAIL } from '../../lib/company';
import type { Plan } from '../../utils/billing';
import { formatRupees } from '../../utils/dates';

type PublicPlan = Omit<Plan, 'isActive'>;
interface PriceList { plans: PublicPlan[]; gstPercent: number }

/** The plans on offer, as the super admin set them: the same rows a school is billed from. */
export const usePriceList = () =>
  useQuery<PriceList>({
    queryKey: ['public-plans'],
    queryFn: () => api.get('/public/plans').then((res) => res.data),
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });

const MAX = 3000;
const period = (p: PublicPlan) => (p.interval === 'YEARLY' ? 'year' : 'month');

export default function Pricing() {
  const { data, isPending } = usePriceList();
  const [typed, setTyped] = useState('500');
  const students = Math.max(1, Math.min(100_000, Math.floor(Number(typed)) || 1));
  const plans = data?.plans ?? [];

  return (
    <section id="pricing" className="scroll-mt-16 bg-[var(--turmeric)] py-20 md:py-28">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="grid items-end gap-8 lg:grid-cols-[1.2fr_1fr]">
          <div>
            <h2 className="text-4xl sm:text-6xl">Pay for the students you have</h2>
            <p className="mt-5 max-w-xl text-lg text-brand-900">
              Every plan has every module. Staff, parents and drivers are free, and so is moving your student list in.
            </p>
          </div>
          {plans.some((p) => p.perStudent) && (
            <div>
              <label htmlFor="students" className="font-semibold text-brand-900">Students in your school</label>
              <div className="mt-2 flex items-center gap-4">
                <input
                  id="students"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={100000}
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  className="site-display w-32 rounded-md border-2 border-brand-900 bg-white px-3 py-2 text-2xl font-bold tabular-nums"
                />
                <input
                  type="range"
                  aria-label="Students, slider"
                  min={50}
                  max={MAX}
                  step={10}
                  value={Math.min(MAX, students)}
                  onChange={(e) => setTyped(e.target.value)}
                  className="h-11 w-full cursor-pointer accent-brand-900"
                />
              </div>
            </div>
          )}
        </div>

        {plans.length > 0 ? (
          <div className="mt-12 grid gap-6 md:grid-cols-2 lg:gap-8">
            {plans.map((plan) => <PlanSheet key={plan.id} plan={plan} students={students} gst={data!.gstPercent} />)}
          </div>
        ) : (
          <p className="mt-12 min-h-[12rem] bg-white p-8 text-lg" role="status">
            {isPending ? 'Loading prices…' : 'Our price list could not be loaded just now. Write to us and we will send it.'}
          </p>
        )}

        <ul className="mt-10 grid gap-x-8 gap-y-5 text-brand-900 sm:grid-cols-2 lg:grid-cols-4">
          <li><strong className="block text-lg">30 days free</strong>Try it with your own data. No card needed.</li>
          <li><strong className="block text-lg">No setup fee</strong>And nothing renews by itself. You decide each time.</li>
          <li><strong className="block text-lg">30-day refund</strong>On your school's first payment. <Link className="underline" to="/refunds">How refunds work</Link></li>
          <li><strong className="block text-lg">A group, or over 2,000 students?</strong><a className="underline" href={DEMO_MAIL}>Ask us for a price</a></li>
        </ul>
        <p className="mt-8 max-w-3xl text-brand-900">
          Students are counted on the day you pay. If parents pay fees online, the money goes straight to your school's own
          Razorpay account and Razorpay charges the school its usual fee. We take no share.
        </p>
      </div>
    </section>
  );
}

function PlanSheet({ plan, students, gst }: { plan: PublicPlan; students: number; gst: number }) {
  const counted = plan.perStudent ? Math.max(plan.minStudents, students) : 1;
  const net = (plan.pricePaise * counted) / 100;
  const tax = (net * gst) / 100;
  const perMonth = plan.pricePaise / 100 / 12;
  const messages = plan.messagesIncluded * counted;
  return (
    <article className="flex flex-col bg-white p-6 sm:p-8">
      <h3 className="text-3xl font-bold">{plan.name}</h3>
      {plan.description && <p className="mt-2 sm:min-h-[3.4rem]">{plan.description}</p>}
      <p className="mt-6">
        <span className="site-display text-6xl font-bold tabular-nums">{formatRupees(plan.pricePaise / 100)}</span>{' '}
        <span className="text-lg">{plan.perStudent ? 'per student ' : ''}a {period(plan)}</span>
      </p>
      {plan.interval === 'YEARLY' && plan.perStudent && <p>That is {formatRupees(perMonth)} a month, paid once a year.</p>}
      {plan.studentLimit && <p>For up to {plan.studentLimit} students.</p>}

      <dl className="mt-6 flex-1 tabular-nums" aria-live="polite">
        {plan.perStudent && <Line label={`${counted.toLocaleString('en-IN')} students`} value={formatRupees(net)} />}
        {gst > 0 && <Line label={`GST at ${gst}%`} value={formatRupees(tax)} />}
        <Line label={`Your school pays, each ${period(plan)}`} value={formatRupees(net + tax)} strong />
        <Line label="WhatsApp and SMS fee reminders" value={messages > 0 ? `${messages.toLocaleString('en-IN')} a month` : 'Not included'} />
      </dl>
      {plan.perStudent && students < plan.minStudents && (
        <p className="mt-3">This plan starts at {plan.minStudents} students.</p>
      )}
      <a href={DEMO_MAIL} className="site-cta mt-6">Start with {plan.name}</a>
    </article>
  );
}

const Line = ({ label, value, strong }: { label: string; value: string; strong?: boolean }) => (
  <div className={`flex items-baseline justify-between gap-4 border-b border-[var(--rule)] py-2.5 ${strong ? 'text-xl font-bold text-brand-900' : ''}`}>
    <dt>{label}</dt>
    <dd className="whitespace-nowrap">{value}</dd>
  </div>
);
