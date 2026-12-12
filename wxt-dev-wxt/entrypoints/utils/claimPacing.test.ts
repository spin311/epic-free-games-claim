// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EPIC_PACING_STATE,
  EPIC_CLAIM_PAUSE_MAX_MS,
  EPIC_CLAIM_PAUSE_MIN_MS,
  EPIC_CLAIM_TAB_MAX_WAIT_MS,
  EPIC_MAX_BACKOFF_LEVEL,
  EPIC_RATE_LIMIT_BASE_COOLDOWN_MS,
  EPIC_RATE_LIMIT_MAX_COOLDOWN_MS,
  KEEP_ALIVE_INTERVAL_MS,
  adaptiveEpicPauseMs,
  isEpicInCooldown,
  pauseWithKeepAlive,
  randomEpicPauseMs,
  readEpicPacingState,
  recordEpicOutcome,
  waitForTabToClose,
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
  it('pause 30 to 90 seconds between claims, give a tab 12 minutes, and keep the worker awake well within 30 s', () => {
    expect(EPIC_CLAIM_PAUSE_MIN_MS).toBe(30_000);
    expect(EPIC_CLAIM_PAUSE_MAX_MS).toBe(90_000);
    expect(EPIC_CLAIM_TAB_MAX_WAIT_MS).toBe(12 * 60_000);
    expect(KEEP_ALIVE_INTERVAL_MS).toBeLessThanOrEqual(MAX_API_GAP_MS);
  });
});

describe('randomEpicPauseMs', () => {
  it('is 30 seconds at the bottom of the range and 90 at the top', () => {
    expect(randomEpicPauseMs(() => 0)).toBe(30_000);
    expect(randomEpicPauseMs(() => 0.999_999_9)).toBe(90_000);
  });

  it('stays within 30 to 90 seconds', () => {
    const pauses = Array.from({ length: 500 }, () => randomEpicPauseMs());
    expect(Math.min(...pauses)).toBeGreaterThanOrEqual(30_000);
    expect(Math.max(...pauses)).toBeLessThanOrEqual(90_000);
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

  it('gives up on a tab still open after 12 minutes', async () => {
    const time = virtualTime();

    expect(await waitForTabToClose(async () => true, time.sleep)).toBe('timed out');
    expect(time.now()).toBe(12 * 60_000);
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

describe('adaptive Epic pacing and rate-limit cooldown', () => {
  it('reads malformed storage safely into defaults', () => {
    expect(readEpicPacingState(null)).toEqual(DEFAULT_EPIC_PACING_STATE);
    expect(readEpicPacingState({ backoffLevel: 99, cooldownUntil: 'bad', rateLimitStreak: -4 })).toEqual({
      backoffLevel: EPIC_MAX_BACKOFF_LEVEL,
      cooldownUntil: null,
      rateLimitStreak: 0,
    });
  });

  it('scales the pause by (1 + backoffLevel)', () => {
    expect(adaptiveEpicPauseMs({ ...DEFAULT_EPIC_PACING_STATE, backoffLevel: 0 }, () => 0)).toBe(30_000);
    expect(adaptiveEpicPauseMs({ ...DEFAULT_EPIC_PACING_STATE, backoffLevel: 1 }, () => 0)).toBe(60_000);
    expect(adaptiveEpicPauseMs({ ...DEFAULT_EPIC_PACING_STATE, backoffLevel: 2 }, () => 0.999_999_9)).toBe(270_000);
    expect(adaptiveEpicPauseMs({ ...DEFAULT_EPIC_PACING_STATE, backoffLevel: 3 }, () => 0)).toBe(120_000);
  });

  it('increases backoff on captcha and steps down on claim', () => {
    const afterCaptcha = recordEpicOutcome(DEFAULT_EPIC_PACING_STATE, 'captcha');
    expect(afterCaptcha.backoffLevel).toBe(1);
    const capped = recordEpicOutcome({ ...DEFAULT_EPIC_PACING_STATE, backoffLevel: EPIC_MAX_BACKOFF_LEVEL }, 'captcha');
    expect(capped.backoffLevel).toBe(EPIC_MAX_BACKOFF_LEVEL);

    const afterClaim = recordEpicOutcome(capped, 'claimed');
    expect(afterClaim.backoffLevel).toBe(EPIC_MAX_BACKOFF_LEVEL - 1);
    expect(afterClaim.cooldownUntil).toBeNull();
    expect(afterClaim.rateLimitStreak).toBe(0);
  });

  it('sets exponential cooldown on rate limits and checks isEpicInCooldown', () => {
    const now = 1_000_000;
    const first = recordEpicOutcome(DEFAULT_EPIC_PACING_STATE, 'rateLimited', now);
    expect(first.backoffLevel).toBe(EPIC_MAX_BACKOFF_LEVEL);
    expect(first.rateLimitStreak).toBe(1);
    expect(first.cooldownUntil).toBe(now + EPIC_RATE_LIMIT_BASE_COOLDOWN_MS);
    expect(isEpicInCooldown(first, now + 1000)).toBe(true);
    expect(isEpicInCooldown(first, now + EPIC_RATE_LIMIT_BASE_COOLDOWN_MS)).toBe(false);

    const second = recordEpicOutcome(first, 'rateLimited', now);
    expect(second.rateLimitStreak).toBe(2);
    expect(second.cooldownUntil).toBe(now + EPIC_RATE_LIMIT_BASE_COOLDOWN_MS * 2);

    const capped = recordEpicOutcome({ backoffLevel: 3, cooldownUntil: null, rateLimitStreak: 10 }, 'rateLimited', now);
    expect(capped.cooldownUntil).toBe(now + EPIC_RATE_LIMIT_MAX_COOLDOWN_MS);
  });
});
