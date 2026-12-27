import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import api from '../lib/api';
import { useAuthStore } from '../store/authStore';
import type { Billing } from '../utils/billing';
import { formatDay } from '../utils/dates';

const WEEK = 7 * 86_400_000;

/** Tells the school's admin, and nobody else, that the plan is about to end or has ended. */
export default function PlanBanner() {
  const role = useAuthStore((s) => s.user?.role);
  const { data } = useQuery<Billing>({
    queryKey: ['billing'],
    queryFn: () => api.get('/billing').then((res) => res.data),
    enabled: role === 'SCHOOL_ADMIN',
    staleTime: 60 * 60 * 1000,
  });
  if (role !== 'SCHOOL_ADMIN' || !data?.paidUntil) return null;
  const expired = data.status === 'EXPIRED';
  if (!expired && new Date(data.paidUntil).getTime() - Date.now() > WEEK) return null;
  return (
    <p role="status" className={`mb-4 rounded-lg px-4 py-3 text-sm ${expired ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900'}`}>
      Your {data.plan?.name} plan {expired ? 'ended' : 'ends'} on {formatDay(data.paidUntil)}.{' '}
      <Link to="/app/billing" className="font-semibold underline">Renew</Link>
    </p>
  );
}
