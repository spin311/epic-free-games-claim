import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { getStorageItem, setStorageItem } from "@/entrypoints/hooks/useStorage.ts";
import { NetworkError, SignedOutError } from "@/entrypoints/utils/network.ts";
import type { MessageKey } from "@/entrypoints/utils/i18n.ts";

// What went wrong on a store's last check, as the popup shows it:
// - "network": the store couldn't be reached, even after retries (shown only
//   once it has lasted, see activeProblem)
// - "changed": it answered, but not in the shape the extension expects
//   (a page or API change, like Epic's 2026 redesign) and needs an update
// - "captcha": a claim is waiting for the user to solve one
// - "action": a claim is waiting for the user to do something else on the
//   store's page first: one of Epic's content gates (their date of birth, an
//   age check) or Cloudflare's security check (see epicPageState.ts)
// - "unfinished": a claim tab didn't get to the end (could be a slow page as
//   much as a change; it's retried, and only a lasting one needs a report)
export const HEALTH_PROBLEMS = ["network", "changed", "captcha", "action", "unfinished"] as const;
export type HealthProblem = (typeof HEALTH_PROBLEMS)[number];

// Checked where a claim tab's message comes in; anything else is dropped.
export function parseHealthProblem(value: unknown): HealthProblem | undefined {
    return HEALTH_PROBLEMS.find((problem) => problem === value);
}

// Kept apart: a store's list check working (e.g. Epic's API) says nothing
// about its claim flow (the part Epic's redesign broke), so it must not clear
// a claim tab's report, and vice versa.
export type HealthStage = "check" | "claim";

// What a claim tab can give as its explanation, as message keys: the popup
// translates one when it shows it, so nothing is stored in whatever language
// the tab happened to run in. Stored, so a key here must not be renamed: see
// entrypoints/tests/storedMessageKeys.test.ts.
export const HEALTH_DETAIL_KEYS = [
    "healthEpicGetButtonMissing",
    "healthEpicCheckoutUnfinished",
    "healthEpicCaptcha",
    "healthEpicGate",
    "healthEpicSecurityCheck",
] as const satisfies readonly MessageKey[];

export type HealthDetailKey = (typeof HEALTH_DETAIL_KEYS)[number];

// Checked where a claim tab's message comes in; anything else is dropped.
export function parseHealthDetailKey(value: unknown): HealthDetailKey | undefined {
    return HEALTH_DETAIL_KEYS.find((key) => key === value);
}

// A claim tab's note on what its page showed (see describeEpicPage), kept for
// problem reports: one line, and short, since a report URL has a limit.
export const MAX_HEALTH_NOTE_LENGTH = 400;

// Checked where a claim tab's message comes in; anything but text is dropped.
export function parseHealthNote(value: unknown): string | undefined {
    if (typeof value !== "string") return undefined;
    const note = value.replace(/\s+/g, " ").trim().slice(0, MAX_HEALTH_NOTE_LENGTH);
    return note || undefined;
}

export interface HealthError {
    problem: HealthProblem;
    // A diagnostic in English: an error's message, or with detailKey a claim
    // tab's note on what its page showed (may be empty).
    detail: string;
    detailKey?: HealthDetailKey;
    at: string;
    // "network" only: when this run of network failures began (its first
    // error since the last OK or another problem). Missing in records saved
    // before it existed: the streak then starts at `at`.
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

// Anything that isn't a dropped request or a sign-out (an unexpected status,
// a missing field, a parse failure) means the store no longer matches what
// the extension expects.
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

// A "can't reach" is shown only once the store has been failing with network
// errors for this long: a shorter run of them is a moment, and the next run
// usually works (one run's timeout, #87 #97 #98 #101; IndieGala down for 8
// hours on Dec 9 2026, #89-#96). Under a day, so a daily run that fails twice
// in a row shows it on the second day even when the alarm fires a little
// early. A store that never worked shows it at once.
export const NETWORK_PROBLEM_GRACE_MS = 20 * 60 * 60 * 1000;

// The last error while nothing has worked since, whether it's shown yet or
// not: a problem report lists one that isn't (see describeHealth).
export function unresolvedProblem(health: PlatformHealth | null | undefined): HealthError | null {
    const error = health?.lastError;
    if (!error) return null;
    const lastOkAt = health?.lastOkAt;
    // A success recorded at the same moment counts as newer.
    return lastOkAt && lastOkAt >= error.at ? null : error;
}

// The problem the extension shows, everywhere it shows one: the popup's
// warning, the toolbar's "!" and a problem report's active problem. Every
// problem but "network" is shown at once.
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
