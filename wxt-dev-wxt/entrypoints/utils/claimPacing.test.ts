// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  describeEpicClaimWait,
  EPIC_CLAIM_SPACING_MS,
  EPIC_CLAIM_TAB_MAX_WAIT_MS,
  EPIC_ORDER_WINDOW_MS,
  EPIC_ORDERS_PER_WINDOW,
  epicClaimWait,
  epicGapSinceCheckout,
  gateTurnWaitAt,
  KEEP_ALIVE_INTERVAL_MS,
  pauseWithKeepAlive,
  readRecentOrders,
  waitForTabToClose,
  withWaitNote,
} from './claimPacing';

// Chrome ends an MV3 worker idle for about 30 s; every wait must call the
// extension API well within that.
const MAX_API_GAP_MS = 10_000;

// A clock only `sleep` moves on, and the times the extension API was called at.
function virtualTime() {
  let now = 0;
  const apiCalls: number[] = [];
  return {
    sleep: async (ms: number) => { now += ms; },
    recordApiCall: () => { apiCalls.push(now); },
    now: () => now,
    apiCalls,
  };
}

const longestGap = (times: number[]) => Math.max(0, ...times.slice(1).map((time, i) => time - times[i]));

describe('the Epic pacing limits', () => {
  it('space checkouts 15 seconds, allow 3 orders in 5 minutes, give a tab 15 minutes, and keep the worker awake well within 30 s', () => {
    expect(EPIC_CLAIM_SPACING_MS).toBe(15_000);
    expect(EPIC_ORDER_WINDOW_MS).toBe(300_000);
    expect(EPIC_ORDERS_PER_WINDOW).toBe(3);
    expect(EPIC_CLAIM_TAB_MAX_WAIT_MS).toBe(15 * 60_000);
    expect(KEEP_ALIVE_INTERVAL_MS).toBeLessThanOrEqual(MAX_API_GAP_MS);
  });
});

describe('readRecentOrders', () => {
  const now = 1_000_000;

  it('reads no orders from a value that is not an array', () => {
    expect(readRecentOrders(undefined, now)).toEqual([]);
    expect(readRecentOrders('1', now)).toEqual([]);
    expect(readRecentOrders({ 0: now }, now)).toEqual([]);
  });

  it('drops strings and NaN', () => {
    expect(readRecentOrders([String(now - 1000), NaN, Infinity, null, now - 2000], now)).toEqual([now - 2000]);
  });

  it('drops orders older than 5 minutes', () => {
    expect(readRecentOrders([now - EPIC_ORDER_WINDOW_MS - 1, now - EPIC_ORDER_WINDOW_MS], now)).toEqual([now - EPIC_ORDER_WINDOW_MS]);
  });

  it('drops orders later than now, so a clock set back cannot make a long wait', () => {
    expect(readRecentOrders([now + 1, now + EPIC_ORDER_WINDOW_MS, now], now)).toEqual([now]);
  });

  it('sorts ascending', () => {
    expect(readRecentOrders([now - 10, now - 30, now - 20], now)).toEqual([now - 30, now - 20, now - 10]);
  });
});

describe('epicClaimWait', () => {
  const S = 1_000;

  it('is no wait with no orders and no checkout', () => {
    expect(epicClaimWait({ orders: [], lastCheckoutEndedAt: null, now: 90 * S })).toEqual({ waitMs: 0, reason: null });
  });

  it('is no wait with 2 orders in the window', () => {
    expect(epicClaimWait({ orders: [0, 35 * S], lastCheckoutEndedAt: null, now: 90 * S })).toEqual({ waitMs: 0, reason: null });
  });

  it('waits until the third newest order leaves the window', () => {
    expect(epicClaimWait({ orders: [0, 35 * S, 70 * S], lastCheckoutEndedAt: null, now: 90 * S }))
        .toEqual({ waitMs: 210 * S, reason: 'window' });
  });

  it('counts only the newest 3 when more are in the window', () => {
    expect(epicClaimWait({ orders: [0, 10 * S, 35 * S, 70 * S], lastCheckoutEndedAt: null, now: 90 * S }))
        .toEqual({ waitMs: 220 * S, reason: 'window' });
  });

  // The oldest of three orders leaves the window at exactly 5 minutes.
  it('is no wait when the third newest order is exactly 5 minutes old', () => {
    expect(epicClaimWait({ orders: [100 * S, 350 * S, 390 * S], lastCheckoutEndedAt: null, now: 400 * S }))
        .toEqual({ waitMs: 0, reason: null });
  });

  it('is no wait for 3 orders spread over more than 5 minutes', () => {
    expect(epicClaimWait({ orders: [0, 100 * S, 301 * S], lastCheckoutEndedAt: null, now: 302 * S })).toEqual({ waitMs: 0, reason: null });
  });

  it('waits the rest of the spacing after a checkout', () => {
    expect(epicClaimWait({ orders: [], lastCheckoutEndedAt: 95 * S, now: 100 * S })).toEqual({ waitMs: 10 * S, reason: 'spacing' });
  });

  it('is no wait once the spacing has passed', () => {
    expect(epicClaimWait({ orders: [], lastCheckoutEndedAt: 80 * S, now: 100 * S })).toEqual({ waitMs: 0, reason: null });
  });

  it('never waits longer than the spacing after a checkout that ended later than now (the clock set back)', () => {
    expect(epicClaimWait({ orders: [], lastCheckoutEndedAt: 400 * S, now: 100 * S }))
        .toEqual({ waitMs: EPIC_CLAIM_SPACING_MS, reason: 'spacing' });
  });

  it('takes the longer of the two, with its reason', () => {
    const orders = [0, 35 * S, 70 * S];
    expect(epicClaimWait({ orders, lastCheckoutEndedAt: 89 * S, now: 90 * S })).toEqual({ waitMs: 210 * S, reason: 'window' });
    expect(epicClaimWait({ orders: [0, 35 * S, 280 * S], lastCheckoutEndedAt: 289 * S, now: 290 * S }))
        .toEqual({ waitMs: 14 * S, reason: 'spacing' });
  });
});

describe('describeEpicClaimWait', () => {
  const nothing = { slotWaitedMs: 0, windowWaitedMs: 0, sinceCheckoutMs: null, ordersInWindow: 0 };

  it('says no orders when nothing waited', () => {
    expect(describeEpicClaimWait(nothing)).toBe('0 orders in 5 min');
  });

  it('says a window wait as m:ss', () => {
    expect(describeEpicClaimWait({ ...nothing, windowWaitedMs: 220_000, ordersInWindow: 2 }))
        .toBe('waited 3:40 for the order window; 2 orders in 5 min');
    expect(describeEpicClaimWait({ ...nothing, windowWaitedMs: 59_000, ordersInWindow: 3 }))
        .toBe('waited 0:59 for the order window; 3 orders in 5 min');
  });

  // The gap since the checkout is what the reports tune, not how much of it was this wait.
  it('says how long after the last checkout it came, in whole seconds', () => {
    expect(describeEpicClaimWait({ ...nothing, sinceCheckoutMs: 15_000, ordersInWindow: 1 }))
        .toBe('15 s after the last checkout; 1 order in 5 min');
  });

  it("says a wait for another claim's tab apart from any checkout", () => {
    expect(describeEpicClaimWait({ ...nothing, slotWaitedMs: 3_000 })).toBe('waited 3 s for another Epic claim; 0 orders in 5 min');
  });

  it('says each wait in the order they came', () => {
    expect(describeEpicClaimWait({ slotWaitedMs: 30_000, windowWaitedMs: 0, sinceCheckoutMs: 15_000, ordersInWindow: 1 }))
        .toBe('waited 30 s for another Epic claim; 15 s after the last checkout; 1 order in 5 min');
    expect(describeEpicClaimWait({ slotWaitedMs: 9_000, windowWaitedMs: 204_000, sinceCheckoutMs: null, ordersInWindow: 3 }))
        .toBe('waited 9 s for another Epic claim; waited 3:24 for the order window; 3 orders in 5 min');
  });
});

describe('epicGapSinceCheckout', () => {
  const S = 1000;

  it('is the gap since a checkout that ended within the order window', () => {
    expect(epicGapSinceCheckout(60 * S, 100 * S)).toBe(40 * S);
    expect(epicGapSinceCheckout(0, 300 * S)).toBe(300 * S);
  });

  it('is nothing without a checkout, or for one that ended longer ago than the window', () => {
    expect(epicGapSinceCheckout(null, 100 * S)).toBeNull();
    expect(epicGapSinceCheckout(0, 301 * S)).toBeNull();
  });

  // A clock set back.
  it('is 0 for a checkout that ended later than now', () => {
    expect(epicGapSinceCheckout(200 * S, 100 * S)).toBe(0);
  });
});

describe('gateTurnWaitAt', () => {
  it('starts with nothing waited at the first ask', () => {
    expect(gateTurnWaitAt(undefined, 50_000)).toEqual({ slotMs: 0, windowMs: 0, answeredAt: 50_000, reason: null });
  });

  it('counts the time since the last answer for what that answer waited for', () => {
    const afterSlot = gateTurnWaitAt({ slotMs: 3_000, windowMs: 0, answeredAt: 10_000, reason: 'slot' }, 13_000);
    expect(afterSlot).toEqual({ slotMs: 6_000, windowMs: 0, answeredAt: 13_000, reason: 'slot' });

    const afterWindow = gateTurnWaitAt({ ...afterSlot, reason: 'window' }, 73_000);
    expect(afterWindow).toMatchObject({ slotMs: 6_000, windowMs: 60_000 });

    expect(gateTurnWaitAt({ ...afterWindow, reason: 'spacing' }, 88_000)).toMatchObject({ slotMs: 6_000, windowMs: 60_000 });
  });
});

describe('withWaitNote', () => {
  it('puts the wait note first, then the note', () => {
    expect(withWaitNote('wait', 'note', 400)).toBe('wait; note');
  });

  it('is the wait note alone without a note', () => {
    expect(withWaitNote('wait', undefined, 400)).toBe('wait');
  });

  it('cuts the start of a too long note, keeping the wait note whole and the note\'s end', () => {
    const note = Array.from({ length: 400 }, (_, i) => String.fromCharCode(97 + (i % 26))).join('');

    const result = withWaitNote('waited 3:40 for the order window; 2 orders in 5 min', note, 400);

    expect(result).toHaveLength(400);
    expect(result.startsWith('waited 3:40 for the order window; 2 orders in 5 min; …')).toBe(true);
    expect(result.endsWith(note.slice(-20))).toBe(true);
  });

  it('keeps a note that just fits whole, and cuts one a character longer', () => {
    const fits = 'a'.repeat(14);

    expect(withWaitNote('wait', fits, 20)).toBe(`wait; ${fits}`);
    expect(withWaitNote('wait', `${fits}b`, 20)).toBe(`wait; …${'a'.repeat(12)}b`);
    expect(withWaitNote('wait', `${fits}b`, 20)).toHaveLength(20);
  });
});

describe('waitForTabToClose', () => {
  it('returns at once for a tab that is already gone', async () => {
    const time = virtualTime();

    expect(await waitForTabToClose(async () => false, time.sleep)).toBe('closed');
    expect(time.now()).toBe(0);
  });

  it('returns soon after the tab closes', async () => {
    const time = virtualTime();

    const outcome = await waitForTabToClose(async () => time.now() < 20_000, time.sleep);

    expect(outcome).toBe('closed');
    expect(time.now()).toBeGreaterThanOrEqual(20_000);
    expect(time.now()).toBeLessThan(20_000 + KEEP_ALIVE_INTERVAL_MS);
  });

  it('gives up on a tab still open after 15 minutes', async () => {
    const time = virtualTime();

    expect(await waitForTabToClose(async () => true, time.sleep)).toBe('timed out');
    expect(time.now()).toBe(15 * 60_000);
  });

  it('takes a shorter cap', async () => {
    const time = virtualTime();

    expect(await waitForTabToClose(async () => true, time.sleep, 10_000, 4_000)).toBe('timed out');
    expect(time.now()).toBe(10_000);
  });

  it('asks for the tab at least every 10 seconds, to the end', async () => {
    const time = virtualTime();

    await waitForTabToClose(async () => { time.recordApiCall(); return true; }, time.sleep);

    expect(time.apiCalls[0]).toBe(0);
    expect(longestGap(time.apiCalls)).toBeLessThanOrEqual(MAX_API_GAP_MS);
    expect(time.now() - time.apiCalls.at(-1)!).toBeLessThanOrEqual(MAX_API_GAP_MS);
  });
});

describe('pauseWithKeepAlive', () => {
  it('sleeps the whole pause', async () => {
    const time = virtualTime();

    await pauseWithKeepAlive(45_500, async () => {}, time.sleep);

    expect(time.now()).toBe(45_500);
  });

  it('calls the extension API at least every 10 seconds, from the start to the end', async () => {
    const time = virtualTime();

    await pauseWithKeepAlive(90_000, async () => time.recordApiCall(), time.sleep);

    expect(time.apiCalls[0]).toBe(0);
    expect(longestGap(time.apiCalls)).toBeLessThanOrEqual(MAX_API_GAP_MS);
    expect(time.now() - time.apiCalls.at(-1)!).toBeLessThanOrEqual(MAX_API_GAP_MS);
  });

  it('does nothing for no pause', async () => {
    const time = virtualTime();

    await pauseWithKeepAlive(0, async () => time.recordApiCall(), time.sleep);

    expect(time.now()).toBe(0);
    expect(time.apiCalls).toEqual([]);
  });
});
