export function areDatesDifferent(date1: string, date2: string): boolean {
  return !!date1 && new Date(date1).toDateString() !== new Date(date2).toDateString();
}

// Once Daily: due on a new calendar day, and with an hour chosen (0-23, local
// time), only from that hour on. A browser closed at that hour claims on the
// first check after it, the same day.
export function isDailyClaimDue(lastOpened: string, now: Date, claimHour: number | null): boolean {
  if (!areDatesDifferent(lastOpened, now.toISOString())) return false;
  return claimHour === null || now.getHours() >= claimHour;
}

export function nextHourStart(now: Date): Date {
  const next = new Date(now);
  next.setHours(now.getHours() + 1, 0, 0, 0);
  return next;
}

export function didEnoughTimePass(lastOpened: string, requiredMinutes: number): boolean {
  const lastDate = new Date(lastOpened);
  const now = new Date();
  const minutesElapsed = (now.getTime() - lastDate.getTime()) / (1000 * 60);
  return minutesElapsed >= requiredMinutes;
}

// `active` defaults to enabled (see AutoClaimSwitch's useStorage default) — unset
// storage (nothing persisted yet, e.g. before the popup has ever rendered)
// must read as active, not inactive. The same asymmetric-default class of bug
// already fixed for the platform toggles in resolvePlatformToggles: without
// this, a fresh install's alarm never gets created and its first scheduled
// check never runs, since nothing writes `active` to storage until AutoClaimSwitch
// itself mounts.
export function isActive(active: unknown): boolean {
  return active !== false;
}

// Confirmed (against Prime Gaming's own reference scraper and third-party
// lineup trackers): new titles land almost exclusively on Thursdays — a larger
// batch on the month's first Thursday, then a weekly trickle — with only rare
// off-cycle bonus adds. These gates apply only to the claims-page fallback
// (see checkPrimeGaming): opening a real tab on every claimFrequency tick
// (which can be as often as hourly) finds nothing new on 5 of 7 days, while
// the normal background lookup opens no tab and isn't gated. Restricting the
// fallback to Thu/Fri (a
// one-day buffer for late/timezone drops) cuts that overhead without missing
// drops; the interval catch-up guarantees an off-cycle title or a missed
// Thu/Fri window is never more than PRIME_GAMING_MAX_CHECK_INTERVAL_DAYS stale.
export const PRIME_GAMING_CHECK_DAYS_OF_WEEK = [4, 5]; // Date#getDay(): Thu, Fri
export const PRIME_GAMING_MAX_CHECK_INTERVAL_DAYS = 6;

export function shouldCheckPrimeGamingToday(lastCheck: string | null, now: Date): boolean {
  if (!lastCheck) return true;
  if (!areDatesDifferent(lastCheck, now.toISOString())) return false;

  const daysSinceLastCheck = (now.getTime() - new Date(lastCheck).getTime()) / (24 * 60 * 60 * 1000);
  if (daysSinceLastCheck >= PRIME_GAMING_MAX_CHECK_INTERVAL_DAYS) return true;

  return PRIME_GAMING_CHECK_DAYS_OF_WEEK.includes(now.getDay());
}

// The background's alarms: the recurring check, and the one-off retry after
// a run that found no store reachable. Also read by problem reports.
export const ALARM_NAME = "checkFreeGames";
export const OFFLINE_RETRY_ALARM = "retryAfterOffline";

// Stored as 0-23, or null for "any time".
export function readClaimHour(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 23 ? value : null;
}

// A fresh install waits before its first automatic claim, so the user can log in
// to the stores first. The wait lasts until firstClaimAt, or until any run
// stamps lastOpened (e.g. "Claim now").
export const FIRST_CLAIM_ALARM = "firstClaim";
export const FIRST_CLAIM_DELAY_MINUTES = 30;
export const FIRST_CLAIM_AT_KEY = "firstClaimAt";

export function firstClaimTime(installedAt: Date): string {
  return new Date(installedAt.getTime() + FIRST_CLAIM_DELAY_MINUTES * 60 * 1000).toISOString();
}

// Storage values are untyped: anything that is not a parseable date string
// means no wait, so a corrupt value can never block claiming.
export function isFirstClaimWaiting(lastOpened: unknown, firstClaimAt: unknown, now: Date): boolean {
  if (lastOpened) return false;
  if (typeof firstClaimAt !== "string") return false;
  const at = new Date(firstClaimAt).getTime();
  return !Number.isNaN(at) && now.getTime() < at;
}
