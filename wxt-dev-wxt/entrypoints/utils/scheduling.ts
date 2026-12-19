import { ClaimFrequency, ClaimFrequencyMinutes } from "@/entrypoints/enums/claimFrequency.ts";
import type { FreeGame } from "@/entrypoints/types/freeGame.ts";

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

// The alarm fires seconds short of its period, so an exact comparison skipped about one check in three (#384).
export const PERIODIC_CHECK_SLACK_MINUTES = 5;

export interface CheckSchedule {
  frequency: ClaimFrequency;
  claimHour: number | null;
}

export function isScheduleDue(schedule: CheckSchedule, lastOpened: string, now: Date): boolean {
  switch (schedule.frequency) {
    case ClaimFrequency.DAILY:
      return isDailyClaimDue(lastOpened, now, schedule.claimHour);
    case ClaimFrequency.BROWSER_START:
      return areDatesDifferent(lastOpened, now.toISOString());
    default: {
      const minutesElapsed = (now.getTime() - new Date(lastOpened).getTime()) / (1000 * 60);
      return minutesElapsed >= ClaimFrequencyMinutes[schedule.frequency] - PERIODIC_CHECK_SLACK_MINUTES;
    }
  }
}

export const EPIC_UNLOCK_ALARM = "epicUnlock";
export const UNLOCK_CHECK_DELAY_MS = 60_000;
export const UNLOCK_CHECK_SPREAD_MS = 5 * 60_000;
export const UNLOCK_LAG_RETRY_MS = 15 * 60_000;
export const UNLOCK_LAG_LIMIT_MS = 60 * 60_000;

// A missing start is stored as 1970, so it never reads as a recent unlock.
function startTime(game: FreeGame): number | null {
  const time = game.startDate ? Date.parse(game.startDate) : NaN;
  return Number.isNaN(time) || time <= 0 ? null : time;
}

export function hasEpicGameUnlockedSince(futureGames: readonly FreeGame[], lastOpened: string, now: Date): boolean {
  const since = new Date(lastOpened).getTime();
  return futureGames.some((game) => {
    const start = startTime(game);
    return start !== null && start > since && start + UNLOCK_CHECK_DELAY_MS <= now.getTime();
  });
}

// The spread keeps every browser from asking Epic in the same minute when a game unlocks.
export function nextUnlockCheckAt(
  futureGames: readonly FreeGame[],
  now: Date,
  random: () => number = Math.random,
): number | null {
  const times = futureGames.flatMap((game) => {
    const start = startTime(game);
    if (start === null) return [];
    if (start + UNLOCK_CHECK_DELAY_MS > now.getTime()) return [start + UNLOCK_CHECK_DELAY_MS + random() * UNLOCK_CHECK_SPREAD_MS];
    // Still listed as upcoming after its start: the feed lags, so ask again for a while.
    return now.getTime() - start < UNLOCK_LAG_LIMIT_MS ? [now.getTime() + UNLOCK_LAG_RETRY_MS] : [];
  });
  return times.length > 0 ? Math.min(...times) : null;
}

export function isEpicUnlockWindowOpen(futureGames: readonly FreeGame[], now: Date): boolean {
  return futureGames.some((game) => {
    const start = startTime(game);
    return start !== null && start + UNLOCK_CHECK_DELAY_MS <= now.getTime() && now.getTime() < start + UNLOCK_LAG_LIMIT_MS;
  });
}

export function isCheckDue(
  schedule: CheckSchedule,
  lastOpened: string,
  now: Date,
  futureGames: readonly FreeGame[],
): boolean {
  return isScheduleDue(schedule, lastOpened, now) || hasEpicGameUnlockedSince(futureGames, lastOpened, now);
}

// Nothing is stored until the user flips the switch, so unset must read as active: otherwise a fresh
// install's alarm is never created and its first scheduled check never runs.
export function isActive(active: unknown): boolean {
  return active !== false;
}

// Prime Gaming adds titles almost only on Thursdays, so the claims-page fallback (a real tab, up to
// hourly) runs Thu/Fri only (Friday for late drops); the interval catch-up covers off-cycle adds.
export const PRIME_GAMING_CHECK_DAYS_OF_WEEK = [4, 5]; // Date#getDay(): Thu, Fri
export const PRIME_GAMING_MAX_CHECK_INTERVAL_DAYS = 6;

export function shouldCheckPrimeGamingToday(lastCheck: string | null, now: Date): boolean {
  if (!lastCheck) return true;
  if (!areDatesDifferent(lastCheck, now.toISOString())) return false;

  const daysSinceLastCheck = (now.getTime() - new Date(lastCheck).getTime()) / (24 * 60 * 60 * 1000);
  if (daysSinceLastCheck >= PRIME_GAMING_MAX_CHECK_INTERVAL_DAYS) return true;

  return PRIME_GAMING_CHECK_DAYS_OF_WEEK.includes(now.getDay());
}

// The recurring check, and the one-off retry after a run that reached no store. Problem reports read them too.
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

export type NextCheck = { kind: "at"; at: Date } | { kind: "browserStart" };

export interface NextCheckInput {
  active: unknown;
  frequency: ClaimFrequency;
  claimHour: number | null;
  lastOpened: string | null;
  firstClaimAt: unknown;
  alarms: readonly { name: string; scheduledTime: number; periodInMinutes?: number }[];
  now: Date;
}

const NEXT_CHECK_LOOKAHEAD_MS = 8 * 24 * 60 * 60 * 1000;

// Works out the next check the way the background decides it: a firing of the schedule's alarm only
// checks when the schedule is due then, and an unlock or offline-retry alarm checks at once.
export function nextCheck(input: NextCheckInput): NextCheck | null {
  const { frequency, claimHour, lastOpened, alarms, now } = input;
  if (!isActive(input.active)) return null;
  if (isFirstClaimWaiting(lastOpened, input.firstClaimAt, now)) return { kind: "at", at: new Date(input.firstClaimAt as string) };

  const nowMs = now.getTime();
  const alarmAt = (name: string) => alarms.find((alarm) => alarm.name === name && alarm.scheduledTime > nowMs)?.scheduledTime;
  const extra = [OFFLINE_RETRY_ALARM, EPIC_UNLOCK_ALARM].flatMap((name) => alarmAt(name) ?? []);
  const times = [...extra];

  if (frequency === ClaimFrequency.BROWSER_START) {
    if (times.length === 0) return { kind: "browserStart" };
  } else {
    const check = alarms.find((alarm) => alarm.name === ALARM_NAME);
    const periodMs = (check?.periodInMinutes ?? 0) * 60_000;
    const schedule = { frequency, claimHour };
    for (let at = check?.scheduledTime; at !== undefined && at <= nowMs + NEXT_CHECK_LOOKAHEAD_MS; at = periodMs > 0 ? at + periodMs : undefined) {
      if (at > nowMs && (!lastOpened || isScheduleDue(schedule, lastOpened, new Date(at)))) {
        times.push(at);
        break;
      }
    }
  }
  return times.length > 0 ? { kind: "at", at: new Date(Math.min(...times)) } : null;
}
