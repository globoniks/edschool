import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import { ListState, PageHeader } from '../components/OpsPage';
import { useToast } from '../components/ToastProvider';
import { STATUS, priceText, type Billing as BillingData } from '../utils/billing';
import { formatDay, formatRupees } from '../utils/dates';
import { OUTCOME_TEXT, payOnline } from '../utils/payOnline';
import { refreshQueries } from '../utils/refreshQueries';

export default function Billing() {
  const queryClient = useQueryClient();
  const { showSuccess, showError, showInfo } = useToast();
  const [paying, setPaying] = useState<string | null>(null);
  const query = useQuery<BillingData>({ queryKey: ['billing'], queryFn: () => api.get('/billing').then((res) => res.data) });
  const data = query.data;

  const pay = async (plan: BillingData['plans'][number]) => {
    setPaying(plan.id);
    try {
      const outcome = await payOnline('/billing', { planId: plan.id });
      if (outcome === 'paid') showSuccess(OUTCOME_TEXT.paid);
      else if (outcome !== 'cancelled') showInfo(OUTCOME_TEXT[outcome]);
    } catch (err) {
      showError((err as Error).message);
    } finally {
      setPaying(null);
      void refreshQueries(queryClient, 'billing');
    }
  };

  return (
    <div>
      <PageHeader title="Plan and billing" subtitle="Your school's plan, and what it includes" />
      <ListState query={query} isEmpty={false} empty={{ title: '' }}>
        {data && (
          <>
            <div className="card mb-6">
              <div className="flex items-center gap-3 mb-1">
                <h2 className="text-lg font-semibold">{data.plan?.name ?? 'No plan yet'}</h2>
                {data.plan && <span className={`badge ${STATUS[data.status].tone}`}>{STATUS[data.status].label}</span>}
              </div>
              {data.paidUntil && (
                <p className="text-sm text-gray-600">
                  {data.status === 'EXPIRED' ? 'Ended on' : data.status === 'TRIAL' ? 'Trial runs until' : 'Paid until'} {formatDay(data.paidUntil)}
                </p>
              )}
              <dl className="grid sm:grid-cols-2 gap-4 mt-4 text-sm">
                <div>
                  <dt className="text-gray-600">Students</dt>
                  <dd className="text-lg font-semibold">{data.students}{data.plan?.studentLimit ? ` of ${data.plan.studentLimit}` : ''}</dd>
                  {data.plan?.studentLimit && data.students > data.plan.studentLimit && (
                    <p className="text-amber-700">Over what this plan covers</p>
                  )}
                  {data.studentsPaidFor !== null && (
                    <p className={data.students > data.studentsPaidFor ? 'text-amber-700' : 'text-gray-600'}>
                      Paid for {data.studentsPaidFor}. New students are counted when you renew.
                    </p>
                  )}
                </div>
                <div>
                  <dt className="text-gray-600">WhatsApp and SMS this month</dt>
                  <dd className="text-lg font-semibold">{data.messagesUsed} of {data.messageAllowance}</dd>
                </div>
              </dl>
            </div>

            <h2 className="text-lg font-semibold mb-3">{data.status === 'ACTIVE' ? 'Renew' : 'Choose a plan'}</h2>
            {data.plans.length === 0 && <p className="card text-sm text-gray-600 mb-6">No plans are on offer yet.</p>}
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4 mb-2">
              {data.plans.map((plan) => (
                <div key={plan.id} className="card flex flex-col">
                  <h3 className="font-semibold">{plan.name}</h3>
                  <p className="text-xl font-bold my-1">{priceText(plan)}</p>
                  {plan.description && <p className="text-sm text-gray-600">{plan.description}</p>}
                  <ul className="text-sm text-gray-600 my-3 flex-1">
                    {plan.perStudent ? (
                      <li>
                        {plan.charge.students} students × {formatRupees(plan.pricePaise / 100)} = {formatRupees(plan.charge.netPaise / 100)}
                        {data.students < plan.minStudents && ` (the plan starts at ${plan.minStudents} students)`}
                      </li>
                    ) : (
                      <li>{plan.studentLimit ? `Up to ${plan.studentLimit} students` : 'Any number of students'}</li>
                    )}
                    {plan.charge.gstPaise > 0 && <li>GST at {data.gstPercent}%: {formatRupees(plan.charge.gstPaise / 100)}</li>}
                    <li>{plan.messagesIncluded * (plan.charge.students ?? 1)} WhatsApp or SMS messages a month</li>
                  </ul>
                  {data.canPayOnline && plan.charge.amountPaise > 0 && (
                    <button type="button" className="btn btn-primary" disabled={paying !== null} onClick={() => void pay(plan)}>
                      {paying === plan.id ? 'Please wait...' : `Pay ${formatRupees(plan.charge.amountPaise / 100)}`}
                    </button>
                  )}
                </div>
              ))}
            </div>
            <p className="text-sm text-gray-600 mb-6">
              {data.canPayOnline ? 'Days you have already paid for are kept.' : 'To pay or change your plan, please contact us.'}
            </p>

            {data.payments.length > 0 && (
              <div className="card">
                <h2 className="text-lg font-semibold mb-2">Payments</h2>
                <ul className="divide-y divide-gray-100 text-sm">
                  {data.payments.map((p) => (
                    <li key={p.id} className="py-2 flex justify-between gap-3">
                      <span>
                        {new Date(p.paidAt).toLocaleDateString()} · {p.plan?.name ?? 'Plan'}{p.students !== null && ` for ${p.students} students`}{' '}
                        <span className="text-gray-500 break-all">{p.gatewayPaymentId}</span>
                        {p.status === 'REVIEW' && <span className="text-amber-700"> · being looked into</span>}
                      </span>
                      <span className="text-right">
                        <span className="font-semibold">{formatRupees(p.amountPaise / 100)}</span>
                        {p.gstPaise > 0 && <span className="block text-gray-500">incl. {formatRupees(p.gstPaise / 100)} GST</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </ListState>
    </div>
  );
}
