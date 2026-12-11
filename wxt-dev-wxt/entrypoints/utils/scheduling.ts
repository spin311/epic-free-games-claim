export function areDatesDifferent(date1: string, date2: string): boolean {
  return !!date1 && new Date(date1).toDateString() !== new Date(date2).toDateString();
}

// With an hour chosen (0-23, local time), only from that hour on. A browser closed at that hour
// claims on the first check after it.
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

// Unset storage (nothing is stored until the user flips the switch) must read as active, or a
// fresh install's alarm is never created.
export function isActive(active: unknown): boolean {
  return active !== false;
}

// New Prime titles land almost only on Thursdays. These gates apply only to the claims-page
// fallback, which opens a real tab: checking it every tick finds nothing on 5 of 7 days. Friday is
// a buffer for late drops; the interval catch-up bounds staleness for off-cycle adds.
export const PRIME_GAMING_CHECK_DAYS_OF_WEEK = [4, 5]; // Date#getDay(): Thu, Fri
export const PRIME_GAMING_MAX_CHECK_INTERVAL_DAYS = 6;

export function shouldCheckPrimeGamingToday(lastCheck: string | null, now: Date): boolean {
  if (!lastCheck) return true;
  if (!areDatesDifferent(lastCheck, now.toISOString())) return false;

  const daysSinceLastCheck = (now.getTime() - new Date(lastCheck).getTime()) / (24 * 60 * 60 * 1000);
  if (daysSinceLastCheck >= PRIME_GAMING_MAX_CHECK_INTERVAL_DAYS) return true;

  return PRIME_GAMING_CHECK_DAYS_OF_WEEK.includes(now.getDay());
}

export const ALARM_NAME = "checkFreeGames";
export const OFFLINE_RETRY_ALARM = "retryAfterOffline";

export function readClaimHour(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 23 ? value : null;
}

// A fresh install waits so the user can log in to the stores first, until firstClaimAt or until
// any run stamps lastOpened.
export const FIRST_CLAIM_ALARM = "firstClaim";
export const FIRST_CLAIM_DELAY_MINUTES = 30;
export const FIRST_CLAIM_AT_KEY = "firstClaimAt";

export function firstClaimTime(installedAt: Date): string {
  return new Date(installedAt.getTime() + FIRST_CLAIM_DELAY_MINUTES * 60 * 1000).toISOString();
}

// Storage is untyped: anything but a parseable date means no wait, so a corrupt value never blocks.
export function isFirstClaimWaiting(lastOpened: unknown, firstClaimAt: unknown, now: Date): boolean {
  if (lastOpened) return false;
  if (typeof firstClaimAt !== "string") return false;
  const at = new Date(firstClaimAt).getTime();
  return !Number.isNaN(at) && now.getTime() < at;
}
