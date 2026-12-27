import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import { ListState, PageHeader } from '../components/OpsPage';
import { Input, Select } from '../components/FormField';
import { useToast } from '../components/ToastProvider';
import { usePermissions } from '../hooks/usePermissions';
import { refreshQueries } from '../utils/refreshQueries';
import { formatDay, todayISO } from '../utils/dates';

interface Person { id: string; firstName: string; lastName: string }
interface SchoolClass { id: string; name: string; section: string | null }

interface Period {
  timetableId: string;
  startTime: string;
  endTime: string;
  room: string | null;
  class: SchoolClass;
  subject: { id: string; name: string };
  absentTeacher: Person | null;
  cover: { id: string; teacher: Person; note: string | null } | null;
  coverUnavailable: boolean;
  candidates: (Person & { sameSubject: boolean; recentCovers: number })[];
}

interface DayPlan { date: string; holiday: string | null; absentTeachers: Person[]; periods: Period[] }

interface Duty {
  id: string;
  date: string;
  note: string | null;
  absentTeacher: Person;
  timetable: { startTime: string; endTime: string; room: string | null; class: SchoolClass; subject: { name: string } };
}

const full = (p: Person) => `${p.firstName} ${p.lastName}`;
const label = (c: SchoolClass) => [c.name, c.section].filter(Boolean).join(' - ');

export default function Substitutions() {
  const { role, canManageAcademic, canManageHR } = usePermissions();
  const plans = canManageAcademic() || canManageHR();
  if (!plans && role !== 'TEACHER') return <p className="text-gray-600">You do not have access to substitutions.</p>;
  return (
    <div>
      <PageHeader
        title="Substitutions"
        subtitle={plans ? 'Cover the classes of teachers who are away' : 'Classes you are covering for a colleague'}
      />
      {role === 'TEACHER' && <MyDuties />}
      {plans && <Planner />}
    </div>
  );
}

function MyDuties() {
  const query = useQuery<Duty[]>({
    queryKey: ['substitutions', 'mine'],
    queryFn: () => api.get('/substitutions/mine').then((res) => res.data),
  });
  const duties = query.data ?? [];
  return (
    <div className="card mb-6">
      <h2 className="text-lg font-semibold mb-4">My duties</h2>
      <ListState query={query} isEmpty={duties.length === 0} empty={{ title: 'No substitution duties', description: 'You will see them here when one is assigned.' }}>
        <ul className="divide-y divide-gray-100">
          {duties.map((d) => (
            <li key={d.id} className="py-3">
              <p className="font-medium">{formatDay(d.date, { weekday: 'short', day: 'numeric', month: 'short' })}, {d.timetable.startTime}–{d.timetable.endTime}</p>
              <p className="text-sm text-gray-600">
                {d.timetable.subject.name}, {label(d.timetable.class)}{d.timetable.room && `, room ${d.timetable.room}`} · for {full(d.absentTeacher)}
              </p>
            </li>
          ))}
        </ul>
      </ListState>
    </div>
  );
}

function Planner() {
  const queryClient = useQueryClient();
  const { showSuccess, showError } = useToast();
  const [date, setDate] = useState(todayISO());
  const query = useQuery<DayPlan>({
    queryKey: ['substitutions', 'day', date],
    queryFn: () => api.get('/substitutions', { params: { date } }).then((res) => res.data),
    enabled: Boolean(date),
  });
  const done = (message: string) => () => {
    void refreshQueries(queryClient, 'substitutions');
    showSuccess(message);
  };
  const onError = (err: Error) => {
    // Someone else may have taken the slot: show the current picture.
    void refreshQueries(queryClient, 'substitutions');
    showError(err.message);
  };
  const assign = useMutation({
    mutationFn: (body: { timetableId: string; substituteTeacherId: string }) => api.post('/substitutions', { ...body, date }),
    onSuccess: done('Substitute assigned'),
    onError,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/substitutions/${id}`),
    onSuccess: done('Substitute removed'),
    onError,
  });

  const plan = query.data;
  const past = date < todayISO();
  const busy = assign.isPending || remove.isPending;

  return (
    <div className="card">
      <div className="flex flex-col sm:flex-row sm:items-end gap-4 mb-4">
        <div>
          <label htmlFor="sub-date" className="form-label">Day</label>
          <Input id="sub-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        {plan && (
          <p className="text-sm text-gray-600 sm:pb-2">
            {plan.absentTeachers.length ? `Away: ${plan.absentTeachers.map(full).join(', ')}` : 'No teacher is away'}
          </p>
        )}
      </div>
      <ListState
        query={query}
        isEmpty={!plan?.periods.length}
        empty={plan?.holiday
          ? { title: `Holiday: ${plan.holiday}`, description: 'No classes to cover.' }
          : { title: 'Nothing to cover', description: 'Periods appear here when a teacher has approved leave or is marked absent.' }}
      >
        <ul className="divide-y divide-gray-100">
          {plan?.periods.map((p) => (
            <li key={p.timetableId} className="py-3 grid grid-cols-1 md:grid-cols-2 gap-3 md:items-center">
              <div>
                <p className="font-medium">{p.startTime}–{p.endTime} · {p.subject.name}, {label(p.class)}</p>
                <p className="text-sm text-gray-600">{p.absentTeacher && `${full(p.absentTeacher)} is away`}{p.room && ` · room ${p.room}`}</p>
                {p.coverUnavailable && <p className="text-sm text-red-600">The substitute is now away too. Choose someone else.</p>}
              </div>
              <div className="flex items-center gap-2">
                <Select
                  aria-label={`Substitute for ${p.subject.name}, ${label(p.class)} at ${p.startTime}`}
                  value={p.cover?.teacher.id ?? ''}
                  disabled={busy || past}
                  onChange={(e) => e.target.value && assign.mutate({ timetableId: p.timetableId, substituteTeacherId: e.target.value })}
                >
                  <option value="">{p.candidates.length ? 'Choose a free teacher' : 'No teacher is free'}</option>
                  {p.cover && !p.candidates.some((c) => c.id === p.cover!.teacher.id) && (
                    <option value={p.cover.teacher.id}>{full(p.cover.teacher)}</option>
                  )}
                  {p.candidates.map((c) => (
                    <option key={c.id} value={c.id}>
                      {full(c)}{c.sameSubject ? ' · teaches this subject' : ''} · {c.recentCovers} in last 30 days
                    </option>
                  ))}
                </Select>
                {p.cover && !past && (
                  <button type="button" disabled={busy} onClick={() => remove.mutate(p.cover!.id)} className="btn btn-secondary text-sm">Remove</button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </ListState>
    </div>
  );
}
