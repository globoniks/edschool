import { useQuery } from '@tanstack/react-query';
import { Link, Navigate } from 'react-router-dom';
import { AlertTriangle, BarChart3, Bell, Bus, Calendar, CheckCircle2, DollarSign, FileText, GraduationCap, Navigation, Users } from 'lucide-react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { clsx } from 'clsx';
import api from '../lib/api';
import { useAuthStore } from '../store/authStore';
import { usePermissions } from '../hooks/usePermissions';
import { SkeletonCard } from '../components/Skeleton';
import EmptyState from '../components/EmptyState';
import RoleBasedLayout from '../components/RoleBasedLayout';
import { formatDay, formatRupees } from '../utils/dates';

/** Sections the viewer has no permission for come back as null and are left out. */
interface Overview {
  students: number | null;
  teachers: number | null;
  attendance: { date: string; marked: number; percentage: number | null }[] | null;
  fees: { month: string; collected: number; pending: number }[] | null;
  grades: { name: string; count: number }[] | null;
  upcomingExams: number | null;
}

const HOME: Record<string, string> = {
  PARENT: '/app/parent-portal',
  TEACHER: '/app/teacher-dashboard',
  DRIVER: '/app/driver-dashboard',
};

const tooltipStyle = { backgroundColor: '#fff', border: '1px solid #e5e7eb', borderRadius: '8px' };

function ChartCard({ title, note, empty, children }: { title: string; note: string; empty: string | false; children: React.ReactElement }) {
  return (
    <div className="card">
      <div className="flex items-center justify-between gap-3 mb-4">
        <h3 className="text-lg font-semibold">{title}</h3>
        <span className="text-sm text-gray-500">{note}</span>
      </div>
      {empty ? (
        <div className="h-[260px] flex items-center justify-center text-sm text-gray-500 bg-gray-50 rounded-lg px-6 text-center">{empty}</div>
      ) : (
        <ResponsiveContainer width="100%" height={260}>{children}</ResponsiveContainer>
      )}
    </div>
  );
}

export default function Dashboard() {
  const { user } = useAuthStore();
  const can = usePermissions();
  const redirectTo = HOME[user?.role ?? ''];
  const enabled = !!user && !redirectTo;

  const { data: overview, isLoading, error } = useQuery<Overview>({
    queryKey: ['dashboard-overview'],
    queryFn: () => api.get('/dashboard/overview').then((res) => res.data),
    enabled,
    staleTime: 60_000,
  });

  const canSeeFees = can.canManageFees() || can.permissions.includes('viewReports');
  const { data: feeStats } = useQuery<{ collected: number; pending: number; collectionRate: number }>({
    queryKey: ['fee-stats'],
    queryFn: () => api.get('/fees/stats').then((res) => res.data),
    enabled: enabled && canSeeFees,
    staleTime: 60_000,
  });

  const { data: announcements } = useQuery({
    queryKey: ['recent-announcements'],
    queryFn: () => api.get('/announcements?limit=5').then((res) => res.data),
    enabled,
  });

  // Below every hook: an early return above one would change the hook order when the role changes.
  if (redirectTo) return <Navigate to={redirectTo} replace />;

  const lastMarked = overview?.attendance?.filter((d) => d.percentage !== null).pop();

  const cards = [
    overview?.students != null && { title: 'Active students', value: overview.students.toLocaleString(), Icon: Users, color: 'bg-blue-500' },
    overview?.teachers != null && { title: 'Active teachers', value: overview.teachers.toLocaleString(), Icon: GraduationCap, color: 'bg-green-600' },
    overview?.attendance && {
      title: 'Attendance',
      value: lastMarked ? `${lastMarked.percentage}%` : '—',
      note: lastMarked ? `${formatDay(lastMarked.date)}, ${lastMarked.marked} marked` : 'Not marked in the last 7 days',
      Icon: Calendar,
      color: 'bg-yellow-600',
    },
    feeStats && {
      title: 'Fees collected',
      value: formatRupees(feeStats.collected),
      note: `${feeStats.collectionRate.toFixed(1)}% of what was billed`,
      Icon: DollarSign,
      color: 'bg-purple-500',
    },
  ].filter((c): c is { title: string; value: string; note?: string; Icon: typeof Users; color: string } => !!c);

  const alerts = [
    !!feeStats && feeStats.pending > 0 && {
      tone: 'border-yellow-500 bg-yellow-50',
      title: 'Fees outstanding',
      message: `${formatRupees(feeStats.pending)} is still to be collected.`,
      to: '/app/fees',
    },
    lastMarked?.percentage != null && lastMarked.percentage < 75 && {
      tone: 'border-red-500 bg-red-50',
      title: 'Low attendance',
      message: `${lastMarked.percentage}% on ${formatDay(lastMarked.date)}, below 75%.`,
      to: '/app/attendance',
    },
    !!overview?.upcomingExams && {
      tone: 'border-blue-500 bg-blue-50',
      title: 'Upcoming exams',
      message: `${overview.upcomingExams} exam${overview.upcomingExams > 1 ? 's start' : ' starts'} in the next 7 days.`,
      to: '/app/exams',
    },
  ].filter((a): a is { tone: string; title: string; message: string; to: string } => !!a);

  const actions = [
    can.canManageStudents() && { to: '/app/students', title: 'Students', text: 'Add or find a student', Icon: Users },
    can.canMarkAttendance() && { to: '/app/attendance', title: 'Mark attendance', text: 'Record daily attendance', Icon: Calendar },
    can.canCreateExams() && { to: '/app/exams', title: 'Exams', text: 'Schedule exams, enter marks', Icon: FileText },
    can.canManageTransport() && { to: '/app/transport', title: 'Transport', text: 'Buses, routes and riders', Icon: Bus },
    can.canViewBusTracking() && { to: '/app/transport/live', title: 'Live buses', text: 'See where the buses are', Icon: Navigation },
    can.canManageFees() && { to: '/app/fees', title: 'Fees', text: 'Add charges, record payments', Icon: DollarSign },
  ].filter((a): a is { to: string; title: string; text: string; Icon: typeof Users } => !!a);

  const hasCharts = overview && (overview.attendance || overview.fees || overview.grades);

  return (
    <RoleBasedLayout>
      <div className="mb-6 sm:mb-8">
        <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">Welcome back{user?.profile?.firstName ? `, ${user.profile.firstName}` : ''}!</h1>
        <p className="text-sm sm:text-base text-gray-600 mt-2">Here is how your school is doing.</p>
      </div>

      {error && (
        <div role="alert" className="card mb-8 text-sm text-red-700">Could not load the figures: {error.message}</div>
      )}

      {(isLoading || cards.length > 0) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
          {isLoading
            ? Array.from({ length: 4 }, (_, i) => <SkeletonCard key={i} />)
            : cards.map(({ title, value, note, Icon, color }) => (
                <div key={title} className="card">
                  <div className={`${color} p-3 rounded-lg inline-flex mb-4`}><Icon className="w-6 h-6 text-white" /></div>
                  <p className="text-sm text-gray-600 mb-1">{title}</p>
                  <p className="text-2xl xl:text-3xl font-bold text-gray-900 break-words">{value}</p>
                  {note && <p className="text-xs text-gray-500 mt-2">{note}</p>}
                </div>
              ))}
        </div>
      )}

      {hasCharts && (
        <section className="mb-8">
          <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2 mb-4">
            <BarChart3 className="w-5 h-5 text-primary-600" />
            Trends
          </h2>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            {overview.attendance && (
              <ChartCard title="Attendance" note="Last 7 days" empty={!lastMarked && 'No attendance has been marked in the last 7 days.'}>
                <AreaChart data={overview.attendance.map((d) => ({ ...d, day: formatDay(d.date, { day: 'numeric', month: 'short' }) }))}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                  <XAxis dataKey="day" stroke="#6b7280" fontSize={12} />
                  <YAxis domain={[0, 100]} unit="%" stroke="#6b7280" fontSize={12} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v: any) => `${v}%`} />
                  <Area type="linear" dataKey="percentage" name="Attendance" stroke="#2563eb" strokeWidth={2} fill="#dbeafe" dot connectNulls />
                </AreaChart>
              </ChartCard>
            )}
            {overview.fees && (
              <ChartCard title="Fees by due month" note="Last 6 months" empty={!overview.fees.some((m) => m.collected || m.pending) && 'No fees were due in the last 6 months.'}>
                <BarChart data={overview.fees.map((m) => ({ ...m, label: formatDay(`${m.month}-01`, { month: 'short' }) }))}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                  <XAxis dataKey="label" stroke="#6b7280" fontSize={12} />
                  <YAxis width={80} stroke="#6b7280" fontSize={12} tickFormatter={(v: number) => formatRupees(v)} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v: any) => formatRupees(Number(v))} />
                  <Legend />
                  <Bar dataKey="collected" stackId="fees" fill="#059669" name="Collected" />
                  <Bar dataKey="pending" stackId="fees" fill="#f59e0b" name="Outstanding" />
                </BarChart>
              </ChartCard>
            )}
            {overview.grades && (
              <ChartCard title="Exam results" note="Marks entered, last 12 months" empty={!overview.grades.some((g) => g.count) && 'No exam marks have been entered in the last 12 months.'}>
                <BarChart data={overview.grades} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                  <XAxis type="number" allowDecimals={false} stroke="#6b7280" fontSize={12} />
                  <YAxis dataKey="name" type="category" width={90} stroke="#6b7280" fontSize={12} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Bar dataKey="count" name="Results" fill="#7c3aed" />
                </BarChart>
              </ChartCard>
            )}
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8">
        <div className="card">
          <h2 className="text-xl font-semibold flex items-center gap-2 mb-4">
            <AlertTriangle className="w-5 h-5 text-yellow-600" />
            Needs attention
          </h2>
          {alerts.length === 0 ? (
            <div className="text-center py-8">
              <CheckCircle2 className="w-12 h-12 mx-auto mb-2 text-green-500" />
              <p className="text-sm text-gray-600">Nothing needs attention right now.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {alerts.map((a) => (
                <Link key={a.title} to={a.to} className={clsx('block p-4 rounded-lg border-l-4 hover:brightness-95', a.tone)}>
                  <h3 className="font-semibold text-gray-900 mb-1">{a.title}</h3>
                  <p className="text-sm text-gray-700">{a.message}</p>
                </Link>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-2 card">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xl font-semibold flex items-center gap-2">
              <Bell className="w-5 h-5" />
              Recent announcements
            </h2>
            <Link to="/app/announcements" className="text-sm text-primary-600 hover:text-primary-700">View all</Link>
          </div>
          {!announcements?.length ? (
            <EmptyState icon={<Bell className="w-12 h-12 text-gray-400" />} title="No announcements" description="Announcements appear here once published" />
          ) : (
            <div className="space-y-3">
              {announcements.slice(0, 5).map((a: any) => (
                <div key={a.id} className="border-l-4 border-primary-500 pl-4 py-2">
                  <h3 className="font-medium text-gray-900">{a.title}</h3>
                  <p className="text-sm text-gray-600 line-clamp-2 mt-1">{a.content}</p>
                  <p className="text-xs text-gray-500 mt-2">{new Date(a.createdAt).toLocaleDateString()}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {actions.length > 0 && (
        <div className="card">
          <h2 className="text-xl font-semibold mb-4">Quick actions</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {actions.map(({ to, title, text, Icon }) => (
              <Link key={to} to={to} className="p-4 border-2 border-gray-200 rounded-lg hover:border-primary-500 hover:bg-primary-50 transition-colors">
                <Icon className="w-6 h-6 text-primary-600 mb-2" />
                <h3 className="font-semibold text-gray-900">{title}</h3>
                <p className="text-sm text-gray-600">{text}</p>
              </Link>
            ))}
          </div>
        </div>
      )}
    </RoleBasedLayout>
  );
}
