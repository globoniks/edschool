import { FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import api from '../lib/api';
import { FormField, Input, Select, Textarea } from '../components/FormField';
import Modal from '../components/Modal';
import { FormActions, ListState, PageHeader, Tabs } from '../components/OpsPage';
import TemporaryPasswordDialog, { type IssuedLogin } from '../components/TemporaryPasswordDialog';
import { useToast } from '../components/ToastProvider';
import { useAuthStore } from '../store/authStore';
import { STATUS, priceText, type Plan, type PlanStatus } from '../utils/billing';
import { formatDay, todayISO } from '../utils/dates';
import { refreshQueries } from '../utils/refreshQueries';

interface SchoolRow {
  id: string; name: string; code: string; isActive: boolean;
  plan: Plan | null; studentsPaidFor: number | null; messageAllowance: number;
  status: PlanStatus; paidUntil: string | null; students: number; messagesUsed: number; takesFeesOnline: boolean;
}
type PlanRow = Plan & { _count: { subscriptions: number } };

export default function Platform() {
  const role = useAuthStore((s) => s.user?.role);
  const [tab, setTab] = useState<'schools' | 'plans'>('schools');
  const [adding, setAdding] = useState(false);
  const [editingSchool, setEditingSchool] = useState<SchoolRow | null>(null);
  const [editingPlan, setEditingPlan] = useState<PlanRow | 'new' | null>(null);
  const [issued, setIssued] = useState<IssuedLogin | null>(null);
  const allowed = role === 'SUPER_ADMIN';
  const schools = useQuery<SchoolRow[]>({
    queryKey: ['platform-schools'], enabled: allowed,
    queryFn: () => api.get('/platform/schools').then((res) => res.data),
  });
  const plans = useQuery<PlanRow[]>({
    queryKey: ['platform-plans'], enabled: allowed,
    queryFn: () => api.get('/platform/plans').then((res) => res.data),
  });
  if (!allowed) return <p className="text-gray-600">You do not have access to this page.</p>;

  return (
    <div>
      <PageHeader
        title="Schools and plans"
        subtitle="Every school on the platform, and what it pays for"
        action={
          <button
            type="button"
            className="btn btn-primary flex items-center gap-2"
            onClick={() => (tab === 'schools' ? setAdding(true) : setEditingPlan('new'))}
          >
            <Plus className="w-4 h-4" /> {tab === 'schools' ? 'Add school' : 'Add plan'}
          </button>
        }
      />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'schools', label: 'Schools', count: schools.data?.length },
          { value: 'plans', label: 'Plans', count: plans.data?.length },
        ]}
      />
      <div className="card">
        {tab === 'schools' ? (
          <ListState query={schools} isEmpty={schools.data?.length === 0} empty={{ title: 'No schools yet' }}>
            <ul className="divide-y divide-gray-100">
              {schools.data?.map((s) => (
                <li key={s.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <p className="font-medium text-gray-900">{s.name} <span className="font-normal text-gray-500">{s.code}{!s.isActive && ' · closed'}</span></p>
                    <p className="text-sm text-gray-600">
                      {s.students}{s.plan?.studentLimit ? ` of ${s.plan.studentLimit}` : ''} students{s.studentsPaidFor !== null && `, paid for ${s.studentsPaidFor}`} · {s.messagesUsed} of {s.messageAllowance} messages this month
                      {s.takesFeesOnline && ' · takes fees online'}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="sm:text-right text-sm">
                      <span className={`badge ${STATUS[s.status].tone}`}>{STATUS[s.status].label}</span>
                      {s.plan && <p className="text-gray-600">{s.plan.name}, until {formatDay(s.paidUntil)}</p>}
                    </div>
                    <button type="button" className="btn btn-secondary text-sm" onClick={() => setEditingSchool(s)}>Set plan</button>
                  </div>
                </li>
              ))}
            </ul>
          </ListState>
        ) : (
          <ListState query={plans} isEmpty={plans.data?.length === 0} empty={{ title: 'No plans yet', description: 'Add one to start charging schools' }}>
            <ul className="divide-y divide-gray-100">
              {plans.data?.map((p) => (
                <li key={p.id} className="py-3 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-medium text-gray-900">{p.name}{!p.isActive && <span className="font-normal text-gray-500"> · not on offer</span>}</p>
                    <p className="text-sm text-gray-600">
                      {priceText(p)} · {p.perStudent ? `at least ${p.minStudents} students` : p.studentLimit ? `up to ${p.studentLimit} students` : 'any number of students'} · {p.messagesIncluded} messages a month{p.perStudent && ' for each student'} · {p._count.subscriptions} school{p._count.subscriptions === 1 ? '' : 's'}
                    </p>
                  </div>
                  <button type="button" className="btn btn-secondary text-sm" onClick={() => setEditingPlan(p)}>Edit</button>
                </li>
              ))}
            </ul>
          </ListState>
        )}
      </div>
      {adding && <AddSchool plans={plans.data ?? []} onClose={() => setAdding(false)} onAdded={(login) => { setAdding(false); setIssued(login); }} />}
      {editingSchool && <SetPlan school={editingSchool} plans={plans.data ?? []} onClose={() => setEditingSchool(null)} />}
      {editingPlan && <PlanForm plan={editingPlan === 'new' ? null : editingPlan} onClose={() => setEditingPlan(null)} />}
      <TemporaryPasswordDialog login={issued} onClose={() => setIssued(null)} />
    </div>
  );
}

/** Values of a plain HTML form, by field name. */
const valuesOf = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
};

function useSave<T>(save: (values: T) => Promise<unknown>, onDone: () => void) {
  const queryClient = useQueryClient();
  const { showSuccess, showError } = useToast();
  return useMutation({
    mutationFn: save,
    onSuccess: () => { showSuccess('Saved'); onDone(); },
    onError: (err: Error) => showError(err.message),
    onSettled: () => void refreshQueries(queryClient, 'platform-schools', 'platform-plans'),
  });
}

const planOptions = (plans: Plan[], keep?: string) =>
  plans.filter((p) => p.isActive || p.id === keep).map((p) => <option key={p.id} value={p.id}>{p.name} ({priceText(p)})</option>);

function AddSchool({ plans, onClose, onAdded }: { plans: Plan[]; onClose: () => void; onAdded: (login: IssuedLogin) => void }) {
  const save = useSave(
    (v: Record<string, string>) =>
      api
        .post<{ login: IssuedLogin }>('/platform/schools', {
          name: v.name, code: v.code, planId: v.planId, trialDays: Number(v.trialDays),
          admin: { firstName: v.firstName, lastName: v.lastName, email: v.email, phone: v.phone },
        })
        .then(({ data }) => onAdded(data.login)),
    () => {}
  );
  return (
    <Modal title="Add school" onClose={onClose} wide>
      <form onSubmit={(e) => save.mutate(valuesOf(e))}>
        <div className="grid sm:grid-cols-2 gap-x-4">
          <FormField label="School name" required><Input name="name" required maxLength={200} /></FormField>
          <FormField label="School code" required hint="Short and unique, such as DPS-PUNE"><Input name="code" required maxLength={40} /></FormField>
          <FormField label="Admin's first name" required><Input name="firstName" required /></FormField>
          <FormField label="Admin's last name" required><Input name="lastName" required /></FormField>
          <FormField label="Admin's email" required hint="They sign in with this"><Input name="email" type="email" required /></FormField>
          <FormField label="Admin's phone"><Input name="phone" /></FormField>
          <FormField label="Start a trial of"><Select name="planId"><option value="">No plan yet</option>{planOptions(plans)}</Select></FormField>
          <FormField label="Trial days"><Input name="trialDays" type="number" min={1} max={365} defaultValue={30} required /></FormField>
        </div>
        <FormActions busy={save.isPending} label="Add school" onCancel={onClose} />
      </form>
    </Modal>
  );
}

function SetPlan({ school, plans, onClose }: { school: SchoolRow; plans: Plan[]; onClose: () => void }) {
  const save = useSave(
    (v: Record<string, string>) =>
      api.put(`/platform/schools/${school.id}/subscription`, { planId: v.planId, isTrial: v.kind === 'trial', paidUntil: v.paidUntil, students: v.students ? Number(v.students) : null }),
    onClose
  );
  return (
    <Modal title={`Plan for ${school.name}`} onClose={onClose}>
      <form onSubmit={(e) => save.mutate(valuesOf(e))}>
        <FormField label="Plan" required>
          <Select name="planId" required defaultValue={school.plan?.id ?? ''}><option value="">Choose a plan</option>{planOptions(plans, school.plan?.id)}</Select>
        </FormField>
        <FormField label="Kind">
          <Select name="kind" defaultValue={school.status === 'TRIAL' ? 'trial' : 'paid'}><option value="paid">Paid</option><option value="trial">Trial</option></Select>
        </FormField>
        <FormField label="Until" required hint="The last day covered">
          <Input name="paidUntil" type="date" required defaultValue={school.paidUntil?.slice(0, 10) ?? todayISO()} />
        </FormField>
        <FormField label="Students paid for" hint={`Only for plans priced per student. The school has ${school.students}.`}>
          <Input name="students" type="number" min={1} defaultValue={school.studentsPaidFor ?? ''} />
        </FormField>
        <FormActions busy={save.isPending} label="Save" onCancel={onClose} />
      </form>
    </Modal>
  );
}

function PlanForm({ plan, onClose }: { plan: PlanRow | null; onClose: () => void }) {
  const [perStudent, setPerStudent] = useState(plan?.perStudent ?? true);
  const save = useSave((v: Record<string, string>) => {
    const body = {
      name: v.name, description: v.description, pricePaise: Math.round(Number(v.price) * 100),
      studentLimit: v.studentLimit ? Number(v.studentLimit) : null, messagesIncluded: Number(v.messagesIncluded),
      ...(perStudent && { minStudents: Number(v.minStudents) }),
    };
    return plan
      ? api.patch(`/platform/plans/${plan.id}`, { ...body, isActive: v.isActive === 'yes' })
      : api.post('/platform/plans', { ...body, interval: v.interval, perStudent });
  }, onClose);
  return (
    <Modal title={plan ? `Edit ${plan.name}` : 'Add plan'} onClose={onClose}>
      <form onSubmit={(e) => save.mutate(valuesOf(e))}>
        <FormField label="Name" required><Input name="name" required maxLength={100} defaultValue={plan?.name} /></FormField>
        <FormField label="Description"><Textarea name="description" rows={2} defaultValue={plan?.description ?? ''} /></FormField>
        {!plan && (
          <FormField label="Charged" hint="Cannot be changed later">
            <Select value={perStudent ? 'each' : 'flat'} onChange={(e) => setPerStudent(e.target.value === 'each')}>
              <option value="each">For each active student</option><option value="flat">One price for the school</option>
            </Select>
          </FormField>
        )}
        <FormField label={perStudent ? 'Price for each student, in rupees' : 'Price in rupees'} required hint={`Before GST.${plan ? " A change applies from each school's next payment." : ''}`}>
          <Input name="price" type="number" min={0} step="0.01" required defaultValue={plan ? plan.pricePaise / 100 : ''} />
        </FormField>
        {plan ? (
          <FormField label="On offer to schools" hint="Plans on offer are listed on the public homepage">
            <Select name="isActive" defaultValue={plan.isActive ? 'yes' : 'no'}><option value="yes">Yes</option><option value="no">No, only schools already on it</option></Select>
          </FormField>
        ) : (
          <FormField label="Billed" hint="Cannot be changed later">
            <Select name="interval" defaultValue="YEARLY"><option value="YEARLY">Every year</option><option value="MONTHLY">Every month</option></Select>
          </FormField>
        )}
        {perStudent ? (
          <FormField label="Fewest students charged for" required>
            <Input name="minStudents" type="number" min={1} required defaultValue={plan?.minStudents ?? 100} />
          </FormField>
        ) : (
          <FormField label="Student limit" hint="Leave empty for no limit"><Input name="studentLimit" type="number" min={1} defaultValue={plan?.studentLimit ?? ''} /></FormField>
        )}
        <FormField label={`WhatsApp and SMS messages a month${perStudent ? ', for each student' : ''}`} required>
          <Input name="messagesIncluded" type="number" min={0} required defaultValue={plan?.messagesIncluded ?? 0} />
        </FormField>
        <FormActions busy={save.isPending} label="Save" onCancel={onClose} />
      </form>
    </Modal>
  );
}
