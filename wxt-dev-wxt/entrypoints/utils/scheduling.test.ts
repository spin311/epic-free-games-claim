// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  areDatesDifferent,
  didEnoughTimePass,
  firstClaimTime,
  isActive,
  isDailyClaimDue,
  isFirstClaimWaiting,
  nextHourStart,
  shouldCheckPrimeGamingToday,
} from './scheduling';

describe('areDatesDifferent', () => {
  it('is true for different calendar days', () => {
    expect(areDatesDifferent('2026-01-01T12:00:00Z', '2026-06-15T12:00:00Z')).toBe(true);
  });

  it('is false for the same instant', () => {
    expect(areDatesDifferent('2026-01-01T12:00:00Z', '2026-01-01T12:00:00Z')).toBe(false);
  });

  it('is false when the first date is empty (never claimed)', () => {
    expect(areDatesDifferent('', '2026-06-15T12:00:00Z')).toBe(false);
  });
});

describe('didEnoughTimePass', () => {
  it('is true when more than the required minutes elapsed', () => {
    const twoHoursAgo = new Date(Date.now() - 120 * 60 * 1000).toISOString();
    expect(didEnoughTimePass(twoHoursAgo, 60)).toBe(true);
  });

  it('is false when not enough time has passed', () => {
    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    expect(didEnoughTimePass(fiveMinAgo, 60)).toBe(false);
  });
});

describe('isActive', () => {
  // Regression: `active` isn't persisted to storage until AutoClaimSwitch's
  // useStorage effect first mounts, so a fresh install (or any raw storage
  // read before the popup has ever opened) must not treat "unset" as "off".
  it('is true when unset (fresh install, never persisted)', () => {
    expect(isActive(undefined)).toBe(true);
    expect(isActive(null)).toBe(true);
  });

  it('is true when explicitly enabled', () => {
    expect(isActive(true)).toBe(true);
  });

  it('is false only when explicitly disabled', () => {
    expect(isActive(false)).toBe(false);
  });
});

describe('shouldCheckPrimeGamingToday', () => {
  it('is true when Prime Gaming has never been checked before', () => {
    // 2026-09-19 is a Saturday — not a check day — proving "never checked"
    // overrides the day-of-week restriction entirely.
    expect(shouldCheckPrimeGamingToday(null, new Date('2026-09-19T12:00:00Z'))).toBe(true);
  });

  it('is false when already checked earlier the same calendar day, even on a Thursday', () => {
    const lastCheck = '2026-09-17T08:00:00Z';
    const now = new Date('2026-09-17T18:00:00Z');
    expect(shouldCheckPrimeGamingToday(lastCheck, now)).toBe(false);
  });

  it('is true on a Thursday once the calendar day has changed', () => {
    const lastCheck = '2026-09-16T12:00:00Z'; // Wednesday
    const now = new Date('2026-09-17T12:00:00Z'); // Thursday
    expect(shouldCheckPrimeGamingToday(lastCheck, now)).toBe(true);
  });

  it('is true on a Friday once the calendar day has changed', () => {
    const lastCheck = '2026-09-17T12:00:00Z'; // Thursday
    const now = new Date('2026-09-18T12:00:00Z'); // Friday
    expect(shouldCheckPrimeGamingToday(lastCheck, now)).toBe(true);
  });

  it('is false on a non-Thu/Fri day within the catch-up window', () => {
    const lastCheck = '2026-09-18T12:00:00Z'; // Friday
    const now = new Date('2026-09-19T12:00:00Z'); // Saturday, 1 day later
    expect(shouldCheckPrimeGamingToday(lastCheck, now)).toBe(false);
  });

  it('is true on a non-Thu/Fri day once the catch-up interval is exceeded', () => {
    const lastCheck = '2026-09-13T12:00:00Z'; // Sunday
    const now = new Date('2026-09-19T12:00:00Z'); // Saturday, 6 days later
    expect(shouldCheckPrimeGamingToday(lastCheck, now)).toBe(true);
  });
});

describe('isDailyClaimDue', () => {
  const at = (day: number, hour: number) => new Date(2026, 10, day, hour, 30);

  it('is due on a new day at any hour when no hour is set', () => {
    expect(isDailyClaimDue(at(5, 20).toISOString(), at(6, 1), null)).toBe(true);
  });

  it('waits for the chosen hour on a new day', () => {
    expect(isDailyClaimDue(at(5, 20).toISOString(), at(6, 7), 8)).toBe(false);
    expect(isDailyClaimDue(at(5, 20).toISOString(), at(6, 8), 8)).toBe(true);
  });

  // The browser may be closed at that hour: the first check after it claims.
  it('is still due later the same day', () => {
    expect(isDailyClaimDue(at(5, 20).toISOString(), at(6, 23), 8)).toBe(true);
  });

  it('is never due twice on one day', () => {
    expect(isDailyClaimDue(at(6, 9).toISOString(), at(6, 23), 8)).toBe(false);
  });
});

describe('nextHourStart', () => {
  it('is the start of the next full hour', () => {
    const next = nextHourStart(new Date(2026, 10, 6, 9, 41, 12));
    expect(next).toEqual(new Date(2026, 10, 6, 10, 0, 0, 0));
  });
});

describe('first claim wait', () => {
  const now = new Date('2026-12-04T10:10:00Z');

  it('puts the first claim 30 minutes after install', () => {
    expect(firstClaimTime(new Date('2026-12-04T10:00:00Z'))).toBe('2026-12-04T10:30:00.000Z');
  });

  it('is waiting before firstClaimAt', () => {
    expect(isFirstClaimWaiting(null, '2026-12-04T10:30:00Z', new Date('2026-12-04T10:29:59Z'))).toBe(true);
  });

  it('is not waiting once the time has come', () => {
    expect(isFirstClaimWaiting(null, '2026-12-04T10:30:00Z', new Date('2026-12-04T10:30:00Z'))).toBe(false);
  });

  it('is not waiting once a run stamped lastOpened', () => {
    expect(isFirstClaimWaiting('2026-12-04T10:05:00Z', '2026-12-04T10:30:00Z', now)).toBe(false);
  });

  it('is not waiting without firstClaimAt', () => {
    expect(isFirstClaimWaiting(null, undefined, now)).toBe(false);
    expect(isFirstClaimWaiting(null, null, now)).toBe(false);
  });

  it('ignores a firstClaimAt that is not a date', () => {
    expect(isFirstClaimWaiting(null, 'garbage', now)).toBe(false);
    expect(isFirstClaimWaiting(null, 42, now)).toBe(false);
  });
});
