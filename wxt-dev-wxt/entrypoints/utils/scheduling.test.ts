// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  areDatesDifferent,
  firstClaimTime,
  isActive,
  isCheckDue,
  isEpicUnlockWindowOpen,
  isDailyClaimDue,
  isFirstClaimWaiting,
  hasEpicGameUnlockedSince,
  isScheduleDue,
  nextCheck,
  nextHourStart,
  nextUnlockCheckAt,
  shouldCheckPrimeGamingToday,
  ALARM_NAME,
  EPIC_UNLOCK_ALARM,
  OFFLINE_RETRY_ALARM,
  type NextCheckInput,
} from './scheduling';
import { ClaimFrequency } from '../enums/claimFrequency';
import { Platforms } from '../enums/platforms';
import type { FreeGame } from '../types/freeGame';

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

describe('isScheduleDue', () => {
  const now = new Date(2026, 10, 6, 12, 0, 0);
  const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60 * 1000).toISOString();
  const schedule = (frequency: ClaimFrequency, claimHour: number | null = null) => ({ frequency, claimHour });

  it.each([[59, true], [55, true], [54, false]])(
    'an hourly check %i minutes after the last run is due: %s',
    (minutes, due) => {
      expect(isScheduleDue(schedule(ClaimFrequency.HOURLY), minutesAgo(minutes), now)).toBe(due);
    },
  );

  it('a 6 hour check is due from 5 h 55 min, not 5 h 54 min', () => {
    expect(isScheduleDue(schedule(ClaimFrequency.EVERY_6_HOURS), minutesAgo(5 * 60 + 55), now)).toBe(true);
    expect(isScheduleDue(schedule(ClaimFrequency.EVERY_6_HOURS), minutesAgo(5 * 60 + 54), now)).toBe(false);
  });

  it('a 12 hour check is due 11 h 55 min after the last run', () => {
    expect(isScheduleDue(schedule(ClaimFrequency.EVERY_12_HOURS), minutesAgo(11 * 60 + 55), now)).toBe(true);
  });

  it('a daily check is not due on the same calendar day', () => {
    expect(isScheduleDue(schedule(ClaimFrequency.DAILY), new Date(2026, 10, 6, 1).toISOString(), now)).toBe(false);
  });

  it('a daily check is due on the next day', () => {
    expect(isScheduleDue(schedule(ClaimFrequency.DAILY), new Date(2026, 10, 5, 20).toISOString(), now)).toBe(true);
  });

  it('a daily check waits for the chosen hour on the next day', () => {
    const early = new Date(2026, 10, 6, 7);
    expect(isScheduleDue(schedule(ClaimFrequency.DAILY, 8), new Date(2026, 10, 5, 20).toISOString(), early)).toBe(false);
  });

  it('a browser start check is not due on the same day and is due on the next', () => {
    expect(isScheduleDue(schedule(ClaimFrequency.BROWSER_START), new Date(2026, 10, 6, 1).toISOString(), now)).toBe(false);
    expect(isScheduleDue(schedule(ClaimFrequency.BROWSER_START), new Date(2026, 10, 5, 20).toISOString(), now)).toBe(true);
  });
});

const upcoming = (startDate: string | undefined): FreeGame =>
  ({ title: 'Game', platform: Platforms.Epic, link: 'https://example.com', startDate }) as FreeGame;

describe('hasEpicGameUnlockedSince', () => {
  const now = new Date('2026-12-19T12:00:00Z');
  const last = '2026-12-19T08:00:00Z';

  it('is false with no upcoming game listed', () => {
    expect(hasEpicGameUnlockedSince([], last, now)).toBe(false);
  });

  it('is true for a start after lastOpened and at least a minute before now', () => {
    expect(hasEpicGameUnlockedSince([upcoming('2026-12-19T10:00:00Z')], last, now)).toBe(true);
    expect(hasEpicGameUnlockedSince([upcoming('2026-12-19T11:59:00Z')], last, now)).toBe(true);
  });

  it('waits a minute after the start', () => {
    expect(hasEpicGameUnlockedSince([upcoming(now.toISOString())], last, now)).toBe(false);
    expect(hasEpicGameUnlockedSince([upcoming('2026-12-19T11:59:30Z')], last, now)).toBe(false);
  });

  it('is false for a start before lastOpened', () => {
    expect(hasEpicGameUnlockedSince([upcoming('2026-12-19T07:00:00Z')], last, now)).toBe(false);
  });

  it('is false for a start still ahead', () => {
    expect(hasEpicGameUnlockedSince([upcoming('2026-12-19T12:00:01Z')], last, now)).toBe(false);
  });

  it('is false for a missing, invalid or 1970 start', () => {
    const games = [upcoming(undefined), upcoming('not a date'), upcoming(new Date(0).toISOString())];
    expect(hasEpicGameUnlockedSince(games, last, now)).toBe(false);
  });
});

describe('isCheckDue', () => {
  const now = new Date(2026, 10, 6, 12);

  it('follows the schedule rule without an unlock', () => {
    const last = new Date(now.getTime() - 59 * 60 * 1000).toISOString();
    expect(isCheckDue({ frequency: ClaimFrequency.HOURLY, claimHour: null }, last, now, [])).toBe(true);
    expect(isCheckDue({ frequency: ClaimFrequency.DAILY, claimHour: null }, new Date(now.getTime() - 60_000).toISOString(), now, [])).toBe(false);
  });

  it('is true for a daily schedule run earlier today once a game unlocked since, chosen hour or not', () => {
    const last = new Date(2026, 10, 6, 9).toISOString();
    const games = [upcoming(new Date(2026, 10, 6, 10).toISOString())];
    expect(isCheckDue({ frequency: ClaimFrequency.DAILY, claimHour: null }, last, now, games)).toBe(true);
    expect(isCheckDue({ frequency: ClaimFrequency.DAILY, claimHour: 18 }, last, now, games)).toBe(true);
    expect(isCheckDue({ frequency: ClaimFrequency.DAILY, claimHour: 18 }, last, now, [])).toBe(false);
  });

  it('is true for On browser start on the same day once a game unlocked since', () => {
    const last = new Date(2026, 10, 6, 9).toISOString();
    const games = [upcoming(new Date(2026, 10, 6, 10).toISOString())];
    expect(isCheckDue({ frequency: ClaimFrequency.BROWSER_START, claimHour: null }, last, now, games)).toBe(true);
    expect(isCheckDue({ frequency: ClaimFrequency.BROWSER_START, claimHour: null }, last, now, [])).toBe(false);
  });
});

describe('nextUnlockCheckAt', () => {
  const now = new Date('2026-12-19T12:00:00Z');
  const at = (iso: string) => Date.parse(iso);
  const minute = 60_000;

  it('is the earliest start still ahead plus a minute, spread by up to 5 minutes', () => {
    const games = [upcoming('2026-12-19T16:00:00Z'), upcoming('2026-12-19T14:00:00Z')];
    expect(nextUnlockCheckAt(games, now, () => 0)).toBe(at('2026-12-19T14:01:00Z'));
    expect(nextUnlockCheckAt(games, now, () => 0.999)).toBe(at('2026-12-19T14:00:00Z') + minute + 0.999 * 5 * minute);
  });

  it('still counts a game in its first minute as upcoming', () => {
    const games = [upcoming('2026-12-19T11:59:30Z')];
    expect(nextUnlockCheckAt(games, now, () => 0)).toBe(at('2026-12-19T12:00:30Z'));
    expect(nextUnlockCheckAt(games, now, () => 0.5)).toBe(at('2026-12-19T12:00:30Z') + 2.5 * minute);
  });

  it('is null with no game ahead', () => {
    expect(nextUnlockCheckAt([], now, () => 0)).toBeNull();
    expect(nextUnlockCheckAt([upcoming(undefined), upcoming(new Date(0).toISOString())], now, () => 0)).toBeNull();
  });

  it('is 15 minutes out for a game that unlocked under an hour ago but is still listed as upcoming', () => {
    expect(nextUnlockCheckAt([upcoming('2026-12-19T11:30:00Z')], now, () => 0)).toBe(now.getTime() + 15 * minute);
  });

  it('is null for a game that unlocked more than an hour ago', () => {
    expect(nextUnlockCheckAt([upcoming('2026-12-19T10:30:00Z')], now, () => 0)).toBeNull();
  });

  it('takes the earlier of a lagging game and one ahead', () => {
    const lagging = upcoming('2026-12-19T11:30:00Z');
    expect(nextUnlockCheckAt([lagging, upcoming('2026-12-19T12:05:00Z')], now, () => 0)).toBe(at('2026-12-19T12:06:00Z'));
    expect(nextUnlockCheckAt([lagging, upcoming('2026-12-19T15:00:00Z')], now, () => 0)).toBe(now.getTime() + 15 * minute);
  });
});

describe('isEpicUnlockWindowOpen', () => {
  const now = new Date('2026-12-19T12:00:00Z');

  it('is false for a game still ahead or in its first minute', () => {
    expect(isEpicUnlockWindowOpen([upcoming('2026-12-19T14:00:00Z')], now)).toBe(false);
    expect(isEpicUnlockWindowOpen([upcoming('2026-12-19T11:59:30Z')], now)).toBe(false);
  });

  it('is true from a minute after the start until an hour after it', () => {
    expect(isEpicUnlockWindowOpen([upcoming('2026-12-19T11:59:00Z')], now)).toBe(true);
    expect(isEpicUnlockWindowOpen([upcoming('2026-12-19T11:00:01Z')], now)).toBe(true);
    expect(isEpicUnlockWindowOpen([upcoming('2026-12-19T11:00:00Z')], now)).toBe(false);
  });

  it('is false with no games or no usable start, true when any game is in the window', () => {
    expect(isEpicUnlockWindowOpen([], now)).toBe(false);
    expect(isEpicUnlockWindowOpen([upcoming(undefined), upcoming(new Date(0).toISOString())], now)).toBe(false);
    expect(isEpicUnlockWindowOpen([upcoming('2026-12-19T16:00:00Z'), upcoming('2026-12-19T11:30:00Z')], now)).toBe(true);
  });
});

describe('isActive', () => {
  // Nothing writes `active`'s default to storage, so a fresh install must not read "unset" as "off".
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
  // Local times, as the rule counts the user's calendar days: fixed UTC times fall on other days in
  // Hong Kong or Auckland.
  const at = (day: number, hour = 12) => new Date(2026, 8, day, hour);

  it('is true when Prime Gaming has never been checked before', () => {
    // 2026-09-19 is a Saturday, not a check day.
    expect(shouldCheckPrimeGamingToday(null, at(19))).toBe(true);
  });

  it('is false when already checked earlier the same calendar day, even on a Thursday', () => {
    expect(shouldCheckPrimeGamingToday(at(17, 8).toISOString(), at(17, 18))).toBe(false);
  });

  it('is true on a Thursday once the calendar day has changed', () => {
    expect(shouldCheckPrimeGamingToday(at(16).toISOString(), at(17))).toBe(true); // Wednesday, then Thursday
  });

  it('is true on a Friday once the calendar day has changed', () => {
    expect(shouldCheckPrimeGamingToday(at(17).toISOString(), at(18))).toBe(true); // Thursday, then Friday
  });

  it('is false on a non-Thu/Fri day within the catch-up window', () => {
    expect(shouldCheckPrimeGamingToday(at(18).toISOString(), at(19))).toBe(false); // Friday, then Saturday
  });

  it('is true on a non-Thu/Fri day once the catch-up interval is exceeded', () => {
    expect(shouldCheckPrimeGamingToday(at(13).toISOString(), at(19))).toBe(true); // Sunday, then Saturday 6 days later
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

describe('nextCheck', () => {
  const MINUTE = 60_000;
  const now = new Date(2026, 11, 19, 14, 5);
  const local = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute);
  const ago = (minutes: number) => new Date(now.getTime() - minutes * MINUTE).toISOString();
  const alarm = (name: string, at: Date, periodInMinutes?: number) => ({ name, scheduledTime: at.getTime(), periodInMinutes });
  const input = (overrides: Partial<NextCheckInput> = {}): NextCheckInput => ({
    active: undefined,
    frequency: ClaimFrequency.HOURLY,
    claimHour: null,
    lastOpened: ago(10),
    firstClaimAt: null,
    alarms: [alarm(ALARM_NAME, new Date(now.getTime() + 50 * MINUTE), 60)],
    now,
    ...overrides,
  });

  it('is null while Auto-claim is off', () => {
    expect(nextCheck(input({ active: false }))).toBeNull();
  });

  it('is the first claim during the first-claim wait', () => {
    const firstClaimAt = new Date(now.getTime() + 20 * MINUTE).toISOString();
    expect(nextCheck(input({ lastOpened: null, firstClaimAt }))).toEqual({ kind: 'at', at: new Date(firstClaimAt) });
  });

  it('is the alarm time for an hourly schedule between alarms', () => {
    expect(nextCheck(input())).toEqual({ kind: 'at', at: new Date(now.getTime() + 50 * MINUTE) });
  });

  it('skips a firing that comes too soon after the last run, as the background does', () => {
    const soon = new Date(now.getTime() + 2 * MINUTE);
    expect(nextCheck(input({ lastOpened: ago(8), alarms: [alarm(ALARM_NAME, soon, 60)] })))
      .toEqual({ kind: 'at', at: new Date(soon.getTime() + 60 * MINUTE) });
  });

  it('is the first firing from the chosen hour tomorrow for a daily schedule already run today', () => {
    const alarms = [alarm(ALARM_NAME, local(19, 15), 60)];
    expect(nextCheck(input({ frequency: ClaimFrequency.DAILY, claimHour: 8, lastOpened: ago(60), alarms })))
      .toEqual({ kind: 'at', at: local(20, 8) });
  });

  it('is the first firing on another day for a daily schedule without an hour', () => {
    const alarms = [alarm(ALARM_NAME, local(19, 20), 1440)];
    expect(nextCheck(input({ frequency: ClaimFrequency.DAILY, lastOpened: ago(60), alarms })))
      .toEqual({ kind: 'at', at: local(20, 20) });
  });

  it('is the alarm time when nothing has run yet', () => {
    expect(nextCheck(input({ lastOpened: null }))).toEqual({ kind: 'at', at: new Date(now.getTime() + 50 * MINUTE) });
  });

  it('is the browser start for that schedule', () => {
    expect(nextCheck(input({ frequency: ClaimFrequency.BROWSER_START, alarms: [] }))).toEqual({ kind: 'browserStart' });
  });

  it('is the offline retry for the browser start schedule when one is set', () => {
    const retry = new Date(now.getTime() + 5 * MINUTE);
    expect(nextCheck(input({ frequency: ClaimFrequency.BROWSER_START, alarms: [alarm(OFFLINE_RETRY_ALARM, retry)] })))
      .toEqual({ kind: 'at', at: retry });
  });

  it('is an unlock check that comes before the schedule', () => {
    const unlock = new Date(now.getTime() + 20 * MINUTE);
    expect(nextCheck(input({ alarms: [alarm(ALARM_NAME, new Date(now.getTime() + 50 * MINUTE), 60), alarm(EPIC_UNLOCK_ALARM, unlock)] })))
      .toEqual({ kind: 'at', at: unlock });
  });

  it('is null with no check alarm and nothing else', () => {
    expect(nextCheck(input({ alarms: [] }))).toBeNull();
  });

  it('treats an alarm time in the past as missing', () => {
    expect(nextCheck(input({ alarms: [alarm(ALARM_NAME, new Date(now.getTime() - MINUTE))] }))).toBeNull();
  });
});
