// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { Platforms } from '../enums/platforms';
import { FreeGame } from '../types/freeGame';
import { getStorageItem, setStorageItem } from '../hooks/useStorage';
import {
  BADGE_SEEN_COUNTER_KEY,
  claimedSince,
  hasPendingRedemptions,
  markBadgeSeen,
  RunResult,
  runResultBadge,
  storeNeedsYou,
  waitingGames,
} from './runResult';
import { PlatformHealth } from './health';

const nothingNew: RunResult = { needsYou: false, claimedSinceSeen: 0, listOnly: false, waitingCount: 0 };

describe('runResultBadge', () => {
  it('shows "!" when something needs the user, over a claimed count', () => {
    expect(runResultBadge({ ...nothingNew, needsYou: true, claimedSinceSeen: 2 })).toEqual({ text: '!', color: '#d9534f' });
  });

  it('shows the games claimed since the popup was last opened', () => {
    expect(runResultBadge({ ...nothingNew, claimedSinceSeen: 2, listOnly: true, waitingCount: 5 })).toEqual({ text: '2', color: '#50ca26' });
  });

  it('shows the games waiting to be claimed after a list-only run', () => {
    expect(runResultBadge({ ...nothingNew, listOnly: true, waitingCount: 3 })).toEqual({ text: '3', color: '#2f80ed' });
  });

  it('shows a check mark when there is nothing new', () => {
    expect(runResultBadge(nothingNew)).toEqual({ text: '✓', color: '#50ca26' });
    expect(runResultBadge({ ...nothingNew, listOnly: true })).toEqual({ text: '✓', color: '#50ca26' });
  });

  it('does not count waiting games when the run claims', () => {
    expect(runResultBadge({ ...nothingNew, waitingCount: 3 }).text).toBe('✓');
  });
});

describe('claimedSince', () => {
  it('counts the claims since the stored counter', () => {
    expect(claimedSince(5, 3)).toBe(2);
  });

  it('counts every claim when nothing was seen yet (a fresh install)', () => {
    expect(claimedSince(1, null)).toBe(1);
  });

  it('reads a counter stored as an old list', () => {
    expect(claimedSince([1, 1], 1)).toBe(1);
  });

  it('is never below zero', () => {
    expect(claimedSince(2, 5)).toBe(0);
  });
});

describe('waitingGames', () => {
  const now = new Date('2026-12-12T12:00:00Z');
  const game = (title: string, extra: Partial<FreeGame> = {}): FreeGame =>
    ({ title, platform: Platforms.Epic, link: `https://store.epicgames.com/p/${title}`, img: '', ...extra });

  it('keeps current games not claimed yet', () => {
    const games = [
      game('free'),
      game('owned', { claimed: true }),
      game('region', { unavailable: true }),
      game('next', { future: true }),
      game('over', { endDate: '2026-12-10T16:00:00Z' }),
      game('until', { endDate: '2026-12-18T16:00:00Z' }),
    ];

    expect(waitingGames(games, now).map((g) => g.title)).toEqual(['free', 'until']);
  });
});

describe('storeNeedsYou', () => {
  const changed: PlatformHealth = {
    lastOkAt: null,
    lastError: { problem: 'changed', detail: 'no list', at: '2026-12-12T10:00:00Z' },
  };

  it('is true for a recorded sign-out or a problem the popup shows', () => {
    expect(storeNeedsYou(null, null, false)).toBe(true);
    expect(storeNeedsYou(changed, null, true)).toBe(true);
    expect(storeNeedsYou(null, changed, null)).toBe(true);
  });

  it('is false for a store that works, signed in or not known yet', () => {
    expect(storeNeedsYou(null, null, true)).toBe(false);
    expect(storeNeedsYou(null, null, null)).toBe(false);
  });

  it('is false for a sign-out list-only mode leaves out, but true for a problem', () => {
    expect(storeNeedsYou(null, null, false, false)).toBe(false);
    expect(storeNeedsYou(changed, null, false, false)).toBe(true);
  });
});

describe('markBadgeSeen', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.spyOn(fakeBrowser.action, 'setBadgeText' as never).mockResolvedValue(undefined as never);
  });

  it('remembers the counter and clears the badge', async () => {
    await setStorageItem('counter', 7);

    await markBadgeSeen();

    expect(await getStorageItem(BADGE_SEEN_COUNTER_KEY)).toBe(7);
    expect(fakeBrowser.action.setBadgeText).toHaveBeenCalledWith({ text: '' });
  });
});

describe('hasPendingRedemptions', () => {
  const entry = { code: 'AAAA-BBBB', platform: 'GOG', title: 'A game', redeemUrl: 'https://www.gog.com/en/redeem', addedAt: '2026-12-19T10:00:00.000Z' };

  it('is false when nothing is stored', () => {
    expect(hasPendingRedemptions(undefined)).toBe(false);
    expect(hasPendingRedemptions(null)).toBe(false);
  });

  it('is false when the value is not a list', () => {
    expect(hasPendingRedemptions(entry)).toBe(false);
    expect(hasPendingRedemptions('x')).toBe(false);
  });

  it('is false for an empty list', () => {
    expect(hasPendingRedemptions([])).toBe(false);
  });

  it('is false when every entry is invalid', () => {
    expect(hasPendingRedemptions([null, 'x', { ...entry, platform: 'Nope' }, { ...entry, code: '', redeemUrl: '' }])).toBe(false);
  });

  it('is true when one entry is valid', () => {
    expect(hasPendingRedemptions([null, entry])).toBe(true);
  });
});
