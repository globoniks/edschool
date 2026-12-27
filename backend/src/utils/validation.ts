import { z } from 'zod';
import { AppError } from '../middleware/errorHandler.js';

/** A date string that really is one. `new Date('junk')` succeeds and only blows up inside Prisma. */
export const zDate = z
  .string()
  .transform((s) => new Date(s))
  .refine((d) => !isNaN(d.getTime()) && d.getFullYear() >= 1900 && d.getFullYear() <= 2200, 'Invalid date');

/**
 * A calendar day, stored as midnight UTC. Attendance is unique per (person, date),
 * so two spellings of the same day must not become two rows.
 */
export const zDay = zDate.transform((d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())));

/** Optional text from a form. HTML forms send '' for an empty field; that means "no value". */
export const zText = z
  .string()
  .trim()
  .transform((s) => (s === '' ? null : s))
  .nullable()
  .optional();

export const zOptionalEmail = z
  .union([z.literal(''), z.string().trim().email()])
  .transform((s) => (s === '' ? null : s))
  .nullable()
  .optional();

export const zOptionalDate = z
  .union([z.literal('').transform(() => null), zDate])
  .nullable()
  .optional();

/** Single string query value; `?a=1&a=2` arrives as an array and is ignored. */
export const queryString = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

/** `{ gte, lte }` covering whole days from startDate to endDate, either side optional. */
export function queryDateRange(start: unknown, end: unknown): { gte?: Date; lte?: Date } | undefined {
  const parse = (v: unknown, endOfDay: boolean) => {
    const s = queryString(v);
    if (!s) return undefined;
    const d = new Date(s);
    if (isNaN(d.getTime())) throw new AppError('Invalid date', 400);
    // A bare date means the whole day; an exact timestamp is taken as given.
    if (endOfDay && /^\d{4}-\d{2}-\d{2}$/.test(s)) d.setUTCHours(23, 59, 59, 999);
    return d;
  };
  const gte = parse(start, false);
  const lte = parse(end, true);
  return gte || lte ? { ...(gte && { gte }), ...(lte && { lte }) } : undefined;
}

/** Whole calendar month in UTC, defaulting to the current one. `month` is 1-12. */
export function monthRange(month: unknown, year: unknown): { gte: Date; lt: Date } {
  const now = new Date();
  const y = Number(year) || now.getUTCFullYear();
  const m = (Number(month) || now.getUTCMonth() + 1) - 1;
  return { gte: new Date(Date.UTC(y, m, 1)), lt: new Date(Date.UTC(y, m + 1, 1)) };
}

/** Rejects a query value outside an enum instead of letting Prisma throw. */
export function queryEnum<T extends string>(value: unknown, allowed: Record<string, T>): T | undefined {
  const s = queryString(value);
  if (!s) return undefined;
  if (!Object.values(allowed).includes(s as T)) throw new AppError('Invalid filter value', 400);
  return s as T;
}
