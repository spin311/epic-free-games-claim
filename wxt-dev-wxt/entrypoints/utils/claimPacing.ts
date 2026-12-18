// Epic's claim tabs open one at a time, with a pause between: several checkouts at once met an
// hCaptcha on nearly every claim. hCaptcha is risk-based, so whether this helps is an experiment.

// A claim tab closes itself after at most 10 minutes of captcha, gate or Cloudflare check; the rest is for
// the checkout around them (2 minutes, more after each click) and a page reloaded for its buy button (about 65 s
// more before "Get"): about 13.5 minutes, so a slow page load still fits.
export const EPIC_CLAIM_TAB_MAX_WAIT_MS = 15 * 60_000;

// The random pause between one Epic claim tab closing and the next one opening.
export const EPIC_CLAIM_PAUSE_MIN_MS = 30_000;
export const EPIC_CLAIM_PAUSE_MAX_MS = 90_000;

// Chrome ends an MV3 worker after ~30 s without an event or extension API call (a pending timer
// doesn't count), so every long wait makes a cheap API call at least this often.
export const KEEP_ALIVE_INTERVAL_MS = 3_000;

// Other stores' claim tabs open this far apart and aren't waited for.
export const CLAIM_TAB_SPACING_MS = 3_000;

export type Sleep = (ms: number) => Promise<unknown>;

export type TabWaitOutcome = "closed" | "timed out";

// `random` is Math.random's contract: [0, 1).
export function randomEpicPauseMs(random: () => number = Math.random): number {
  const span = EPIC_CLAIM_PAUSE_MAX_MS - EPIC_CLAIM_PAUSE_MIN_MS;
  return EPIC_CLAIM_PAUSE_MIN_MS + Math.floor(random() * (span + 1));
}

// `isTabOpen` must be an extension API call (tabs.get): it also keeps Chrome's worker awake.
// Time is the sum of the sleeps, not the clock's, so a stand-in sleep in tests can't spin on it.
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

// `keepAlive` must be an extension API call, for the same reason.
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
