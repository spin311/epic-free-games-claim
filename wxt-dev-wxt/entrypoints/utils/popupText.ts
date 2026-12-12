import { FreeGame } from "@/entrypoints/types/freeGame.ts";
import { parseGameDate } from "@/entrypoints/utils/gameDates.ts";
import { formatLocale, MessageKey, t, tPlural } from "@/entrypoints/utils/i18n.ts";
import { HealthError, HealthProblem } from "@/entrypoints/utils/health.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { LoginState } from "@/entrypoints/utils/loginState.ts";
import { PendingRedemption } from "@/entrypoints/utils/pendingRedemptions.ts";
import { ClaimProgress } from "@/entrypoints/utils/claimProgress.ts";

// Short copy the popup builds from stored data, kept here so it can be tested.

// Whether a warning's dialog offers "Try again": Epic's captcha, a check it
// left for the user (an age gate, a security check), or a claim tab that did
// not get to the end. The tab may be gone (closed, or given up on after 10
// minutes) by the time the user sees it. "Try again" reruns Epic's claim at
// once (the background's retryEpicClaim) for every game Epic lists, so never
// in list-only mode, where the game's card claims it again.
export function canRetryClaim(platform: Platforms, problem: HealthProblem, listOnly: boolean = false): boolean {
    return !listOnly && platform === Platforms.Epic && (problem === "captcha" || problem === "action" || problem === "unfinished");
}

// The manual run's button: "Claim now", or "Check now" in list-only mode,
// where a run lists and claims nothing.
// The popup header's status while a run goes on. Claim tabs still opening
// win over the switch: list-only mode switched on mid-run lets the tab already
// open finish.
export function runStatusLabel(listOnly: boolean, progress: ClaimProgress | null): string {
    if (progress) return t("headerClaimingProgress", [String(progress.current), String(progress.total)]);
    return t(listOnly ? "checkNowButtonBusy" : "headerClaimingStatus");
}

export function manualRunLabel(listOnly: boolean, isBusy: boolean): string {
    if (listOnly) return t(isBusy ? "checkNowButtonBusy" : "checkNowButton");
    return t(isBusy ? "claimNowButtonBusy" : "claimNowButton");
}

export type LoginDisplay = "signedIn" | "accountWarning" | "signedOut" | "unchecked";

// What a store's sign-in badge shows. Only a stored `false` (a store's own page
// or a check saw a signed-out session) is "signedOut"; no answer yet is
// "unchecked", which must not alarm: most installers are already signed in.
export function loginDisplay(state: LoginState, hasAccountWarning: boolean): LoginDisplay {
    if (state === true) return hasAccountWarning ? "accountWarning" : "signedIn";
    if (state === false) return "signedOut";
    return "unchecked";
}

export function claimedCountLabel(count: number): string {
    return tPlural("headerClaimedCount", count);
}

// "Prime Gaming → GOG" for a Prime offer that goes to another store.
export function platformLabel(game: FreeGame): string {
    return game.store ? `${game.platform} → ${game.store}` : game.platform;
}

function shortDate(date: Date, now: Date, locale: string): string {
    const isOtherYear = date.getFullYear() !== now.getFullYear();
    return date.toLocaleDateString(locale, {
        month: "short",
        day: "numeric",
        ...(isOtherYear ? { year: "numeric" } : {}),
    });
}

/**
 * "Free until Nov 13" for a current giveaway, "Nov 13 – Nov 20" (or "From
 * Nov 13") for an upcoming one, or null when the store gave no usable date.
 */
export function gameDateLabel(game: FreeGame, now: Date = new Date(), locale: string = formatLocale()): string | null {
    const start = parseGameDate(game.startDate);
    const end = parseGameDate(game.endDate);
    if (game.future) {
        if (!start) return null;
        return end
            ? t("gameDateRange", [shortDate(start, now, locale), shortDate(end, now, locale)])
            : t("gameFreeFrom", shortDate(start, now, locale));
    }
    return end ? t("gameFreeUntil", shortDate(end, now, locale)) : null;
}

// A game card's one meta line: "Epic Games · Free until Nov 13", or
// "Steam" when the store gave no date.
export function gameMetaLine(game: FreeGame, now: Date = new Date(), locale: string = formatLocale()): string {
    const dateLabel = gameDateLabel(game, now, locale);
    return dateLabel ? `${platformLabel(game)} · ${dateLabel}` : platformLabel(game);
}

const HEALTH_LABEL_KEYS: Record<HealthProblem, MessageKey> = {
    network: "healthNetwork",
    changed: "healthChanged",
    captcha: "healthCaptcha",
    action: "healthAction",
    unfinished: "healthUnfinished",
};

// A store warning's short name: "Can't reach store", "Store changed", ...
export function healthLabel(problem: HealthProblem): string {
    return t(HEALTH_LABEL_KEYS[problem]);
}

/**
 * A store warning's details line: what went wrong, then when. A claim tab's
 * explanation is stored as a key and translated here; a check's diagnostic
 * stays as it was. With neither (a stored key a later release renamed
 * resolves to ""), the warning's own name stands in, so the tooltip never
 * reads " (11/14/2026, ...)".
 */
export function healthTooltip(error: HealthError, locale: string = formatLocale()): string {
    const detail = (error.detailKey && t(error.detailKey)) || error.detail || healthLabel(error.problem);
    const time = new Date(error.at).toLocaleString(locale);
    return t("healthTooltip", [detail, time]);
}

const HEALTH_HELP_KEYS: Record<HealthProblem, MessageKey> = {
    network: "healthNetworkHelp",
    changed: "healthChangedHelp",
    captcha: "healthCaptchaHelp",
    action: "healthActionHelp",
    unfinished: "healthUnfinishedHelp",
};

// The explanations that name "Try again", which list-only mode has not (see
// canRetryClaim): they point to the game's card instead.
const LIST_ONLY_HELP_KEYS: Partial<Record<HealthProblem, MessageKey>> = {
    action: "healthActionHelpListOnly",
    unfinished: "healthUnfinishedHelpListOnly",
};

// A store warning's explanation in its dialog: what it means, what to try.
export function healthHelp(problem: HealthProblem, store: string, listOnly: boolean = false): string {
    const key = (listOnly && LIST_ONLY_HELP_KEYS[problem]) || HEALTH_HELP_KEYS[problem];
    return t(key, store);
}

// Why a code is still pending: its stored key, translated, or the English
// text earlier versions stored. Undefined when neither gives any text.
export function pendingReasonText(entry: PendingRedemption): string | undefined {
    return (entry.reasonKey && t(entry.reasonKey)) || entry.reason || undefined;
}

/**
 * The welcome card's status line: when the first claim runs ("at 10:30" today,
 * "tomorrow at 10:30" otherwise), or "in a moment" once that time has passed.
 * Null when there is no usable time (already cleared, or never stored).
 */
export function firstClaimLabel(firstClaimAt: unknown, now: Date, locale: string = formatLocale()): string | null {
    if (typeof firstClaimAt !== "string") return null;
    const at = new Date(firstClaimAt);
    if (Number.isNaN(at.getTime())) return null;
    if (at.getTime() <= now.getTime()) return t("welcomeFirstClaimSoon");
    const time = at.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
    return at.toDateString() === now.toDateString()
        ? t("welcomeFirstClaimAt", time)
        : t("welcomeFirstClaimTomorrow", time);
}

// Under a minute ago, or stamped a moment after the popup last read the clock.
const JUST_NOW_MS = 60_000;

/**
 * When the stores were last checked and how many of the listed games the
 * popup hasn't shown before: "Checked at 14:05 · 2 new games". Null before
 * any check.
 */
export function lastCheckLabel(lastCheckAt: unknown, newCount: number, now: Date, locale: string = formatLocale()): string | null {
    if (typeof lastCheckAt !== "string") return null;
    const at = new Date(lastCheckAt);
    if (Number.isNaN(at.getTime())) return null;
    const checked = now.getTime() - at.getTime() < JUST_NOW_MS
        ? t("lastCheckJustNow")
        : at.toDateString() === now.toDateString()
            ? t("lastCheckToday", at.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }))
            : t("lastCheckEarlier", at.toLocaleString(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }));
    const found = newCount > 0 ? tPlural("newGamesCount", newCount) : t("newGamesNone");
    return `${checked} · ${found}`;
}
