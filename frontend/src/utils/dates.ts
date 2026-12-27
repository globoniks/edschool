/** Today on this device's calendar as YYYY-MM-DD. `toISOString()` gives the UTC day, which is yesterday in the early morning in India. */
export function todayISO(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** A stored calendar day (midnight UTC) as text, without shifting it to the viewer's time zone. */
export function formatDay(value: string | Date | null | undefined, options?: Intl.DateTimeFormatOptions): string {
  if (!value) return '—';
  const date = new Date(value);
  if (isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, {
    ...(options ?? { day: 'numeric', month: 'short', year: 'numeric' }),
    timeZone: 'UTC',
  });
}

export const formatRupees = (amount: number | null | undefined): string =>
  `₹${(amount ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
