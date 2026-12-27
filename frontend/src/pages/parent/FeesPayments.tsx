import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DollarSign } from 'lucide-react';
import { clsx } from 'clsx';
import api from '../../lib/api';
import { useAuthStore } from '../../store/authStore';
import EmptyState from '../../components/EmptyState';
import LoadingSpinner from '../../components/LoadingSpinner';
import Pagination from '../../components/Pagination';
import { useToast } from '../../components/ToastProvider';
import { formatDay, formatRupees, todayISO } from '../../utils/dates';
import { OUTCOME_TEXT, payOnline } from '../../utils/payOnline';
import { refreshQueries } from '../../utils/refreshQueries';

export default function ParentFeesPayments() {
  const { user } = useAuthStore();
  const [selectedChildId, setSelectedChildId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const queryClient = useQueryClient();
  const { showSuccess, showError, showInfo } = useToast();
  const [paying, setPaying] = useState<string | null>(null);
  /** Paid here but not confirmed yet: offering to pay again would invite a second payment. */
  const [unconfirmed, setUnconfirmed] = useState<Set<string>>(new Set());

  const { data: dashboardData, isLoading, error } = useQuery({
    queryKey: ['parent-dashboard'],
    queryFn: () => api.get('/parents/dashboard').then((res) => res.data),
    enabled: user?.role === 'PARENT',
  });

  const { data: online } = useQuery<{ enabled: boolean }>({
    queryKey: ['online-payments-config'],
    queryFn: () => api.get('/online-payments/config').then((res) => res.data),
    enabled: user?.role === 'PARENT',
  });

  const pay = async (feePaymentId: string) => {
    setPaying(feePaymentId);
    try {
      const outcome = await payOnline('/online-payments', { feePaymentId });
      if (outcome === 'paid') showSuccess(OUTCOME_TEXT.paid);
      else if (outcome !== 'cancelled') {
        showInfo(OUTCOME_TEXT[outcome]);
        setUnconfirmed((ids) => new Set(ids).add(feePaymentId));
      }
    } catch (err) {
      showError((err as Error).message);
    } finally {
      setPaying(null);
      void refreshQueries(queryClient, 'parent-dashboard', 'fee-payments');
    }
  };

  const children = dashboardData?.children || [];
  const child = children.find((c: any) => c.studentId === selectedChildId) ?? children[0];

  const { data: history, error: historyError } = useQuery({
    queryKey: ['fee-payments', child?.studentId, page],
    queryFn: () =>
      api.get('/fees/payments', { params: { studentId: child.studentId, page, limit: 10 } }).then((res) => res.data),
    enabled: !!child,
  });

  if (isLoading) {
    return <div className="flex items-center justify-center min-h-[400px]"><LoadingSpinner size="lg" /></div>;
  }
  if (error) return <p role="alert" className="card text-red-700">{error.message}</p>;

  const dues = child?.fees?.dues ?? [];
  const today = todayISO();
  // Only charges that money has been received for belong in a payment history.
  const paid = (history?.payments ?? []).filter((p: any) => p.amountPaid > 0);

  return (
    <div className="pb-20 md:pb-0">
      <div className="mb-4">
        <h1 className="text-2xl font-bold text-gray-900">Fees & Payments</h1>
        <p className="text-sm text-gray-600 mt-1">What is due and what has been received.{online && !online.enabled && ' To pay, please contact the school office.'}</p>
      </div>

      {children.length > 1 && (
        <div className="flex flex-wrap gap-2 mb-4" role="group" aria-label="Child">
          {children.map((c: any) => (
            <button
              key={c.studentId}
              type="button"
              aria-pressed={c === child}
              onClick={() => { setSelectedChildId(c.studentId); setPage(1); }}
              className={clsx('px-3 py-1.5 rounded-lg text-sm font-medium', c === child ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200')}
            >
              {c.firstName} {c.lastName}
            </button>
          ))}
        </div>
      )}

      <div className="card mb-6">
        <div className="flex items-baseline justify-between gap-3 mb-4">
          <h2 className="text-lg font-semibold">Due</h2>
          <span className="text-lg font-bold">{formatRupees(child?.fees?.totalPending)}</span>
        </div>
        {dues.length === 0 ? (
          <p className="text-sm text-gray-600">Nothing is due.</p>
        ) : (
          <ul className="space-y-3">
            {dues.map((fee: any) => {
              const overdue = String(fee.dueDate).slice(0, 10) < today;
              return (
                <li key={fee.id} className="border border-gray-200 rounded-lg p-4 flex items-start justify-between gap-3">
                  <div>
                    <p className="font-medium">{fee.feeStructureName}</p>
                    <p className={clsx('text-sm', overdue ? 'text-red-700 font-medium' : 'text-gray-600')}>
                      {overdue ? 'Overdue since' : 'Due'} {formatDay(fee.dueDate)}
                    </p>
                    {fee.paid > 0 && (
                      <p className="text-sm text-gray-600">{formatRupees(fee.paid)} of {formatRupees(fee.amount)} paid</p>
                    )}
                  </div>
                  <div className="text-right">
                    <p className="font-semibold whitespace-nowrap">{formatRupees(fee.due)}</p>
                    {unconfirmed.has(fee.id) ? (
                      <p className="text-sm text-gray-600 mt-2">Being confirmed</p>
                    ) : online?.enabled && (
                      <button
                        type="button"
                        className="btn btn-primary mt-2 whitespace-nowrap"
                        disabled={paying !== null}
                        aria-label={`Pay ${formatRupees(fee.due)} for ${fee.feeStructureName}`}
                        onClick={() => void pay(fee.id)}
                      >
                        {paying === fee.id ? 'Please wait...' : 'Pay now'}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="card">
        <h2 className="text-lg font-semibold mb-4">Payment history</h2>
        {historyError ? (
          <p role="alert" className="text-red-700">{historyError.message}</p>
        ) : paid.length > 0 ? (
          <ul className="space-y-3">
            {paid.map((p: any) => (
              <li key={p.id} className="border border-gray-200 rounded-lg p-4 flex items-start justify-between gap-3">
                <div>
                  <p className="font-medium">{p.feeStructure?.name || 'Fee'}</p>
                  <p className="text-sm text-gray-600">
                    {p.paymentDate ? new Date(p.paymentDate).toLocaleDateString() : 'Date not recorded'}
                    {p.paymentMethod && ` · ${p.paymentMethod}`}
                  </p>
                  {p.receiptNumber && <p className="text-xs text-gray-500">Receipt {p.receiptNumber}</p>}
                </div>
                <div className="text-right">
                  <p className="font-semibold">{formatRupees(p.amountPaid)}</p>
                  <span className={clsx('badge', p.status === 'PAID' ? 'bg-green-100 text-green-800' : 'bg-yellow-100 text-yellow-800')}>
                    {p.status === 'PAID' ? 'Paid in full' : `Part of ${formatRupees(p.finalAmount)}`}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState icon={<DollarSign className="w-16 h-16 text-gray-400" />} title="No payments yet" description="Payments received by the school appear here" />
        )}
        {history?.pagination && (
          <Pagination currentPage={page} totalPages={history.pagination.pages} onPageChange={setPage} showInfo={false} />
        )}
      </div>
    </div>
  );
}
