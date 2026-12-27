import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import api from '../lib/api';
import ConfirmDialog from '../components/ConfirmDialog';
import { ListState, PageHeader, Tabs } from '../components/OpsPage';
import { useToast } from '../components/ToastProvider';
import { usePermissions } from '../hooks/usePermissions';
import { refreshQueries } from '../utils/refreshQueries';
import { className } from '../utils/className';
import { formatRupees } from '../utils/dates';

interface Defaulter {
  id: string; firstName: string; lastName: string; admissionNumber: string; isActive: boolean;
  class: { name: string; section: string | null } | null;
  outstanding: number; daysOverdue: number;
  guardians: { name: string; phone: string }[];
  reachable: boolean; phoneCount: number; lastRemindedAt: string | null; recentlyReminded: boolean;
}

type Channel = 'WHATSAPP' | 'SMS';
interface PaidMessages {
  channels: Channel[]; allowance: number; used: number;
  recent: {
    id: string; channel: Channel; phone: string; status: string; error: string | null; createdAt: string;
    student: { firstName: string; lastName: string } | null;
  }[];
}
interface SendResult {
  sent: number; recentlyReminded: number; unreachable: number;
  messages: { accepted: number; failed: number; error: string | null };
}

const CHANNEL_NAME: Record<Channel, string> = { WHATSAPP: 'WhatsApp', SMS: 'SMS' };

const AGES = { all: [0, Infinity], recent: [0, 30], month: [31, 60], old: [61, Infinity] } as const;
type Age = keyof typeof AGES;

export default function FeeReminders() {
  const { canManageFees } = usePermissions();
  const allowed = canManageFees();
  const queryClient = useQueryClient();
  const { showSuccess, showError } = useToast();
  const [age, setAge] = useState<Age>('all');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [channels, setChannels] = useState<Channel[]>([]);

  const query = useQuery<Defaulter[]>({
    queryKey: ['fee-reminders'],
    queryFn: () => api.get('/fee-reminders').then((res) => res.data),
    enabled: allowed,
  });
  const { data: paid } = useQuery<PaidMessages>({
    queryKey: ['fee-reminder-messages'],
    queryFn: () => api.get('/fee-reminders/messages').then((res) => res.data),
    enabled: allowed,
  });
  const send = useMutation({
    mutationFn: (studentIds: string[]) =>
      api.post<SendResult>('/fee-reminders', { studentIds, channels }),
    onSuccess: ({ data }) => {
      if (data.sent > 0) showSuccess(`Reminders sent for ${data.sent} student${data.sent === 1 ? '' : 's'}`);
      if (data.messages.error) showError(`WhatsApp/SMS: ${data.messages.error}`);
      setPicked(new Set());
    },
    onError: (err: Error) => showError(err.message),
    onSettled: () => {
      setConfirming(false);
      void refreshQueries(queryClient, 'fee-reminders', 'fee-reminder-messages', 'billing');
    },
  });

  if (!allowed) return <p className="text-gray-600">You do not have access to fee reminders.</p>;

  const all = query.data ?? [];
  const inAge = (key: Age) => all.filter((d) => d.daysOverdue >= AGES[key][0] && d.daysOverdue <= AGES[key][1]);
  const list = inAge(age);
  const canSend = (d: Defaulter) => (d.reachable || (channels.length > 0 && d.phoneCount > 0)) && !d.recentlyReminded;
  const sendable = list.filter(canSend);
  // Only what is on screen: a tick hidden behind another tab must not be sent by surprise.
  const chosen = sendable.filter((d) => picked.has(d.id));
  const paidNeeded = channels.length * chosen.reduce((sum, d) => sum + d.phoneCount, 0);
  const paidLeft = paid ? Math.max(0, paid.allowance - paid.used) : 0;
  const allChosen = sendable.length > 0 && chosen.length === sendable.length;
  const toggle = (id: string) => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };

  return (
    <div>
      <PageHeader
        title="Fee reminders"
        subtitle={
          query.data
            ? `${all.length} student${all.length === 1 ? ' owes' : 's owe'} ${formatRupees(all.reduce((sum, d) => sum + d.outstanding, 0))} past the due date`
            : 'Fees past their due date, and who to remind'
        }
        action={
          <button type="button" disabled={!chosen.length} onClick={() => setConfirming(true)} className="btn btn-primary flex items-center gap-2">
            <Send className="w-4 h-4" /> Remind {chosen.length || ''}
          </button>
        }
      />
      <Tabs
        value={age}
        onChange={setAge}
        tabs={[
          { value: 'all', label: 'All', count: all.length },
          { value: 'recent', label: 'Up to 30 days', count: inAge('recent').length },
          { value: 'month', label: '31 to 60 days', count: inAge('month').length },
          { value: 'old', label: 'Over 60 days', count: inAge('old').length },
        ]}
      />
      {paid && paid.channels.length > 0 && (
        <fieldset className="card mb-4 text-sm">
          <legend className="sr-only">Also send by</legend>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <span className="font-medium">Also send by</span>
            {paid.channels.map((c) => (
              <label key={c} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={channels.includes(c)}
                  onChange={() => setChannels(channels.includes(c) ? channels.filter((x) => x !== c) : [...channels, c])}
                />
                {CHANNEL_NAME[c]}
              </label>
            ))}
            <span className={paidNeeded > paidLeft ? 'text-red-700' : 'text-gray-600'}>
              {paidNeeded > 0 && `Needs ${paidNeeded}. `}{paidLeft} left this month
            </span>
          </div>
        </fieldset>
      )}
      <div className="card">
        <ListState query={query} isEmpty={list.length === 0} empty={{ title: 'No overdue fees here' }}>
          <label className="flex items-center gap-3 pb-3 border-b border-gray-200 text-sm font-medium">
            <input
              type="checkbox"
              checked={allChosen}
              disabled={!sendable.length}
              onChange={() => setPicked(allChosen ? new Set() : new Set(sendable.map((d) => d.id)))}
            />
            Select everyone who can be reminded ({sendable.length})
          </label>
          <ul className="divide-y divide-gray-100">
            {list.map((d) => (
              <li key={d.id} className="py-3 flex items-start gap-3">
                <input
                  type="checkbox"
                  className="mt-1"
                  aria-label={`Remind the parents of ${d.firstName} ${d.lastName}`}
                  checked={canSend(d) && picked.has(d.id)}
                  disabled={!canSend(d)}
                  onChange={() => toggle(d.id)}
                />
                <div className="flex-1 flex flex-col sm:flex-row justify-between gap-1">
                  <div>
                    <p className="font-medium text-gray-900">
                      {d.firstName} {d.lastName} <span className="font-normal text-gray-500">{d.admissionNumber} · {className(d.class)}{!d.isActive && ' · left'}</span>
                    </p>
                    <p className="text-sm text-gray-600">{d.guardians.map((g) => `${g.name} ${g.phone}`).join(', ') || 'No parent on record'}</p>
                    {!d.reachable && !canSend(d) && !d.recentlyReminded && <p className="text-sm text-amber-700">No parent login, so phone them instead</p>}
                    {d.lastRemindedAt && <p className="text-xs text-gray-500">Last reminded {new Date(d.lastRemindedAt).toLocaleString()}</p>}
                  </div>
                  <div className="sm:text-right">
                    <p className="font-semibold">{formatRupees(d.outstanding)}</p>
                    <p className="text-sm text-red-600">{d.daysOverdue} day{d.daysOverdue === 1 ? '' : 's'} overdue</p>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </ListState>
      </div>
      {paid && paid.recent.length > 0 && (
        <details className="card mt-6">
          <summary className="font-semibold cursor-pointer">Recent WhatsApp and SMS messages</summary>
          <ul className="divide-y divide-gray-100 mt-3 text-sm">
            {paid.recent.map((m) => (
              <li key={m.id} className="py-2 flex flex-col sm:flex-row justify-between gap-1">
                <span>{m.student ? `${m.student.firstName} ${m.student.lastName}` : 'Former student'} · {CHANNEL_NAME[m.channel]} to {m.phone}</span>
                <span className={m.status === 'FAILED' ? 'text-red-700' : 'text-gray-600'}>
                  {m.status.charAt(0) + m.status.slice(1).toLowerCase()} · {new Date(m.createdAt).toLocaleString()}{m.error && ` · ${m.error}`}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      <ConfirmDialog
        isOpen={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => send.mutate(chosen.map((d) => d.id))}
        title={`Remind the parents of ${chosen.length} student${chosen.length === 1 ? '' : 's'}?`}
        message={`Each parent gets a message in the app with the amount overdue, and a notification if they allowed them.${paidNeeded > 0 ? ` ${paidNeeded} ${channels.map((c) => CHANNEL_NAME[c]).join(' and ')} messages will also be sent, out of the ${paidLeft} left this month.` : ''}`}
        confirmText="Send reminders"
        variant="info"
        isLoading={send.isPending}
      />
    </div>
  );
}
