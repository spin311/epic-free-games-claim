import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { getStorageItem, setStorageItem } from "@/entrypoints/hooks/useStorage.ts";
import { NetworkError, SignedOutError } from "@/entrypoints/utils/network.ts";
import type { MessageKey } from "@/entrypoints/utils/i18n.ts";

// What went wrong on a store's last check, as the popup shows it:
// - "network": unreachable even after retries (shown only once it has lasted, see activeProblem)
// - "changed": answered in a shape the extension doesn't expect; needs an update
// - "captcha": a claim waits for the user to solve one
// - "action": a claim waits for the user on the store's page (an Epic content gate or Cloudflare's check)
// - "unfinished": a claim tab didn't reach the end (maybe just a slow page); retried, only a lasting
//   one needs a report
export const HEALTH_PROBLEMS = ["network", "changed", "captcha", "action", "unfinished"] as const;
export type HealthProblem = (typeof HEALTH_PROBLEMS)[number];

export function parseHealthProblem(value: unknown): HealthProblem | undefined {
    return HEALTH_PROBLEMS.find((problem) => problem === value);
}

// Kept apart: a working list check says nothing about the claim flow, so it must not clear a claim
// tab's report, and vice versa.
export type HealthStage = "check" | "claim";

// Message keys, so the popup translates them and nothing is stored in the tab's language. Stored,
// so a key must not be renamed (storedMessageKeys.test.ts).
export const HEALTH_DETAIL_KEYS = [
    "healthEpicGetButtonMissing",
    "healthEpicCheckoutUnfinished",
    "healthEpicCaptcha",
    "healthEpicGate",
    "healthEpicSecurityCheck",
] as const satisfies readonly MessageKey[];

export type HealthDetailKey = (typeof HEALTH_DETAIL_KEYS)[number];

export function parseHealthDetailKey(value: unknown): HealthDetailKey | undefined {
    return HEALTH_DETAIL_KEYS.find((key) => key === value);
}

// A claim tab's note on what its page showed, kept for problem reports: one short line, since a
// report URL has a limit.
export const MAX_HEALTH_NOTE_LENGTH = 400;

export function parseHealthNote(value: unknown): string | undefined {
    if (typeof value !== "string") return undefined;
    const note = value.replace(/\s+/g, " ").trim().slice(0, MAX_HEALTH_NOTE_LENGTH);
    return note || undefined;
}

export interface HealthError {
    problem: HealthProblem;
    // English diagnostic: an error's message, or with detailKey a claim tab's page note (may be empty).
    detail: string;
    detailKey?: HealthDetailKey;
    at: string;
    // "network" only: when this run of network failures began. Missing in older records: the streak
    // then starts at `at`.
    since?: string;
}

// A diagnostic, or an explanation the popup translates (with an optional
// note for problem reports).
export type HealthDetail = string | { key: HealthDetailKey; note?: string };

// Both kept, so a later success clears the warning by being newer, without
// losing what the last failure was.
export interface PlatformHealth {
    lastOkAt: string | null;
    lastError: HealthError | null;
}

export const HEALTH_KEYS: Record<Platforms, string> = {
    [Platforms.Epic]: "epicHealth",
    [Platforms.Steam]: "steamHealth",
    [Platforms.GOG]: "gogHealth",
    [Platforms.IndieGala]: "indieGalaHealth",
    [Platforms.PrimeGaming]: "primeGamingHealth",
};

export function healthKey(platform: Platforms, stage: HealthStage = "check"): string {
    return stage === "check" ? HEALTH_KEYS[platform] : HEALTH_KEYS[platform].replace(/Health$/, "ClaimHealth");
}

// Anything but a dropped request or a sign-out means the store no longer matches the extension.
export function classifyFailure(error: unknown): HealthProblem | null {
    if (error instanceof SignedOutError) return null;
    if (error instanceof NetworkError || isDroppedResponse(error)) return "network";
    return "changed";
}

// What a response whose body read died mid-way (TypeError), or a caller's
// own timeout (AbortSignal.timeout), throws after fetchWithRetry returned.
function isDroppedResponse(error: unknown): boolean {
    if (error instanceof DOMException) return error.name === "TimeoutError" || error.name === "AbortError";
    return error instanceof TypeError && /network|fetch/i.test(error.message);
}

// A "can't reach" shows only once network errors have lasted this long: a shorter run is a moment
// and the next run usually works. Under a day, so a daily run failing twice shows it on the second
// day even if the alarm fires a bit early. A store that never worked shows it at once.
export const NETWORK_PROBLEM_GRACE_MS = 20 * 60 * 60 * 1000;

// The last error while nothing has worked since, shown yet or not: a problem report lists it either way.
export function unresolvedProblem(health: PlatformHealth | null | undefined): HealthError | null {
    const error = health?.lastError;
    if (!error) return null;
    const lastOkAt = health?.lastOkAt;
    // A success recorded at the same moment counts as newer.
    return lastOkAt && lastOkAt >= error.at ? null : error;
}

// The problem shown everywhere: popup warning, toolbar "!" and problem report. All but "network"
// show at once.
export function activeProblem(health: PlatformHealth | null | undefined): HealthError | null {
    const error = unresolvedProblem(health);
    if (!error) return null;
    return isNetworkProblemTooRecent(error, health?.lastOkAt ?? null) ? null : error;
}

function isNetworkProblemTooRecent(error: HealthError, lastOkAt: string | null): boolean {
    if (error.problem !== "network" || !lastOkAt) return false;
    // An unreadable date is NaN, never within the grace: shown.
    return Date.parse(error.at) - Date.parse(error.since ?? error.at) < NETWORK_PROBLEM_GRACE_MS;
}

// When a new network error's streak began: the stored one's, while that is a
// network error nothing has worked since; otherwise now.
function networkStreakStart(previous: PlatformHealth, now: string): string {
    const unresolved = unresolvedProblem(previous);
    if (unresolved?.problem !== "network") return now;
    return unresolved.since ?? unresolved.at;
}

async function readHealth(key: string): Promise<PlatformHealth> {
    return (await getStorageItem<PlatformHealth>(key)) ?? { lastOkAt: null, lastError: null };
}

export async function recordHealthOk(
    platform: Platforms,
    now: Date = new Date(),
    stage: HealthStage = "check"
): Promise<void> {
    const key = healthKey(platform, stage);
    await setStorageItem(key, { ...(await readHealth(key)), lastOkAt: now.toISOString() });
}

// Gives back the record it stored, for the toolbar's "!" (see activeProblem).
export async function recordHealthError(
    platform: Platforms,
    problem: HealthProblem,
    detail: HealthDetail,
    now: Date = new Date(),
    stage: HealthStage = "check"
): Promise<PlatformHealth> {
    const key = healthKey(platform, stage);
    const described = typeof detail === "string" ? { detail } : { detail: detail.note ?? "", detailKey: detail.key };
    const previous = await readHealth(key);
    const at = now.toISOString();
    const streak = problem === "network" ? { since: networkStreakStart(previous, at) } : {};
    const lastError: HealthError = { problem, ...described, at, ...streak };
    const health: PlatformHealth = { ...previous, lastError };
    await setStorageItem(key, health);
    return health;
}
