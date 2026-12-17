import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { getStorageItem, setStorageItem } from "@/entrypoints/hooks/useStorage.ts";
import { scrubText } from "@/entrypoints/utils/diagnosticText.ts";
import { NetworkError, SignedOutError } from "@/entrypoints/utils/network.ts";
import type { MessageKey } from "@/entrypoints/utils/i18n.ts";

// "network": unreachable even after retries. "changed": answered, but not in the expected
// shape. "action": a claim waits for the user on the store's page (an Epic content gate or
// Cloudflare's check). "unfinished": a claim tab didn't get to the end (maybe a slow page).
// "notFree": a checkout's total cost something, so nothing was ordered (see epicOrderTotal.ts).
export const HEALTH_PROBLEMS = ["network", "changed", "captcha", "action", "unfinished", "notFree"] as const;
export type HealthProblem = (typeof HEALTH_PROBLEMS)[number];

export function parseHealthProblem(value: unknown): HealthProblem | undefined {
    return HEALTH_PROBLEMS.find((problem) => problem === value);
}

// Kept apart: a working list check says nothing about the claim flow, so neither stage's
// success clears the other's report.
export type HealthStage = "check" | "claim";

// Message keys the popup translates when shown, so nothing is stored in the tab's language.
// They are stored, so a key here must not be renamed.
export const HEALTH_DETAIL_KEYS = [
    "healthEpicGetButtonMissing",
    "healthEpicCheckoutUnfinished",
    "healthEpicCaptcha",
    "healthEpicGate",
    "healthEpicSecurityCheck",
    "healthEpicNotFree",
    "healthEpicOrderUnchecked",
] as const satisfies readonly MessageKey[];

export type HealthDetailKey = (typeof HEALTH_DETAIL_KEYS)[number];

export function parseHealthDetailKey(value: unknown): HealthDetailKey | undefined {
    return HEALTH_DETAIL_KEYS.find((key) => key === value);
}

// Short, since a problem report's URL has a length limit.
export const MAX_HEALTH_NOTE_LENGTH = 400;

export function parseHealthNote(value: unknown): string | undefined {
    if (typeof value !== "string") return undefined;
    const note = scrubText(value, MAX_HEALTH_NOTE_LENGTH, "detail");
    return note || undefined;
}

export interface HealthError {
    problem: HealthProblem;
    // In English: an error's message, or with detailKey a claim tab's note (may be empty).
    detail: string;
    detailKey?: HealthDetailKey;
    at: string;
    // "network" and a missing buy button only: when this streak of them began. Older records lack it:
    // the streak then starts at `at`.
    since?: string;
}

export type HealthDetail = string | { key: HealthDetailKey; note?: string };

// Both kept, so a later success clears the warning by being newer, without
// losing what the last failure was.
export interface PlatformHealth {
    lastOkAt: string | null;
    lastError: HealthError | null;
}

// The list check's records; healthKey gives either stage's.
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

// Anything but a dropped request or a sign-out (an unexpected status, a missing field, a
// parse failure) means the store no longer matches what the extension expects.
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

// A shorter streak of network errors usually clears by the next run. Under a day, so a daily
// run failing twice shows it on the second day even when the alarm fires a little early.
export const NETWORK_PROBLEM_GRACE_MS = 20 * 60 * 60 * 1000;
// A fresh install's first claims, minutes after a first sign-in, found no buy button, and the same pages
// claimed fine half an hour later (#209, #227). Waits even when the store never had an OK, unlike "network".
export const MISSING_BUTTON_GRACE_MS = 2 * 60 * 60 * 1000;
// Other games' claims record OKs in between, and a game is tried again a day later: an OK ends a missing
// button's streak only once that button is this old. With no OK since, the streak goes on at any age.
export const MISSING_BUTTON_STREAK_MS = 72 * 60 * 60 * 1000;

// The problems shown only once their streak has lasted a while.
type Streak = "network" | "missingButton";

// Shown yet or not: a problem report also lists one that isn't.
export function unresolvedProblem(health: PlatformHealth | null | undefined): HealthError | null {
    const error = health?.lastError;
    if (!error) return null;
    const lastOkAt = health?.lastOkAt;
    // A success recorded at the same moment counts as newer.
    return lastOkAt && lastOkAt >= error.at ? null : error;
}

// The one rule for every place a problem shows: the popup's warning, the toolbar's "!" and
// a problem report's active problem.
export function activeProblem(health: PlatformHealth | null | undefined): HealthError | null {
    const error = unresolvedProblem(health);
    if (!error) return null;
    return isStreakTooRecent(error, health?.lastOkAt ?? null) ? null : error;
}

function streakOf(error: Pick<HealthError, "problem" | "detailKey">): Streak | null {
    if (error.problem === "network") return "network";
    return error.problem === "changed" && error.detailKey === "healthEpicGetButtonMissing" ? "missingButton" : null;
}

function isStreakTooRecent(error: HealthError, lastOkAt: string | null): boolean {
    const streak = streakOf(error);
    if (streak === null || (streak === "network" && !lastOkAt)) return false;
    // An unreadable date is NaN, never within the grace: shown.
    const span = Date.parse(error.at) - Date.parse(error.since ?? error.at);
    if (streak === "network") return span < NETWORK_PROBLEM_GRACE_MS;
    // A start after its time (the clock set back) would hide it for good: shown.
    return span >= 0 && span < MISSING_BUTTON_GRACE_MS;
}

function streakStart(previous: PlatformHealth, streak: Streak, now: string): string {
    const unresolved = unresolvedProblem(previous);
    if (unresolved && streakOf(unresolved) === streak) return unresolved.since ?? unresolved.at;
    return streak === "missingButton" ? missingButtonStartAfterOk(previous.lastError, now) : now;
}

function missingButtonStartAfterOk(last: HealthError | null, now: string): string {
    if (!last || streakOf(last) !== "missingButton") return now;
    const age = Date.parse(now) - Date.parse(last.at);
    return age >= 0 && age < MISSING_BUTTON_STREAK_MS ? (last.since ?? last.at) : now;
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

// Gives back the record it stored, for the toolbar's "!".
export async function recordHealthError(
    platform: Platforms,
    problem: HealthProblem,
    detail: HealthDetail,
    now: Date = new Date(),
    stage: HealthStage = "check"
): Promise<PlatformHealth> {
    const key = healthKey(platform, stage);
    const described = typeof detail === "string"
        ? { detail: scrubText(detail, MAX_HEALTH_NOTE_LENGTH, "detail") }
        : { detail: parseHealthNote(detail.note) ?? "", detailKey: detail.key };
    const previous = await readHealth(key);
    const at = now.toISOString();
    const streak = streakOf({ problem, ...described });
    const lastError: HealthError = { problem, ...described, at, ...(streak && { since: streakStart(previous, streak, at) }) };
    const health: PlatformHealth = { ...previous, lastError };
    await setStorageItem(key, health);
    return health;
}
