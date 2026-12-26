// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  EPIC_SIGN_OUT_WINDOW_MS,
  keepsSigningOut,
  recentSignOuts,
  withSignOut,
} from '@/entrypoints/utils/epicSignOuts';

const NOW = new Date('2026-12-21T12:00:00.000Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60_000).toISOString();

describe('withSignOut', () => {
  it('starts a record from nothing stored', () => {
    expect(withSignOut(undefined, NOW)).toEqual([NOW.toISOString()]);
  });

  it('drops sign-outs older than the window and values that are not times', () => {
    expect(withSignOut([daysAgo(20), daysAgo(3), 'x', 7, null], NOW)).toEqual([daysAgo(3), NOW.toISOString()]);
  });

  it('keeps the last ten', () => {
    const stored = Array.from({ length: 12 }, (_, i) => daysAgo(12 - i));
    const record = withSignOut(stored, NOW);
    expect(record).toHaveLength(10);
    expect(record.at(-1)).toBe(NOW.toISOString());
  });
});

describe('recentSignOuts', () => {
  it('counts the sign-outs within the window', () => {
    expect(recentSignOuts([daysAgo(15), daysAgo(13), daysAgo(1)], NOW)).toBe(2);
  });

  it('counts nothing for a value that is not a list', () => {
    expect(recentSignOuts({ at: daysAgo(1) }, NOW)).toBe(0);
  });

  // A clock set back must not keep the hint up for good.
  it('leaves out times after now', () => {
    expect(recentSignOuts([new Date(NOW.getTime() + 60_000).toISOString(), daysAgo(1)], NOW)).toBe(1);
  });

  it('uses a 14-day window', () => {
    expect(EPIC_SIGN_OUT_WINDOW_MS).toBe(14 * 24 * 60 * 60_000);
  });
});

describe('keepsSigningOut', () => {
  it('is false after one sign-out', () => {
    expect(keepsSigningOut([daysAgo(1)], NOW)).toBe(false);
  });

  it('is true after sign-outs on two days within the window', () => {
    expect(keepsSigningOut([daysAgo(6), daysAgo(1)], NOW)).toBe(true);
  });

  // A sign-out, a sign-in and a sign-out again on one day isn't a session that keeps ending.
  it('is false for two sign-outs on the same day', () => {
    const morning = '2026-12-21T07:00:00.000Z';
    const noon = '2026-12-21T11:00:00.000Z';
    expect(keepsSigningOut([morning, noon], NOW)).toBe(false);
  });
});
