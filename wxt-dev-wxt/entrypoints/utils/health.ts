import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { getStorageItem } from "@/entrypoints/hooks/useStorage.ts";
import { updateStorageItem } from "@/entrypoints/utils/storageQueue.ts";
import { NetworkError, SignedOutError, StoreNeedsUserError } from "@/entrypoints/utils/network.ts";
import type { MessageKey } from "@/entrypoints/utils/i18n.ts";

// "network": unreachable even after retries. "changed": answered, but not in the expected
// shape. "action": a claim or a listing waits for the user on the store's page (an Epic content
// gate, Cloudflare's check, or Fab's in its fallback tab). "unfinished": a claim tab didn't get
// to the end (maybe a slow page).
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
    "healthEpicFreeGameLimit",
    "healthEpicCaptcha",
    "healthEpicGate",
    "healthEpicSecurityCheck",
    "healthEpicNotFree",
    "healthEpicOrderUnchecked",
    "healthFabSecurityCheck",
    "healthFabTerms",
    "healthPrimeLinkAccount",
] as const satisfies readonly MessageKey[];

export type HealthDetailKey = (typeof HEALTH_DETAIL_KEYS)[number];

export function parseHealthDetailKey(value: unknown): HealthDetailKey | undefined {
    return HEALTH_DETAIL_KEYS.find((key) => key === value);
}

// Short, since a problem report's URL has a length limit.
export const MAX_HEALTH_NOTE_LENGTH = 400;

export function parseHealthNote(value: unknown): string | undefined {
    if (typeof value !== "string") return undefined;
    const note = value.replace(/\s+/g, " ").trim().slice(0, MAX_HEALTH_NOTE_LENGTH);
    return note || undefined;
}

export interface HealthError {
    problem: HealthProblem;
    // In English: an error's message, or with detailKey a claim tab's note (may be empty).
    detail: string;
    detailKey?: HealthDetailKey;
    at: string;
    // "network", a missing buy button and a list check's odd answer only: when this streak of them began.
    // Older records lack it: the streak then starts at `at`, and an odd answer shows at once.
    since?: string;
    // The game a claim tab was about: Epic's product key ("p/slug"), a Steam app id or Prime Gaming's "<slug>/dp/<item>".
    game?: string;
}

export type HealthDetail = string | { key: HealthDetailKey; note?: string };

export type HealthSetAsideReason = "dismissed" | "gameGone" | "update" | "storeOff";

// Both kept, so a later success clears the warning by being newer, without
// losing what the last failure was.
export interface PlatformHealth {
    lastOkAt: string | null;
    lastError: HealthError | null;
    // An error at or before this time is set aside: hidden, but still the record's last error, so a streak goes on.
    dismissedAt?: string;
    dismissedWhy?: HealthSetAsideReason;
    // A resolved missing buy button that a waiting tab's warning was recorded over: its streak goes on from it.
    coveredError?: HealthError;
}

// The list check's records; healthKey gives either stage's.
export const HEALTH_KEYS: Record<Platforms, string> = {
    [Platforms.Epic]: "epicHealth",
    [Platforms.Steam]: "steamHealth",
    [Platforms.Fab]: "fabHealth",
    [Platforms.GOG]: "gogHealth",
    [Platforms.IndieGala]: "indieGalaHealth",
    [Platforms.PrimeGaming]: "primeGamingHealth",
    [Platforms.Meta]: "metaHealth",
};

export function healthKey(platform: Platforms, stage: HealthStage = "check"): string {
    return stage === "check" ? HEALTH_KEYS[platform] : HEALTH_KEYS[platform].replace(/Health$/, "ClaimHealth");
}

// Anything but a dropped request, a sign-out or a check only the user can pass (an unexpected
// status, a missing field, a parse failure) means the store no longer matches what the extension expects.
export function classifyFailure(error: unknown): HealthProblem | null {
    if (error instanceof SignedOutError) return null;
    if (error instanceof StoreNeedsUserError) return "action";
    if (error instanceof NetworkError || isDroppedResponse(error)) return "network";
    return "changed";
}

// Chrome lists console.warn and console.error on the extension's Errors page: a store that said
// "signed out", or waits for the user, isn't an error there.
export function logStoreFailure(label: string, error: unknown): void {
    const problem = classifyFailure(error);
    if (problem === null || problem === "action") {
        console.info(`${label}: ${error instanceof Error ? error.message : String(error)}`);
        return;
    }
    console.error(`${label} failed:`, error);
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

// A store that worked before sometimes serves one odd page and is fine minutes later (#475, #485).
export const ODD_ANSWER_GRACE_MS = 2 * 60 * 60 * 1000;

// The problems shown only once their streak has lasted a while.
type Streak = "network" | "missingButton" | "oddAnswer";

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
    if (!error || isSetAside(error, health)) return null;
    return isStreakTooRecent(error, health?.lastOkAt ?? null) ? null : error;
}

function isSetAside(error: HealthError, health: PlatformHealth | null | undefined): boolean {
    const dismissedAt = health?.dismissedAt;
    // An unreadable date must set nothing aside.
    return !!dismissedAt && !Number.isNaN(Date.parse(dismissedAt)) && error.at <= dismissedAt;
}

// The unresolved error that was set aside, for a problem report.
export function setAsideProblem(health: PlatformHealth | null | undefined): HealthError | null {
    const error = unresolvedProblem(health);
    return error && isSetAside(error, health) ? error : null;
}

// Only a list check's odd answer is stored with a `since`: a claim tab's "changed" always shows at once.
function streakOf(error: Pick<HealthError, "problem" | "detailKey" | "since">): Streak | null {
    if (error.problem === "network") return "network";
    if (error.problem !== "changed") return null;
    if (error.detailKey === "healthEpicGetButtonMissing") return "missingButton";
    return !error.detailKey && error.since ? "oddAnswer" : null;
}

function newStreakOf(error: Pick<HealthError, "problem" | "detailKey">, stage: HealthStage): Streak | null {
    const isOddAnswer = stage === "check" && error.problem === "changed" && !error.detailKey;
    return isOddAnswer ? "oddAnswer" : streakOf(error);
}

function isStreakTooRecent(error: HealthError, lastOkAt: string | null): boolean {
    const streak = streakOf(error);
    if (streak === null || (streak !== "missingButton" && !lastOkAt)) return false;
    // An unreadable date is NaN, never within the grace: shown.
    const span = Date.parse(error.at) - Date.parse(error.since ?? error.at);
    if (streak === "network") return span < NETWORK_PROBLEM_GRACE_MS;
    // A start after its time (the clock set back) would hide it for good: shown.
    return span >= 0 && span < (streak === "oddAnswer" ? ODD_ANSWER_GRACE_MS : MISSING_BUTTON_GRACE_MS);
}

function streakStart(previous: PlatformHealth, streak: Streak, now: string): string {
    const unresolved = unresolvedProblem(previous);
    if (unresolved && streakOf(unresolved) === streak) return unresolved.since ?? unresolved.at;
    return streak === "missingButton" ? missingButtonStartAfterOk(lastMissingButton(previous), now) : now;
}

function lastMissingButton(record: PlatformHealth): HealthError | null {
    const last = record.lastError;
    return last && streakOf(last) === "missingButton" ? last : (record.coveredError ?? null);
}

function missingButtonStartAfterOk(last: HealthError | null, now: string): string {
    if (!last || streakOf(last) !== "missingButton") return now;
    const age = Date.parse(now) - Date.parse(last.at);
    return age >= 0 && age < MISSING_BUTTON_STREAK_MS ? (last.since ?? last.at) : now;
}

const EMPTY_HEALTH: PlatformHealth = { lastOkAt: null, lastError: null };

// Read and write in one turn of the key's queue: a set-aside never writes back an older error over a newer one.
async function updateHealth(key: string, update: (record: PlatformHealth) => PlatformHealth): Promise<PlatformHealth> {
    const stored = await updateStorageItem<PlatformHealth>(key, (current) => update(current ?? EMPTY_HEALTH));
    return stored as PlatformHealth;
}

export async function recordHealthOk(
    platform: Platforms,
    now: Date = new Date(),
    stage: HealthStage = "check",
    // Set where one game's OK says nothing about another's warning: that one is kept.
    onlyFor?: string
): Promise<void> {
    await updateHealth(healthKey(platform, stage), (record) => {
        const game = unresolvedProblem(record)?.game;
        return onlyFor && game && game !== onlyFor ? record : { ...record, lastOkAt: now.toISOString() };
    });
}

// Gives back the record it stored, for the toolbar's "!".
export async function recordHealthError(
    platform: Platforms,
    problem: HealthProblem,
    detail: HealthDetail,
    now: Date = new Date(),
    stage: HealthStage = "check",
    game?: string
): Promise<PlatformHealth> {
    const described = typeof detail === "string" ? { detail } : { detail: detail.note ?? "", detailKey: detail.key };
    const at = now.toISOString();
    const streak = newStreakOf({ problem, ...described }, stage);
    return updateHealth(healthKey(platform, stage), (previous) => {
        const lastError: HealthError = { problem, ...described, at, ...(streak && { since: streakStart(previous, streak, at) }), ...(game && { game }) };
        // A new error is never set aside, even when the clock was set back behind an earlier set-aside.
        const { dismissedAt: _at, dismissedWhy: _why, coveredError: _covered, ...kept } = previous;
        return { ...kept, lastError };
    });
}

// Never touches lastOkAt or a streak's start: a set-aside warning is not a success. `onlyIf` is asked
// about the error stored at the queue's turn, so one recorded after the caller decided is never hidden.
export async function setAsideHealth(
    platform: Platforms,
    stage: HealthStage,
    why: HealthSetAsideReason,
    now: Date = new Date(),
    onlyIf?: (error: HealthError) => boolean
): Promise<boolean> {
    let changed = false;
    await updateStorageItem<PlatformHealth>(healthKey(platform, stage), (current) => {
        const error = unresolvedProblem(current);
        if (!current || !error || isSetAside(error, current) || (onlyIf && !onlyIf(error))) return current;
        changed = true;
        return { ...current, dismissedAt: now.toISOString(), dismissedWhy: why };
    });
    return changed;
}

export type WaitingWarningOutcome = "recorded" | "setAside" | "unchanged";

// Dismiss covers the warning its dialog showed, the last one recorded; the store's switch going off covers all until
// then. A rule's set-aside covers no waiting tab.
function usersSetAsideUntil(record: PlatformHealth): string | null {
    const dismissedAt = record.dismissedAt;
    if (!dismissedAt || Number.isNaN(Date.parse(dismissedAt))) return null;
    if (record.dismissedWhy === "storeOff") return dismissedAt;
    return record.dismissedWhy === "dismissed" ? (record.lastError?.at ?? null) : null;
}

// A tab that still waits for the user keeps its warning after another claim's OK cleared it. One the user set aside
// stays aside if that covered `since`, the tab's first report (a rule's set-aside is about another game's warning),
// and a newer error, shown or in its grace, is never replaced.
export async function recordWaitingWarningAgain(
    platform: Platforms,
    stage: HealthStage,
    warning: { problem: HealthProblem; detailKey: HealthDetailKey; note?: string; game?: string },
    since: Date,
    now: Date = new Date()
): Promise<WaitingWarningOutcome> {
    let outcome: WaitingWarningOutcome = "unchanged";
    await updateStorageItem<PlatformHealth>(healthKey(platform, stage), (current) => {
        const record = current ?? EMPTY_HEALTH;
        const coveredUntil = usersSetAsideUntil(record);
        if (coveredUntil !== null && coveredUntil >= since.toISOString()) {
            outcome = "setAside";
            return current;
        }
        const unresolved = unresolvedProblem(record);
        if (unresolved && !isSetAside(unresolved, record)) return current;
        outcome = "recorded";
        const { dismissedAt: _at, dismissedWhy: _why, coveredError: _covered, ...kept } = record;
        const { problem, detailKey, note, game } = warning;
        const covered = lastMissingButton(record);
        return {
            ...kept,
            lastError: { problem, detail: note ?? "", detailKey, at: now.toISOString(), ...(game && { game }) },
            ...(covered && { coveredError: covered }),
        };
    });
    return outcome;
}
