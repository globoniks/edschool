import { FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import api from '../lib/api';
import { API_BASE_URL } from '../lib/platform';
import { FormField, Input, Textarea } from '../components/FormField';
import Modal from '../components/Modal';
import { FormActions, ListState, PageHeader, Tabs } from '../components/OpsPage';
import { useToast } from '../components/ToastProvider';
import { usePermissions } from '../hooks/usePermissions';
import { formatRupees } from '../utils/dates';
import { refreshQueries } from '../utils/refreshQueries';

interface OnlinePayment {
  id: string; orderId: string; gatewayPaymentId: string | null; amountPaise: number;
  status: 'CREATED' | 'PAID' | 'REVIEW'; reviewReason: string | null; resolvedAt: string | null;
  resolutionNote: string | null; paidAt: string | null; createdAt: string;
  feePayment: {
    receiptNumber: string | null; feeStructure: { name: string };
    student: { firstName: string; lastName: string; admissionNumber: string };
  } | null;
}
interface Settings { keyId: string; enabled: boolean; webhookSecret: string | null; webhookPath: string }

export default function OnlinePayments() {
  const { canManageFees, showUsersAndPermissions } = usePermissions();
  const isAdmin = showUsersAndPermissions();
  const [tab, setTab] = useState<'payments' | 'setup'>('payments');
  if (!canManageFees()) return <p className="text-gray-600">You do not have access to online payments.</p>;
  return (
    <div>
      <PageHeader title="Online payments" subtitle="Fees parents pay with Razorpay, straight into the school's own account" />
      {isAdmin && (
        <Tabs value={tab} onChange={setTab} tabs={[{ value: 'payments', label: 'Payments' }, { value: 'setup', label: 'Setup' }]} />
      )}
      {tab === 'payments' ? <Payments /> : <Setup />}
    </div>
  );
}

function Payments() {
  const queryClient = useQueryClient();
  const { showSuccess, showError, showInfo } = useToast();
  const [resolving, setResolving] = useState<OnlinePayment | null>(null);
  const [note, setNote] = useState('');
  const query = useQuery<OnlinePayment[]>({
    queryKey: ['online-payments'],
    queryFn: () => api.get('/online-payments').then((res) => res.data),
  });
  const refresh = () => void refreshQueries(queryClient, 'online-payments');
  const check = useMutation({
    mutationFn: (id: string) => api.post<{ status: string }>(`/online-payments/${id}/check`),
    onSuccess: ({ data }) =>
      data.status === 'CREATED' ? showInfo('Razorpay has not received any money for this') : showSuccess('Razorpay has received this payment'),
    onError: (err: Error) => showError(err.message),
    onSettled: refresh,
  });
  const resolve = useMutation({
    mutationFn: () => api.post(`/online-payments/${resolving!.id}/resolve`, { note }),
    onSuccess: () => { showSuccess('Marked as dealt with'); setResolving(null); setNote(''); },
    onError: (err: Error) => showError(err.message),
    onSettled: refresh,
  });

  return (
    <div className="card">
      <ListState
        query={query}
        isEmpty={query.data?.length === 0}
        empty={{ title: 'No online payments yet', description: 'They appear here when a parent pays from the app' }}
      >
        <ul className="divide-y divide-gray-100">
          {query.data?.map((p) => {
            const problem = p.status === 'REVIEW' && !p.resolvedAt;
            const student = p.feePayment?.student;
            return (
              <li key={p.id} className="py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium text-gray-900">
                    {student ? `${student.firstName} ${student.lastName}` : 'Fee no longer on record'}{' '}
                    <span className="font-normal text-gray-500">
                      {student && `${student.admissionNumber} · ${p.feePayment!.feeStructure.name}`}
                    </span>
                  </p>
                  <p className="text-sm text-gray-600 break-all">
                    {new Date(p.paidAt ?? p.createdAt).toLocaleString()} · {p.gatewayPaymentId ?? p.orderId}
                  </p>
                  {p.reviewReason && (
                    <p className={clsx('text-sm', problem ? 'text-red-700' : 'text-gray-600')}>
                      {p.reviewReason}.{' '}
                      {problem ? 'Refund it in Razorpay, or record it on the right fee.' : `Dealt with: ${p.resolutionNote}`}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="font-semibold">{formatRupees(p.amountPaise / 100)}</span>
                  {p.status === 'PAID' && <span className="badge bg-green-100 text-green-800">Paid</span>}
                  {p.status === 'CREATED' && (
                    <>
                      <span className="badge bg-gray-100 text-gray-700">Not completed</span>
                      <button type="button" className="btn btn-secondary text-sm" disabled={check.isPending} onClick={() => check.mutate(p.id)}>
                        Check
                      </button>
                    </>
                  )}
                  {problem && (
                    <button type="button" className="btn btn-primary text-sm" onClick={() => setResolving(p)}>Mark dealt with</button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </ListState>
      {resolving && (
        <Modal title="What was done with this payment?" onClose={() => setResolving(null)}>
          <form onSubmit={(e) => { e.preventDefault(); resolve.mutate(); }}>
            <FormField label="Note" required hint="For example: refunded in Razorpay on 5 January">
              <Textarea rows={3} required maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
            </FormField>
            <FormActions busy={resolve.isPending} label="Save" onCancel={() => setResolving(null)} />
          </form>
        </Modal>
      )}
    </div>
  );
}

function Setup() {
  const queryClient = useQueryClient();
  const { showSuccess, showError } = useToast();
  const [keyId, setKeyId] = useState('');
  const [keySecret, setKeySecret] = useState('');
  const query = useQuery<Settings | null>({
    queryKey: ['payment-settings'],
    queryFn: () => api.get('/payment-settings').then((res) => res.data),
  });
  const save = useMutation({
    mutationFn: (body: { keyId?: string; keySecret?: string; enabled?: boolean }) => api.put('/payment-settings', body),
    onSuccess: () => { showSuccess('Saved'); setKeyId(''); setKeySecret(''); },
    onError: (err: Error) => showError(err.message),
    onSettled: () => void refreshQueries(queryClient, 'payment-settings'),
  });
  const submit = (e: FormEvent) => { e.preventDefault(); save.mutate({ keyId, keySecret }); };
  const settings = query.data;

  return (
    <ListState query={query} isEmpty={false} empty={{ title: '' }}>
      {settings && (
        <div className="card mb-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-lg font-semibold">{settings.enabled ? 'Parents can pay online' : 'Online payment is switched off'}</h2>
              <p className="text-sm text-gray-600">
                Razorpay key {settings.keyId}
                {settings.keyId.startsWith('rzp_test_') && ' (test mode: no real money moves)'}
              </p>
            </div>
            <button type="button" className="btn btn-secondary" disabled={save.isPending} onClick={() => save.mutate({ enabled: !settings.enabled })}>
              {settings.enabled ? 'Switch off' : 'Switch on'}
            </button>
          </div>
          <h3 className="text-base font-medium">Add this webhook in Razorpay</h3>
          <p className="text-sm text-gray-600 mb-3">
            In Razorpay, open Account &amp; Settings, then Webhooks, and add these with the event <strong>payment.captured</strong>.
            Without it, a payment is missed when a parent closes the app too early.
          </p>
          {settings.webhookSecret ? (
            <dl className="text-sm space-y-2">
              <div><dt className="text-gray-600">Webhook URL</dt><dd className="font-mono break-all">{new URL(API_BASE_URL + settings.webhookPath, window.location.origin).href}</dd></div>
              <div><dt className="text-gray-600">Secret</dt><dd className="font-mono break-all">{settings.webhookSecret}</dd></div>
            </dl>
          ) : (
            <p role="alert" className="text-sm text-red-700">The saved keys can no longer be read. Enter them again below, then update the secret in Razorpay.</p>
          )}
        </div>
      )}
      <form onSubmit={submit} className="card max-w-xl">
        <h2 className="text-lg font-semibold mb-1">{settings ? 'Replace the keys' : "Connect the school's Razorpay account"}</h2>
        <p className="text-sm text-gray-600 mb-4">
          Fees go directly to this account. In Razorpay, open Account &amp; Settings, then API keys. The secret is stored encrypted and never shown again.
        </p>
        <FormField label="Key ID" required>
          <Input required autoComplete="off" placeholder="rzp_live_..." value={keyId} onChange={(e) => setKeyId(e.target.value)} />
        </FormField>
        <FormField label="Key secret" required>
          <Input required type="password" autoComplete="new-password" value={keySecret} onChange={(e) => setKeySecret(e.target.value)} />
        </FormField>
        <button type="submit" className="btn btn-primary" disabled={save.isPending}>{save.isPending ? 'Checking...' : 'Check and save'}</button>
      </form>
    </ListState>
  );
}
