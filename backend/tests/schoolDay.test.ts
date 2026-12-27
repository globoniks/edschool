import { afterEach, describe, expect, it, vi } from 'vitest';
import { schoolDay } from '../src/utils/schoolDay.js';

describe('schoolDay', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['Asia/Kolkata', '2026-03-10', '2026-03-09T18:30:00.000Z', '2026-03-10T18:30:00.000Z'],
    ['America/New_York', '2026-01-10', '2026-01-10T05:00:00.000Z', '2026-01-11T05:00:00.000Z'],
    ['UTC', '2026-01-10', '2026-01-10T00:00:00.000Z', '2026-01-11T00:00:00.000Z'],
  ])('covers the day on the wall clock in %s', (zone, day, from, to) => {
    vi.stubEnv('SCHOOL_TIMEZONE', zone);
    const { gte, lt } = schoolDay(day);
    expect([gte.toISOString(), lt.toISOString()]).toEqual([from, to]);
  });

  it('refuses nonsense', () => expect(() => schoolDay('junk')).toThrow('Invalid date'));
});
