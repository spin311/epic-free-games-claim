// Several Epic checkouts at once in background tabs met an hCaptcha on nearly every claim, so tabs
// open one at a time with a pause between (hCaptcha is risk-based).

// Every claim tab closes itself at the end: a captcha or gate after its 10-minute wait, a looping
// Cloudflare check after 10 minutes. The rest is for the checkout around them.
export const EPIC_CLAIM_TAB_MAX_WAIT_MS = 12 * 60_000;

export const EPIC_CLAIM_PAUSE_MIN_MS = 30_000;
export const EPIC_CLAIM_PAUSE_MAX_MS = 90_000;

// Chrome ends an MV3 service worker after about 30 s without an event or extension API call (a
// pending timer doesn't count), so long waits make a cheap API call at least this often.
export const KEEP_ALIVE_INTERVAL_MS = 3_000;

export const CLAIM_TAB_SPACING_MS = 3_000;

export type Sleep = (ms: number) => Promise<unknown>;

export type TabWaitOutcome = "closed" | "timed out";

export function randomEpicPauseMs(random: () => number = Math.random): number {
  const span = EPIC_CLAIM_PAUSE_MAX_MS - EPIC_CLAIM_PAUSE_MIN_MS;
  return EPIC_CLAIM_PAUSE_MIN_MS + Math.floor(random() * (span + 1));
}

// `isTabOpen` must be an extension API call (tabs.get): it also keeps Chrome's worker awake. Time
// is the sum of the sleeps, so a stand-in sleep (tests) can't spin on it.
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
