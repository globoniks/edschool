import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import api from '../lib/api';
import Modal from '../components/Modal';
import StudentPicker, { type PickedStudent } from '../components/StudentPicker';
import { FormActions, ListState, PageHeader, Tabs } from '../components/OpsPage';
import { FormField, Input, Select } from '../components/FormField';
import { useToast } from '../components/ToastProvider';
import { usePermissions } from '../hooks/usePermissions';
import { refreshQueries } from '../utils/refreshQueries';
import { className } from '../utils/className';
import { todayISO } from '../utils/dates';

interface Visitor {
  id: string; name: string; phone: string; purpose: string; personToMeet: string | null;
  badgeNumber: string | null; checkedInAt: string; checkedOutAt: string | null;
}
interface GatePass {
  id: string; reason: string; collectedBy: string; relationship: string; collectorPhone: string | null;
  knownGuardian: boolean; leftAt: string;
  student: { firstName: string; lastName: string; admissionNumber: string; class: { name: string; section: string | null } | null };
}

const at = (value: string) => new Date(value).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function FrontDesk() {
  const { canManageHR } = usePermissions();
  const allowed = canManageHR();
  const queryClient = useQueryClient();
  const { showSuccess, showError } = useToast();
  const [tab, setTab] = useState<'visitors' | 'passes'>('visitors');
  const [date, setDate] = useState(todayISO());
  const [adding, setAdding] = useState(false);

  const visitors = useQuery<Visitor[]>({
    queryKey: ['front-desk', 'visitors', date],
    queryFn: () => api.get('/front-desk/visitors', { params: { date } }).then((res) => res.data),
    enabled: allowed && tab === 'visitors',
  });
  const passes = useQuery<GatePass[]>({
    queryKey: ['front-desk', 'passes', date],
    queryFn: () => api.get('/front-desk/gate-passes', { params: { date } }).then((res) => res.data),
    enabled: allowed && tab === 'passes',
  });
  const checkOut = useMutation({
    mutationFn: (id: string) => api.post(`/front-desk/visitors/${id}/checkout`),
    onSuccess: () => { void refreshQueries(queryClient, 'front-desk'); showSuccess('Checked out'); },
    onError: (err: Error) => showError(err.message),
  });

  if (!allowed) return <p className="text-gray-600">You do not have access to the front desk.</p>;

  return (
    <div>
      <PageHeader
        title="Front desk"
        subtitle="Who is in the building, and which students left early with whom"
        action={
          <button type="button" onClick={() => setAdding(true)} className="btn btn-primary flex items-center gap-2">
            <Plus className="w-5 h-5" /> {tab === 'visitors' ? 'Check in visitor' : 'Issue gate pass'}
          </button>
        }
      />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'visitors', label: 'Visitors' }, { value: 'passes', label: 'Gate passes' }]} />
      <div className="mb-4 max-w-xs">
        <label htmlFor="desk-date" className="form-label">Day</label>
        <Input id="desk-date" type="date" max={todayISO()} value={date} onChange={(e) => setDate(e.target.value || todayISO())} />
      </div>
      <div className="card">
        {tab === 'visitors' ? (
          <ListState query={visitors} isEmpty={!visitors.data?.length} empty={{ title: 'No visitors on this day' }}>
            <ul className="divide-y divide-gray-100">
              {visitors.data?.map((v) => (
                <li key={v.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="font-medium text-gray-900">{v.name} <span className="font-normal text-gray-500">{v.phone}</span></p>
                    <p className="text-sm text-gray-600">{[v.purpose, v.personToMeet && `to meet ${v.personToMeet}`, v.badgeNumber && `badge ${v.badgeNumber}`].filter(Boolean).join(' · ')}</p>
                  </div>
                  <div className="flex items-center gap-3 text-sm text-gray-500">
                    <span>In {at(v.checkedInAt)}{v.checkedOutAt && ` · out ${at(v.checkedOutAt)}`}</span>
                    {!v.checkedOutAt && (
                      <button type="button" disabled={checkOut.isPending} onClick={() => checkOut.mutate(v.id)} className="btn btn-secondary text-sm">Check out</button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </ListState>
        ) : (
          <ListState query={passes} isEmpty={!passes.data?.length} empty={{ title: 'No early departures on this day' }}>
            <ul className="divide-y divide-gray-100">
              {passes.data?.map((p) => (
                <li key={p.id} className="py-3">
                  <p className="font-medium text-gray-900">{p.student.firstName} {p.student.lastName} <span className="font-normal text-gray-500">{className(p.student.class)} · {at(p.leftAt)}</span></p>
                  <p className="text-sm text-gray-600">{p.reason} · with {p.collectedBy} ({p.relationship}){p.collectorPhone && `, ${p.collectorPhone}`}</p>
                  {!p.knownGuardian && <p className="text-sm text-amber-700">Not a guardian on record</p>}
                </li>
              ))}
            </ul>
          </ListState>
        )}
      </div>
      {adding && (tab === 'visitors' ? <CheckIn onClose={() => setAdding(false)} /> : <IssuePass onClose={() => setAdding(false)} />)}
    </div>
  );
}

function useSave(message: string, onClose: () => void) {
  const queryClient = useQueryClient();
  const { showSuccess, showError } = useToast();
  return {
    onSuccess: () => { void refreshQueries(queryClient, 'front-desk'); showSuccess(message); onClose(); },
    onError: (err: Error) => showError(err.message),
  };
}

function CheckIn({ onClose }: { onClose: () => void }) {
  const [form, setForm] = useState({ name: '', phone: '', purpose: '', personToMeet: '', badgeNumber: '' });
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  const save = useMutation({ mutationFn: () => api.post('/front-desk/visitors', form), ...useSave('Visitor checked in', onClose) });
  return (
    <Modal title="Check in visitor" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <FormField label="Name" required><Input required value={form.name} onChange={set('name')} /></FormField>
        <FormField label="Phone" required><Input required type="tel" value={form.phone} onChange={set('phone')} /></FormField>
        <FormField label="Purpose" required><Input required value={form.purpose} onChange={set('purpose')} /></FormField>
        <FormField label="Person to meet"><Input value={form.personToMeet} onChange={set('personToMeet')} /></FormField>
        <FormField label="Badge number"><Input value={form.badgeNumber} onChange={set('badgeNumber')} /></FormField>
        <FormActions busy={save.isPending} label="Check in" onCancel={onClose} />
      </form>
    </Modal>
  );
}

const SOMEONE_ELSE = 'other';

function IssuePass({ onClose }: { onClose: () => void }) {
  const [student, setStudent] = useState<PickedStudent | null>(null);
  const [collector, setCollector] = useState('');
  const [form, setForm] = useState({ reason: '', collectedBy: '', relationship: '', collectorPhone: '' });
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  const other = collector === SOMEONE_ELSE;
  const save = useMutation({
    mutationFn: () =>
      api.post('/front-desk/gate-passes', {
        studentId: student!.id,
        reason: form.reason,
        ...(other
          ? { collectedBy: form.collectedBy, relationship: form.relationship, collectorPhone: form.collectorPhone }
          : { parentId: collector }),
      }),
    ...useSave('Gate pass issued', onClose),
  });
  return (
    <Modal title="Issue gate pass" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <FormField label="Student" required>
          <StudentPicker value={student} onChange={(s) => { setStudent(s); setCollector(''); }} />
        </FormField>
        {student && (
          <FormField label="Collected by" required>
            <Select required aria-label="Collected by" value={collector} onChange={(e) => setCollector(e.target.value)}>
              <option value="">Choose who is collecting</option>
              {student.parents?.map((p) => (
                <option key={p.parentId} value={p.parentId}>{p.parent.firstName} {p.parent.lastName} ({p.relationship}, {p.parent.phone})</option>
              ))}
              <option value={SOMEONE_ELSE}>Someone else</option>
            </Select>
          </FormField>
        )}
        {other && (
          <>
            <p className="mb-4 p-3 rounded-lg bg-amber-50 text-amber-800 text-sm">
              This person is not a guardian on record. Confirm with a parent by phone before letting the student go.
            </p>
            <FormField label="Name" required><Input required value={form.collectedBy} onChange={set('collectedBy')} /></FormField>
            <FormField label="Relationship" required><Input required value={form.relationship} onChange={set('relationship')} /></FormField>
            <FormField label="Phone" required><Input required type="tel" value={form.collectorPhone} onChange={set('collectorPhone')} /></FormField>
          </>
        )}
        <FormField label="Reason" required><Input required value={form.reason} onChange={set('reason')} /></FormField>
        <FormActions busy={save.isPending} disabled={!student || !collector} label="Issue pass" onCancel={onClose} />
      </form>
    </Modal>
  );
}
