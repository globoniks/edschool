import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { indianMobile } from '../src/utils/msg91.js';
import { open, seal } from '../src/utils/secretBox.js';
import { addInterval, renewedUntil } from '../src/utils/subscription.js';
import { toPaise } from '../src/utils/money.js';

const day = (s: string) => new Date(`${s}T00:00:00Z`);

describe('plan periods', () => {
  it('stops at the end of a shorter month', () => {
    expect(addInterval(day('2027-01-31'), 'MONTHLY')).toEqual(day('2027-02-28'));
    expect(addInterval(day('2026-12-26'), 'MONTHLY')).toEqual(day('2027-01-26'));
    expect(addInterval(day('2028-02-29'), 'YEARLY')).toEqual(day('2029-02-28'));
  });

  it('starts from today only when the old period is over', () => {
    vi.useFakeTimers({ now: day('2026-12-26') });
    expect(renewedUntil(day('2027-03-01'), 'MONTHLY')).toEqual(day('2027-04-01'));
    expect(renewedUntil(day('2026-03-01'), 'MONTHLY')).toEqual(day('2027-01-26'));
    expect(renewedUntil(null, 'YEARLY')).toEqual(day('2027-12-26'));
    vi.useRealTimers();
  });
});

it('reads Indian mobile numbers however they were typed', () => {
  for (const s of ['98450 12345', '+91 98450-12345', '09845012345', '919845012345', '0091 9845012345']) {
    expect(indianMobile(s), s).toBe('919845012345');
  }
  for (const s of ['', '12345', '022 2222 1111', '+971 50 123 4567', '98450123456']) expect(indianMobile(s), s).toBeNull();
});

it('converts rupees to whole paise', () => {
  expect([toPaise(1000.1), toPaise(0.29), toPaise(4.35)]).toEqual([100010, 29, 435]);
});

describe('stored secrets', () => {
  beforeEach(() => vi.stubEnv('SETTINGS_ENCRYPTION_KEY', 'k'.repeat(40)));
  afterEach(() => vi.unstubAllEnvs());

  it('open only where they belong and only untouched', () => {
    const sealed = seal('hunter2', 'school-a:key');
    expect(open(sealed, 'school-a:key')).toBe('hunter2');
    expect(() => open(sealed, 'school-b:key')).toThrow();
    const bytes = Buffer.from(sealed, 'base64');
    bytes[bytes.length - 1] ^= 1;
    expect(() => open(bytes.toString('base64'), 'school-a:key')).toThrow();
  });

  it('are refused without a proper encryption key', () => {
    vi.stubEnv('SETTINGS_ENCRYPTION_KEY', 'short');
    expect(() => seal('x', 'y')).toThrow(/SETTINGS_ENCRYPTION_KEY/);
  });
});
