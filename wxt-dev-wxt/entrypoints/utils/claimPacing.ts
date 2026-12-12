// Epic's claim tabs open one at a time (see the background's claimGames).
// Several checkouts at once in background tabs met an hCaptcha on nearly every
// claim; whether one at a time, with a pause between, asks for fewer is an
// experiment (hCaptcha is risk-based).

// How long an Epic claim tab is waited for. Every one closes itself at the
// end (see epicClaimEnd.ts), an unsolved captcha or Epic gate after its
// 10-minute wait, a Cloudflare check that keeps reloading after 10 minutes
// (claimResume.ts); the rest is for the checkout around them.
export const EPIC_CLAIM_TAB_MAX_WAIT_MS = 12 * 60_000;

// Between one Epic claim tab closing and the next one opening: a random time
// in this range.
export const EPIC_CLAIM_PAUSE_MIN_MS = 30_000;
export const EPIC_CLAIM_PAUSE_MAX_MS = 90_000;

// Chrome ends an MV3 service worker after about 30 s without an event or an
// extension API call; a pending timer doesn't count. Every long wait makes a
// cheap API call at least this often, or the run would end in the middle.
export const KEEP_ALIVE_INTERVAL_MS = 3_000;

// Other stores' claim tabs open this far apart and aren't waited for.
export const CLAIM_TAB_SPACING_MS = 3_000;

// Adaptive pacing: when Epic shows a captcha or rate limit, scale the pause
// between tabs and enter a cooldown on rate limits so we don't deepen a block.
export const EPIC_PACING_KEY = "epicPacing";
export const EPIC_MAX_BACKOFF_LEVEL = 3;
export const EPIC_RATE_LIMIT_BASE_COOLDOWN_MS = 2 * 60 * 60_000;
export const EPIC_RATE_LIMIT_MAX_COOLDOWN_MS = 12 * 60 * 60_000;

export type EpicPacingOutcome = "claimed" | "captcha" | "rateLimited";

export interface EpicPacingState {
  backoffLevel: number;
  cooldownUntil: number | null;
  rateLimitStreak: number;
}

export const DEFAULT_EPIC_PACING_STATE: EpicPacingState = {
  backoffLevel: 0,
  cooldownUntil: null,
  rateLimitStreak: 0,
};

export function readEpicPacingState(stored: unknown): EpicPacingState {
  if (!stored || typeof stored !== "object") return { ...DEFAULT_EPIC_PACING_STATE };
  const record = stored as Record<string, unknown>;
  const backoffLevel = typeof record.backoffLevel === "number" && Number.isFinite(record.backoffLevel)
    ? Math.max(0, Math.min(EPIC_MAX_BACKOFF_LEVEL, Math.floor(record.backoffLevel)))
    : 0;
  const cooldownUntil = typeof record.cooldownUntil === "number" && Number.isFinite(record.cooldownUntil)
    ? record.cooldownUntil
    : null;
  const rateLimitStreak = typeof record.rateLimitStreak === "number" && Number.isFinite(record.rateLimitStreak)
    ? Math.max(0, Math.floor(record.rateLimitStreak))
    : 0;
  return { backoffLevel, cooldownUntil, rateLimitStreak };
}

/**
 * Scales the random Epic inter-claim pause by `(1 + backoffLevel)`.
 * At backoffLevel 0 this matches `randomEpicPauseMs` (30–90 s); at max level (3)
 * it scales to 120–360 s.
 */
export function adaptiveEpicPauseMs(
  state: EpicPacingState,
  random: () => number = Math.random,
): number {
  const multiplier = 1 + Math.max(0, Math.min(state.backoffLevel, EPIC_MAX_BACKOFF_LEVEL));
  return randomEpicPauseMs(random) * multiplier;
}

export function isEpicInCooldown(state: EpicPacingState, nowMs: number = Date.now()): boolean {
  return state.cooldownUntil !== null && nowMs < state.cooldownUntil;
}

/**
 * Computes the next adaptive pacing state after an Epic claim attempt.
 */
export function recordEpicOutcome(
  state: EpicPacingState,
  outcome: EpicPacingOutcome,
  nowMs: number = Date.now(),
): EpicPacingState {
  if (outcome === "claimed") {
    return {
      backoffLevel: Math.max(0, state.backoffLevel - 1),
      cooldownUntil: null,
      rateLimitStreak: 0,
    };
  }
  if (outcome === "captcha") {
    return {
      ...state,
      backoffLevel: Math.min(EPIC_MAX_BACKOFF_LEVEL, state.backoffLevel + 1),
    };
  }
  const streak = state.rateLimitStreak + 1;
  const cooldownMs = Math.min(
    EPIC_RATE_LIMIT_BASE_COOLDOWN_MS * (2 ** (streak - 1)),
    EPIC_RATE_LIMIT_MAX_COOLDOWN_MS,
  );
  return {
    backoffLevel: EPIC_MAX_BACKOFF_LEVEL,
    cooldownUntil: nowMs + cooldownMs,
    rateLimitStreak: streak,
  };
}

export type Sleep = (ms: number) => Promise<unknown>;

export type TabWaitOutcome = "closed" | "timed out";

// `random` is Math.random's contract: [0, 1).
export function randomEpicPauseMs(random: () => number = Math.random): number {
  const span = EPIC_CLAIM_PAUSE_MAX_MS - EPIC_CLAIM_PAUSE_MIN_MS;
  return EPIC_CLAIM_PAUSE_MIN_MS + Math.floor(random() * (span + 1));
}

// Asks `isTabOpen` every `pollMs` until it says no, or `maxWaitMs` has passed.
// `isTabOpen` must be an extension API call (tabs.get): it is also what keeps
// Chrome's worker awake meanwhile. Time is the sum of the sleeps, not the
// clock's, so a stand-in sleep (tests) can't spin on it.
export async function waitForTabToClose(
    isTabOpen: () => Promise<boolean>,
    sleep: Sleep,
    maxWaitMs: number = EPIC_CLAIM_TAB_MAX_WAIT_MS,
    pollMs: number = KEEP_ALIVE_INTERVAL_MS,
): Promise<TabWaitOutcome> {
  let waited = 0;
  while (await isTabOpen()) {
    if (waited >= maxWaitMs) return "timed out";
    const step = Math.min(pollMs, maxWaitMs - waited);
    await sleep(step);
    waited += step;
  }
  return "closed";
}

// Sleeps `ms` in steps of at most `stepMs`, with `keepAlive` (an extension API
// call) before each step.
export async function pauseWithKeepAlive(
    ms: number,
    keepAlive: () => Promise<unknown>,
    sleep: Sleep,
    stepMs: number = KEEP_ALIVE_INTERVAL_MS,
): Promise<void> {
  for (let left = ms; left > 0;) {
    await keepAlive();
    const step = Math.min(stepMs, left);
    await sleep(step);
    left -= step;
  }
}
