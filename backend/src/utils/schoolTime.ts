/**
 * The date and time on the wall at the school. Servers usually run in UTC, where
 * "now" is hours away from the timetable and, near midnight, on another day.
 */
export function schoolNow(at: Date = new Date()) {
  const timeZone = process.env.SCHOOL_TIMEZONE || 'Asia/Kolkata';
  const part = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value])
  );
  const today = new Date(`${part.year}-${part.month}-${part.day}T00:00:00.000Z`);
  return {
    /** Today as attendance and due dates are stored: midnight UTC of the calendar day. */
    today,
    /** 0 = Sunday, as in Timetable.dayOfWeek. */
    dayOfWeek: today.getUTCDay(),
    /** HH:MM, comparable with timetable times. */
    time: `${part.hour}:${part.minute}`,
  };
}

/** Whole days from today at the school until `date`; negative once it has passed. */
export const daysUntil = (date: Date): number =>
  Math.floor((date.getTime() - schoolNow().today.getTime()) / 86_400_000);
