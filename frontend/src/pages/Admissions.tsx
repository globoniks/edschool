import { FormEvent, useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Phone, Plus } from 'lucide-react';
import api from '../lib/api';
import Modal from '../components/Modal';
import Pagination from '../components/Pagination';
import { FormActions, ListState, PageHeader, Tabs } from '../components/OpsPage';
import { FormField, Input, Select, Textarea } from '../components/FormField';
import { useToast } from '../components/ToastProvider';
import { usePermissions } from '../hooks/usePermissions';
import { refreshQueries } from '../utils/refreshQueries';
import { formatDay, todayISO } from '../utils/dates';

type Stage = 'NEW' | 'CONTACTED' | 'VISITED' | 'OFFERED' | 'ADMITTED' | 'LOST';

interface Enquiry {
  id: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string | null;
  gender: string | null;
  gradeSought: string;
  guardianName: string;
  phone: string;
  email: string | null;
  source: string | null;
  stage: Stage;
  followUpOn: string | null;
  lostReason: string | null;
  createdAt: string;
  notes: { id: string; content: string; authorName: string; createdAt: string }[];
}

interface EnquiryPage {
  enquiries: Enquiry[];
  counts: Record<Stage, number>;
  dueCount: number;
  pagination: { page: number; limit: number; total: number; pages: number };
}

interface SchoolClass { id: string; name: string; section: string | null; academicYear: string }

const STAGES: Record<Stage, { label: string; tone: string }> = {
  NEW: { label: 'New', tone: 'bg-blue-100 text-blue-800' },
  CONTACTED: { label: 'Contacted', tone: 'bg-indigo-100 text-indigo-800' },
  VISITED: { label: 'Visited', tone: 'bg-amber-100 text-amber-800' },
  OFFERED: { label: 'Offered', tone: 'bg-purple-100 text-purple-800' },
  ADMITTED: { label: 'Admitted', tone: 'bg-green-100 text-green-800' },
  LOST: { label: 'Lost', tone: 'bg-gray-200 text-gray-700' },
};
const SOURCES = ['Walk-in', 'Phone', 'Referral', 'Website', 'Social media', 'Advertisement', 'Other'];
const EMPTY = {
  firstName: '', lastName: '', dateOfBirth: '', gender: '', gradeSought: '',
  guardianName: '', phone: '', email: '', source: '', followUpOn: '',
};

const useRefresh = () => {
  const queryClient = useQueryClient();
  return () => void refreshQueries(queryClient, 'admissions');
};

export default function Admissions() {
  const { canManageStudents } = usePermissions();
  const allowed = canManageStudents();
  const [tab, setTab] = useState<Stage | 'ALL' | 'DUE'>('ALL');
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => { setSearch(text.trim()); setPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [text]);

  const query = useQuery<EnquiryPage>({
    queryKey: ['admissions', tab, search, page],
    queryFn: () =>
      api.get('/admissions', {
        params: {
          page,
          ...(search && { search }),
          ...(tab === 'DUE' ? { due: true } : tab !== 'ALL' && { stage: tab }),
        },
      }).then((res) => res.data),
    enabled: allowed,
    placeholderData: keepPreviousData,
  });

  if (!allowed) return <p className="text-gray-600">You do not have access to admissions.</p>;

  const { data } = query;
  const enquiries = data?.enquiries ?? [];
  const open = enquiries.find((e) => e.id === openId);
  const total = data ? Object.values(data.counts).reduce((a, b) => a + b, 0) : undefined;

  return (
    <div>
      <PageHeader
        title="Admissions"
        subtitle="Follow every enquiry from the first call to the first day"
        action={
          <button type="button" onClick={() => setAdding(true)} className="btn btn-primary flex items-center gap-2">
            <Plus className="w-5 h-5" /> New enquiry
          </button>
        }
      />
      <Tabs
        value={tab}
        onChange={(value) => { setTab(value); setPage(1); }}
        tabs={[
          { value: 'ALL', label: 'All', count: total },
          { value: 'DUE', label: 'Follow-up due', count: data?.dueCount },
          ...(Object.keys(STAGES) as Stage[]).map((s) => ({ value: s, label: STAGES[s].label, count: data?.counts[s] })),
        ]}
      />
      <Input
        className="mb-4"
        aria-label="Search enquiries"
        placeholder="Search by child, guardian or phone"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="card">
        <ListState
          query={query}
          isEmpty={enquiries.length === 0}
          empty={{ title: 'No enquiries here', description: 'Add one when a family calls, writes or walks in.' }}
        >
          <ul className="divide-y divide-gray-100">
            {enquiries.map((e) => {
              const late = e.followUpOn && !['ADMITTED', 'LOST'].includes(e.stage) && e.followUpOn.slice(0, 10) <= todayISO();
              return (
                <li key={e.id}>
                  <button type="button" onClick={() => setOpenId(e.id)} className="w-full text-left py-3 px-2 hover:bg-gray-50 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <span>
                      <span className="block font-medium text-gray-900">{e.firstName} {e.lastName} <span className="font-normal text-gray-500">for {e.gradeSought}</span></span>
                      <span className="block text-sm text-gray-600">{e.guardianName} · {e.phone}{e.source && ` · ${e.source}`}</span>
                    </span>
                    <span className="flex items-center gap-3 text-sm">
                      {e.followUpOn && <span className={late ? 'text-red-600 font-medium' : 'text-gray-500'}>Follow up {formatDay(e.followUpOn)}</span>}
                      <span className={`badge ${STAGES[e.stage].tone}`}>{STAGES[e.stage].label}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </ListState>
      </div>
      {data && <Pagination currentPage={page} totalPages={data.pagination.pages} totalItems={data.pagination.total} itemsPerPage={data.pagination.limit} onPageChange={setPage} />}
      {adding && <NewEnquiry onClose={() => setAdding(false)} />}
      {open && <EnquiryDetail key={open.id} enquiry={open} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function NewEnquiry({ onClose }: { onClose: () => void }) {
  const refresh = useRefresh();
  const { showSuccess, showError } = useToast();
  const [form, setForm] = useState(EMPTY);
  const set = (key: keyof typeof EMPTY) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  const create = useMutation({
    mutationFn: () => api.post('/admissions', form),
    onSuccess: () => { refresh(); showSuccess('Enquiry added'); onClose(); },
    onError: (err: Error) => showError(err.message),
  });

  return (
    <Modal title="New enquiry" onClose={onClose} wide>
      <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
          <FormField label="Child's first name" required><Input required value={form.firstName} onChange={set('firstName')} /></FormField>
          <FormField label="Child's last name" required><Input required value={form.lastName} onChange={set('lastName')} /></FormField>
          <FormField label="Class sought" required><Input required placeholder="e.g. Class 3" value={form.gradeSought} onChange={set('gradeSought')} /></FormField>
          <FormField label="Date of birth"><Input type="date" max={todayISO()} value={form.dateOfBirth} onChange={set('dateOfBirth')} /></FormField>
          <FormField label="Guardian's name" required><Input required value={form.guardianName} onChange={set('guardianName')} /></FormField>
          <FormField label="Phone" required><Input required type="tel" value={form.phone} onChange={set('phone')} /></FormField>
          <FormField label="Email"><Input type="email" value={form.email} onChange={set('email')} /></FormField>
          <FormField label="How they heard of us">
            <Select value={form.source} onChange={set('source')}>
              <option value="">Not asked</option>
              {SOURCES.map((s) => <option key={s}>{s}</option>)}
            </Select>
          </FormField>
          <FormField label="Follow up on"><Input type="date" value={form.followUpOn} onChange={set('followUpOn')} /></FormField>
        </div>
        <FormActions busy={create.isPending} label="Add enquiry" onCancel={onClose} />
      </form>
    </Modal>
  );
}

function EnquiryDetail({ enquiry, onClose }: { enquiry: Enquiry; onClose: () => void }) {
  const refresh = useRefresh();
  const { showSuccess, showError } = useToast();
  const [note, setNote] = useState('');
  const [stage, setStage] = useState<Stage>(enquiry.stage);
  const [followUpOn, setFollowUpOn] = useState(enquiry.followUpOn?.slice(0, 10) ?? '');
  const [lostReason, setLostReason] = useState(enquiry.lostReason ?? '');
  const [admitting, setAdmitting] = useState(false);
  const onError = (err: Error) => showError(err.message);

  const save = useMutation({
    mutationFn: () => api.patch(`/admissions/${enquiry.id}`, { stage, followUpOn, ...(stage === 'LOST' && { lostReason }) }),
    onSuccess: () => { refresh(); showSuccess('Enquiry updated'); onClose(); },
    onError,
  });
  const addNote = useMutation({
    mutationFn: () => api.post(`/admissions/${enquiry.id}/notes`, { content: note }),
    onSuccess: () => { setNote(''); refresh(); },
    onError,
  });

  if (admitting) return <Admit enquiry={enquiry} onClose={onClose} />;
  const closed = enquiry.stage === 'ADMITTED';

  return (
    <Modal title={`${enquiry.firstName} ${enquiry.lastName}`} onClose={onClose} wide>
      <p className="text-sm text-gray-600 mb-4">
        {enquiry.gradeSought} · born {formatDay(enquiry.dateOfBirth)} · {enquiry.guardianName}{' '}
        <a href={`tel:${enquiry.phone}`} className="inline-flex items-center gap-1"><Phone className="w-3 h-3" />{enquiry.phone}</a>
        {enquiry.email && <> · <a href={`mailto:${enquiry.email}`}>{enquiry.email}</a></>}
      </p>

      {closed ? (
        <p className="mb-4 text-sm text-green-700">Admitted. Further changes belong on the student record.</p>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="mb-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
            <FormField label="Stage">
              <Select value={stage} onChange={(e) => setStage(e.target.value as Stage)}>
                {(Object.keys(STAGES) as Stage[]).filter((s) => s !== 'ADMITTED').map((s) => <option key={s} value={s}>{STAGES[s].label}</option>)}
              </Select>
            </FormField>
            <FormField label="Follow up on"><Input type="date" value={followUpOn} onChange={(e) => setFollowUpOn(e.target.value)} /></FormField>
          </div>
          {stage === 'LOST' && (
            <FormField label="Why was it lost?" required><Input required value={lostReason} onChange={(e) => setLostReason(e.target.value)} /></FormField>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="submit" disabled={save.isPending} className="btn btn-secondary">Save changes</button>
            <button type="button" onClick={() => setAdmitting(true)} className="btn btn-primary">Admit this child</button>
          </div>
        </form>
      )}

      <h3 className="font-semibold mb-2">Notes</h3>
      <form className="mb-4" onSubmit={(e: FormEvent) => { e.preventDefault(); if (note.trim()) addNote.mutate(); }}>
        <Textarea rows={2} maxLength={2000} aria-label="Add a note" placeholder="What was said, what was promised" value={note} onChange={(e) => setNote(e.target.value)} />
        <button type="submit" disabled={!note.trim() || addNote.isPending} className="btn btn-secondary mt-2">Add note</button>
      </form>
      <ul className="space-y-3">
        {enquiry.notes.map((n) => (
          <li key={n.id} className="text-sm border-l-2 border-gray-200 pl-3">
            <p className="text-gray-800 whitespace-pre-wrap">{n.content}</p>
            <p className="text-xs text-gray-500">{n.authorName} · {new Date(n.createdAt).toLocaleString()}</p>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

function Admit({ enquiry, onClose }: { enquiry: Enquiry; onClose: () => void }) {
  const refresh = useRefresh();
  const queryClient = useQueryClient();
  const { showSuccess, showError } = useToast();
  const [form, setForm] = useState({
    admissionNumber: '', classId: '', dateOfBirth: enquiry.dateOfBirth?.slice(0, 10) ?? '', gender: enquiry.gender ?? '',
  });
  const { data: classes = [] } = useQuery<SchoolClass[]>({
    queryKey: ['classes'],
    queryFn: () => api.get('/academic/classes').then((res) => res.data),
  });
  const admit = useMutation({
    mutationFn: () => api.post(`/admissions/${enquiry.id}/admit`, form),
    onSuccess: () => {
      refresh();
      void refreshQueries(queryClient, 'students');
      showSuccess(`${enquiry.firstName} is now a student. Link a parent account from Students.`);
      onClose();
    },
    onError: (err: Error) => showError(err.message),
  });

  return (
    <Modal title={`Admit ${enquiry.firstName} ${enquiry.lastName}`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); admit.mutate(); }}>
        <FormField label="Admission number" required><Input required value={form.admissionNumber} onChange={(e) => setForm({ ...form, admissionNumber: e.target.value })} /></FormField>
        <FormField label="Class" required>
          <Select required value={form.classId} onChange={(e) => setForm({ ...form, classId: e.target.value })}>
            <option value="">Choose a class</option>
            {classes.map((c) => <option key={c.id} value={c.id}>{[c.name, c.section].filter(Boolean).join(' - ')} ({c.academicYear})</option>)}
          </Select>
        </FormField>
        <FormField label="Date of birth" required><Input required type="date" max={todayISO()} value={form.dateOfBirth} onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })} /></FormField>
        <FormField label="Gender" required>
          <Select required value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })}>
            <option value="">Choose</option><option>Male</option><option>Female</option><option>Other</option>
          </Select>
        </FormField>
        <FormActions busy={admit.isPending} label="Admit" onCancel={onClose} />
      </form>
    </Modal>
  );
}
