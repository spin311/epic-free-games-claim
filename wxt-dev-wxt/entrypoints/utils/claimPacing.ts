// Epic's claim tabs open one at a time. hCaptcha followed the number of recent orders, not the gap between
// claims (report data, Dec 2026), so Epic orders are paced: 3 in any 5 minutes, 15 s between checkouts.
export const EPIC_CLAIM_SPACING_MS = 15_000;
export const EPIC_ORDER_WINDOW_MS = 300_000;
export const EPIC_ORDERS_PER_WINDOW = 3;
export const EPIC_RECENT_ORDERS_KEY = "epicRecentOrders";

// A claim tab closes itself after at most 10 minutes of captcha or Cloudflare check; the rest is for
// the checkout around them (2 minutes, more after each click) and a page reloaded for its buy button (about 65 s
// more before "Get"): about 14 minutes. Every step at its slowest can take 17, and then only the next game starts beside it.
export const EPIC_CLAIM_TAB_MAX_WAIT_MS = 15 * 60_000;

// Chrome ends an MV3 worker after ~30 s without an event or extension API call (a pending timer
// doesn't count), so every long wait makes a cheap API call at least this often.
export const KEEP_ALIVE_INTERVAL_MS = 3_000;

// Other stores' claim tabs open this far apart and aren't waited for.
export const CLAIM_TAB_SPACING_MS = 3_000;

// A gate tab the user got past asks the background for its turn before "Get": again after at most the poll,
// and for at most the wait, after which it clicks anyway.
export const CHECKOUT_TURN_POLL_MAX_MS = 15_000;
export const CHECKOUT_TURN_MAX_WAIT_MS = 15 * 60_000;
// A tab at a gate tells the background again this often: no claim waits for it, so this keeps Chrome's worker up,
// and a restarted worker learns the gate tabs again.
export const GATE_HEARTBEAT_MS = 20_000;

export type Sleep = (ms: number) => Promise<unknown>;

// "released": the tab waits for the user at a gate, and asks for its turn itself.
export type TabWaitOutcome = "closed" | "timed out" | "released";

export type EpicWaitReason = "window" | "spacing";

// A gate tab's wait for its turn so far.
export interface GateTurnWait {
  slotMs: number;
  windowMs: number;
  // The last answer's time and what it waited for: the time from it to the next ask counts for that.
  answeredAt: number;
  reason: "slot" | EpicWaitReason | null;
}

// The spacing's part is told by the gap since the last checkout, not as a wait.
export function gateTurnWaitAt(previous: GateTurnWait | undefined, now: number): GateTurnWait {
  if (!previous) return { slotMs: 0, windowMs: 0, answeredAt: now, reason: null };
  const sinceAnswer = Math.max(0, now - previous.answeredAt);
  return {
    slotMs: previous.slotMs + (previous.reason === "slot" ? sinceAnswer : 0),
    windowMs: previous.windowMs + (previous.reason === "window" ? sinceAnswer : 0),
    answeredAt: now,
    reason: previous.reason,
  };
}

// Times after `now` are dropped, so a clock set back can't make a wait longer than the window.
export function readRecentOrders(value: unknown, now: number): number[] {
  if (!Array.isArray(value)) return [];
  return value
      .filter((time): time is number => typeof time === "number" && Number.isFinite(time))
      .filter((time) => time <= now && time >= now - EPIC_ORDER_WINDOW_MS)
      .sort((a, b) => a - b);
}

// Capped at the spacing, so a clock set back after a checkout can't make a long wait.
export function epicClaimWait(input: {
  orders: readonly number[];
  lastCheckoutEndedAt: number | null;
  now: number;
}): { waitMs: number; reason: EpicWaitReason | null } {
  const { orders, lastCheckoutEndedAt, now } = input;
  const spacingMs = lastCheckoutEndedAt === null
    ? 0
    : Math.min(EPIC_CLAIM_SPACING_MS, lastCheckoutEndedAt + EPIC_CLAIM_SPACING_MS - now);
  const windowMs = orders.length >= EPIC_ORDERS_PER_WINDOW
    ? orders[orders.length - EPIC_ORDERS_PER_WINDOW] + EPIC_ORDER_WINDOW_MS - now
    : 0;
  if (windowMs <= 0 && spacingMs <= 0) return { waitMs: 0, reason: null };
  return windowMs >= spacingMs ? { waitMs: windowMs, reason: "window" } : { waitMs: spacingMs, reason: "spacing" };
}

// The reports tune the spacing from this gap, so it is given whenever the last checkout ended within the window,
// with or without a wait.
export function epicGapSinceCheckout(lastCheckoutEndedAt: number | null, now: number): number | null {
  if (lastCheckoutEndedAt === null || now - lastCheckoutEndedAt > EPIC_ORDER_WINDOW_MS) return null;
  return Math.max(0, now - lastCheckoutEndedAt);
}

export function describeEpicClaimWait(input: {
  slotWaitedMs: number;
  windowWaitedMs: number;
  sinceCheckoutMs: number | null;
  ordersInWindow: number;
}): string {
  const { slotWaitedMs, windowWaitedMs, sinceCheckoutMs, ordersInWindow } = input;
  const seconds = (ms: number) => Math.round(ms / 1000);
  const clock = (ms: number) => `${Math.floor(seconds(ms) / 60)}:${String(seconds(ms) % 60).padStart(2, "0")}`;
  return [
    slotWaitedMs > 0 ? `waited ${seconds(slotWaitedMs)} s for another Epic claim` : null,
    windowWaitedMs > 0 ? `waited ${clock(windowWaitedMs)} for the order window` : null,
    sinceCheckoutMs !== null ? `${seconds(sinceCheckoutMs)} s after the last checkout` : null,
    `${ordersInWindow} ${ordersInWindow === 1 ? "order" : "orders"} in ${EPIC_ORDER_WINDOW_MS / 60_000} min`,
  ].filter((part) => part !== null).join("; ");
}

// A checkout note's oldest steps matter least, so its start gives way when the text is too long.
export function withWaitNote(waitNote: string, note: string | undefined, maxLength: number): string {
  if (!note) return waitNote;
  const prefix = `${waitNote}; `;
  const room = maxLength - prefix.length;
  if (note.length <= room) return prefix + note;
  return prefix + "…" + note.slice(note.length - Math.max(0, room - 1));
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
