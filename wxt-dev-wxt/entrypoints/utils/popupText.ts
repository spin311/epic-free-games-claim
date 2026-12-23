import { FreeGame } from "@/entrypoints/types/freeGame.ts";
import { parseGameDate } from "@/entrypoints/utils/gameDates.ts";
import { formatLocale, MessageKey, t, tPlural } from "@/entrypoints/utils/i18n.ts";
import { HealthDetailKey, HealthError, HealthProblem } from "@/entrypoints/utils/health.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { LoginState } from "@/entrypoints/utils/loginState.ts";
import { PendingRedemption } from "@/entrypoints/utils/pendingRedemptions.ts";
import { ClaimProgress, readEpicNextClaimAt } from "@/entrypoints/utils/claimProgress.ts";
import { SKIP_TAGS, SkipReason } from "@/entrypoints/utils/skipRules.ts";
import { shortStoreName } from "@/entrypoints/utils/platformFilter.ts";
import type { NextCheck } from "@/entrypoints/utils/scheduling.ts";
import { ClaimRecord } from "@/entrypoints/utils/claimHistory.ts";

// Short copy the popup builds from stored data, kept here so it can be tested.

// "Try again" reruns Epic's claim for every game Epic lists, so it is never offered in
// list-only mode, where the game's card claims it again.
export function canRetryClaim(platform: Platforms, problem: HealthProblem, listOnly: boolean = false): boolean {
    return !listOnly && platform === Platforms.Epic && (problem === "captcha" || problem === "action" || problem === "unfinished");
}

// Claim tabs still opening win over the switch: list-only mode switched on mid-run
// lets the tab already open finish.
export function runStatusLabel(listOnly: boolean, progress: ClaimProgress | null): string {
    if (progress) return t("headerClaimingProgress", [String(progress.current), String(progress.total)]);
    return t(listOnly ? "checkNowButtonBusy" : "headerClaimingStatus");
}

// Null when no wait shows: the stored time is absent, corrupt or already past.
export function epicWaitLabel(nextClaimAt: unknown, now: Date): string | null {
    const endsAt = readEpicNextClaimAt(nextClaimAt, now.getTime());
    if (endsAt === null) return null;
    const seconds = Math.ceil((endsAt - now.getTime()) / 1000);
    const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    return t("headerNextEpicGame", [time]);
}

export function manualRunLabel(listOnly: boolean, isBusy: boolean): string {
    if (listOnly) return t(isBusy ? "checkNowButtonBusy" : "checkNowButton");
    return t(isBusy ? "claimNowButtonBusy" : "claimNowButton");
}

export type LoginDisplay = "signedIn" | "accountWarning" | "signedOut" | "unchecked";

// Only a stored `false` is "signedOut"; no answer yet is "unchecked", which must not
// alarm: most installers are already signed in.
export function loginDisplay(state: LoginState, hasAccountWarning: boolean): LoginDisplay {
    if (state === true) return hasAccountWarning ? "accountWarning" : "signedIn";
    if (state === false) return "signedOut";
    return "unchecked";
}

export function claimedCountLabel(count: number): string {
    return tPlural("headerClaimedCount", count);
}

function skipReasonText(reason: SkipReason): string {
    switch (reason.rule) {
        case "ai": return t("skipReasonAi");
        case "mature": return t("skipReasonMature");
        case "rating": return t("skipReasonRating");
        case "tag": {
            const tag = SKIP_TAGS.find((entry) => entry.key === reason.tag);
            return tag ? t(tag.labelKey) : reason.tag;
        }
    }
}

export function skipLabel(reason: SkipReason): string {
    return t("gameSkipped", skipReasonText(reason));
}

// "Prime → GOG" for a Prime offer that goes to another store.
export function platformLabel(game: Pick<FreeGame, "platform" | "store">): string {
    const platform = shortStoreName(game.platform);
    return game.store ? `${platform} → ${shortStoreName(game.store)}` : platform;
}

// Epic's mystery games and some bundles repeat the title as the description.
export function cardDescription(game: FreeGame): string | null {
    const description = game.description?.trim();
    if (!description) return null;
    return comparable(description) === comparable(game.title) ? null : description;
}

function comparable(text: string): string {
    return text.toLocaleLowerCase().replace(/\s+/g, " ").replace(/[.!\s]+$/, "").trim();
}

function shortDate(date: Date, now: Date, locale: string): string {
    const isOtherYear = date.getFullYear() !== now.getFullYear();
    return date.toLocaleDateString(locale, {
        month: "short",
        day: "numeric",
        ...(isOtherYear ? { year: "numeric" } : {}),
    });
}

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

export function claimedDateLabel(record: Pick<ClaimRecord, "claimedAt">, now: Date = new Date(), locale: string = formatLocale()): string {
    return shortDate(new Date(record.claimedAt), now, locale);
}

const HEALTH_LABEL_KEYS: Record<HealthProblem, MessageKey> = {
    network: "healthNetwork",
    changed: "healthChanged",
    captcha: "healthCaptcha",
    action: "healthAction",
    unfinished: "healthUnfinished",
    notFree: "healthNotFree",
};

export function healthLabel(problem: HealthProblem): string {
    return t(HEALTH_LABEL_KEYS[problem]);
}

// A stored key a later release renamed resolves to "": the warning's own name
// then stands in, so the tooltip never starts with an empty detail.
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
    notFree: "healthNotFreeHelp",
};

// List-only mode has no "Try again", so these point to the game's card instead.
const LIST_ONLY_HELP_KEYS: Partial<Record<HealthProblem, MessageKey>> = {
    action: "healthActionHelpListOnly",
    unfinished: "healthUnfinishedHelpListOnly",
};

export function healthHelp(problem: HealthProblem, store: string, listOnly: boolean = false, detailKey?: HealthDetailKey): string {
    // Fab's tab is closed when its warning shows, and no Try again reruns it (canRetryClaim): its help names "Claim now".
    if (store === Platforms.Fab && problem === "action" && detailKey === "healthFabTerms") {
        return t(listOnly ? "healthFabTermsHelpListOnly" : "healthFabTermsHelp");
    }
    if (store === Platforms.Fab && problem === "action") return t(listOnly ? "healthFabActionHelpListOnly" : "healthFabActionHelp");
    if (store === Platforms.PrimeGaming && problem === "action" && detailKey === "healthPrimeLinkAccount") return t("healthPrimeLinkHelp");
    if ((store === Platforms.Fab || store === Platforms.PrimeGaming) && problem === "unfinished" && !listOnly) return t("healthFabUnfinishedHelp", store);
    const key = (listOnly && LIST_ONLY_HELP_KEYS[problem]) || HEALTH_HELP_KEYS[problem];
    return t(key, store);
}

// Earlier versions stored the reason as English text, not a key.
export function pendingReasonText(entry: PendingRedemption): string | undefined {
    return (entry.reasonKey && t(entry.reasonKey)) || entry.reason || undefined;
}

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

function checkedLabel(at: Date, now: Date, locale: string): string {
    return now.getTime() - at.getTime() < JUST_NOW_MS
        ? t("lastCheckJustNow")
        : at.toDateString() === now.toDateString()
            ? t("lastCheckToday", at.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }))
            : t("lastCheckEarlier", at.toLocaleString(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }));
}

function parseCheckTime(lastCheckAt: unknown): Date | null {
    if (typeof lastCheckAt !== "string") return null;
    const at = new Date(lastCheckAt);
    return Number.isNaN(at.getTime()) ? null : at;
}

export function lastCheckLabel(lastCheckAt: unknown, newCount: number, now: Date, locale: string = formatLocale()): string | null {
    const at = parseCheckTime(lastCheckAt);
    if (!at) return null;
    const found = newCount > 0 ? tPlural("newGamesCount", newCount) : t("newGamesNone");
    return t("lastCheckSummary", [checkedLabel(at, now, locale), found]);
}

function nextCheckLabel(next: NextCheck, now: Date, locale: string): string {
    if (next.kind === "browserStart") return t("nextCheckBrowserStart");
    if (next.at.getTime() - now.getTime() < JUST_NOW_MS) return t("nextCheckSoon");
    return next.at.toDateString() === now.toDateString()
        ? t("nextCheckToday", next.at.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }))
        : t("nextCheckLater", next.at.toLocaleString(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }));
}

// The Settings tab's line: when the stores were last checked and when the next check comes.
export function checkTimesLabel(lastCheckAt: unknown, next: NextCheck | null, now: Date, locale: string = formatLocale()): string | null {
    const at = parseCheckTime(lastCheckAt);
    if (!at) return null;
    const checked = checkedLabel(at, now, locale);
    return next ? t("checkTimesSummary", [checked, nextCheckLabel(next, now, locale)]) : checked;
}
