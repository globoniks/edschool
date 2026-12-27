import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Printer } from 'lucide-react';
import api from '../lib/api';
import Modal from '../components/Modal';
import StudentPicker, { type PickedStudent } from '../components/StudentPicker';
import { FormActions, ListState, PageHeader, Tabs } from '../components/OpsPage';
import { FormField, Input, Select } from '../components/FormField';
import { useToast } from '../components/ToastProvider';
import { usePermissions } from '../hooks/usePermissions';
import { refreshQueries } from '../utils/refreshQueries';
import { todayISO } from '../utils/dates';
import { CERTIFICATE_NAMES, printCertificate, type Certificate, type CertificateType } from '../utils/printCertificate';

export default function Certificates() {
  const { canManageStudents } = usePermissions();
  const allowed = canManageStudents();
  const { showError } = useToast();
  const [type, setType] = useState<CertificateType | 'ALL'>('ALL');
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [issuing, setIssuing] = useState(false);
  const [cancelling, setCancelling] = useState<Certificate | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);

  const query = useQuery<Certificate[]>({
    queryKey: ['certificates', type, search],
    queryFn: () =>
      api.get('/certificates', { params: { ...(type !== 'ALL' && { type }), ...(search && { search }) } }).then((res) => res.data),
    enabled: allowed,
  });
  const print = async (certificate: Certificate) => {
    const opened = await printCertificate(certificate).catch(() => false);
    if (!opened) showError('Could not open the print window. Allow pop-ups for this site and try again.');
  };

  if (!allowed) return <p className="text-gray-600">You do not have access to certificates.</p>;
  const list = query.data ?? [];

  return (
    <div>
      <PageHeader
        title="Certificates"
        subtitle="Issue, number and reprint transfer, bonafide and character certificates"
        action={
          <button type="button" onClick={() => setIssuing(true)} className="btn btn-primary flex items-center gap-2">
            <Plus className="w-5 h-5" /> Issue certificate
          </button>
        }
      />
      <Tabs
        value={type}
        onChange={setType}
        tabs={[
          { value: 'ALL', label: 'All' },
          { value: 'TRANSFER', label: 'Transfer' },
          { value: 'BONAFIDE', label: 'Bonafide' },
          { value: 'CHARACTER', label: 'Character' },
        ]}
      />
      <Input className="mb-4" aria-label="Search certificates" placeholder="Search by student, admission number or serial" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="card">
        <ListState query={query} isEmpty={list.length === 0} empty={{ title: 'No certificates found' }}>
          <ul className="divide-y divide-gray-100">
            {list.map((c) => (
              <li key={c.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="font-medium text-gray-900">
                    {c.details.studentName} <span className="font-normal text-gray-500">{c.student.admissionNumber}</span>
                  </p>
                  <p className="text-sm text-gray-600">{CERTIFICATE_NAMES[c.type]} · {c.serial} · {new Date(c.issuedAt).toLocaleDateString()}</p>
                  {c.cancelledAt && <p className="text-sm text-red-600">Cancelled: {c.cancelReason}</p>}
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={() => void print(c)} className="btn btn-secondary text-sm flex items-center gap-1"><Printer className="w-4 h-4" /> Print</button>
                  {!c.cancelledAt && <button type="button" onClick={() => setCancelling(c)} className="btn btn-secondary text-sm text-red-600">Cancel</button>}
                </div>
              </li>
            ))}
          </ul>
        </ListState>
      </div>
      {issuing && <Issue onClose={() => setIssuing(false)} />}
      {cancelling && <CancelCertificate certificate={cancelling} onClose={() => setCancelling(null)} />}
    </div>
  );
}

function Issue({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const { showSuccess, showError } = useToast();
  const [student, setStudent] = useState<PickedStudent | null>(null);
  const [type, setType] = useState<CertificateType>('BONAFIDE');
  const [form, setForm] = useState({ purpose: '', conduct: 'Good', reason: '', leavingDate: todayISO(), remarks: '' });
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });

  const issue = useMutation({
    mutationFn: () =>
      api.post<Certificate>('/certificates', {
        studentId: student!.id,
        type,
        remarks: form.remarks,
        ...(type === 'BONAFIDE' ? { purpose: form.purpose } : { conduct: form.conduct }),
        ...(type === 'TRANSFER' && { reason: form.reason, leavingDate: form.leavingDate }),
      }),
    onSuccess: ({ data }) => {
      void refreshQueries(queryClient, 'certificates');
      void refreshQueries(queryClient, 'students');
      void refreshQueries(queryClient, 'student-picker');
      showSuccess(`Issued ${data.serial}. It is ready to print.`);
      if (data.details.duesCleared === false) showError('This student has unpaid fees. The certificate says dues are not cleared.');
      onClose();
    },
    onError: (err: Error) => showError(err.message),
  });

  return (
    <Modal title="Issue certificate" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); issue.mutate(); }}>
        <FormField label="Student" required><StudentPicker value={student} onChange={setStudent} /></FormField>
        <FormField label="Certificate" required>
          <Select value={type} onChange={(e) => setType(e.target.value as CertificateType)}>
            {(Object.keys(CERTIFICATE_NAMES) as CertificateType[]).map((t) => <option key={t} value={t}>{CERTIFICATE_NAMES[t]}</option>)}
          </Select>
        </FormField>
        {type === 'BONAFIDE' && <FormField label="Needed for"><Input placeholder="e.g. Passport application" value={form.purpose} onChange={set('purpose')} /></FormField>}
        {type === 'TRANSFER' && (
          <>
            <p className="mb-4 p-3 rounded-lg bg-amber-50 text-amber-800 text-sm">
              This marks the student as having left. Cancelling the certificate makes them active again.
            </p>
            <FormField label="Reason for leaving" required><Input required value={form.reason} onChange={set('reason')} /></FormField>
            <FormField label="Date of leaving" required><Input required type="date" value={form.leavingDate} onChange={set('leavingDate')} /></FormField>
          </>
        )}
        {type !== 'BONAFIDE' && <FormField label="Conduct"><Input value={form.conduct} onChange={set('conduct')} /></FormField>}
        <FormField label="Remarks"><Input value={form.remarks} onChange={set('remarks')} /></FormField>
        <FormActions busy={issue.isPending} disabled={!student} label="Issue" onCancel={onClose} />
      </form>
    </Modal>
  );
}

function CancelCertificate({ certificate, onClose }: { certificate: Certificate; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { showSuccess, showError } = useToast();
  const [reason, setReason] = useState('');
  const cancel = useMutation({
    mutationFn: () => api.post(`/certificates/${certificate.id}/cancel`, { reason }),
    onSuccess: () => {
      void refreshQueries(queryClient, 'certificates');
      void refreshQueries(queryClient, 'students');
      showSuccess(`${certificate.serial} cancelled`);
      onClose();
    },
    onError: (err: Error) => showError(err.message),
  });
  return (
    <Modal title={`Cancel ${certificate.serial}?`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); cancel.mutate(); }}>
        <p className="text-sm text-gray-600 mb-4">
          It stays on record, marked cancelled, and its number is not used again.
          {certificate.type === 'TRANSFER' && ' The student becomes active again.'}
        </p>
        <FormField label="Reason" required><Input required value={reason} onChange={(e) => setReason(e.target.value)} /></FormField>
        <div className="flex gap-2 justify-end">
          <button type="button" onClick={onClose} className="btn btn-secondary">Keep it</button>
          <button type="submit" disabled={cancel.isPending} className="btn btn-danger">Cancel certificate</button>
        </div>
      </form>
    </Modal>
  );
}
