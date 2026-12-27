import { AppError } from '../middleware/errorHandler.js';
import { schoolNow } from './schoolTime.js';

const HOUR = 3_600_000;

/**
 * The instants a calendar day starts and ends at the school, for filtering
 * timestamps such as a check-in time. Defaults to today. (Dates stored as a bare
 * day, like attendance, are midnight UTC and do not need this.)
 */
export function schoolDay(value?: string): { gte: Date; lt: Date } {
  const start = value ? new Date(`${value}T00:00:00.000Z`) : schoolNow().today;
  if (isNaN(start.getTime())) throw new AppError('Invalid date', 400);
  return { gte: midnight(start), lt: midnight(new Date(start.getTime() + 24 * HOUR)) };
}

/** Midnight at the school on the given UTC calendar day. */
function midnight(day: Date): Date {
  const { today, time } = schoolNow(day);
  const [h, m] = time.split(':').map(Number);
  // What the school's clock reads at midnight UTC, relative to that same day, is its offset.
  const offset = today.getTime() + h * HOUR + m * 60_000 - day.getTime();
  return new Date(day.getTime() - offset);
}
