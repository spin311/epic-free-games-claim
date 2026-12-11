import { FreeGame } from "@/entrypoints/types/freeGame.ts";
import { parseGameDate } from "@/entrypoints/utils/gameDates.ts";
import { formatLocale, MessageKey, t, tPlural } from "@/entrypoints/utils/i18n.ts";
import { HealthError, HealthProblem } from "@/entrypoints/utils/health.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { LoginState } from "@/entrypoints/utils/loginState.ts";
import { PendingRedemption } from "@/entrypoints/utils/pendingRedemptions.ts";


// Epic's captcha, a check left for the user (age gate, security check) or a claim tab that did
// not finish. Retry reruns Epic's claim for every game, so never in list-only mode, where the
// game's card claims it.
export function canRetryClaim(platform: Platforms, problem: HealthProblem, listOnly: boolean = false): boolean {
    return !listOnly && platform === Platforms.Epic && (problem === "captcha" || problem === "action" || problem === "unfinished");
}

export function manualRunLabel(listOnly: boolean, isBusy: boolean): string {
    if (listOnly) return t(isBusy ? "checkNowButtonBusy" : "checkNowButton");
    return t(isBusy ? "claimNowButtonBusy" : "claimNowButton");
}

export type LoginDisplay = "signedIn" | "accountWarning" | "signedOut" | "unchecked";

// Only a stored `false` is "signedOut". No answer yet is "unchecked", which must not alarm:
// most installers are already signed in.
export function loginDisplay(state: LoginState, hasAccountWarning: boolean): LoginDisplay {
    if (state === true) return hasAccountWarning ? "accountWarning" : "signedIn";
    if (state === false) return "signedOut";
    return "unchecked";
}

export function claimedCountLabel(count: number): string {
    return tPlural("headerClaimedCount", count);
}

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

export function healthLabel(problem: HealthProblem): string {
    return t(HEALTH_LABEL_KEYS[problem]);
}

// A stored key a later release renamed resolves to "": the warning's own name stands in, so the
// tooltip never reads " (11/14/2026, ...)".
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

// The explanations that name "Try again" point to the game's card in list-only mode.
const LIST_ONLY_HELP_KEYS: Partial<Record<HealthProblem, MessageKey>> = {
    action: "healthActionHelpListOnly",
    unfinished: "healthUnfinishedHelpListOnly",
};

export function healthHelp(problem: HealthProblem, store: string, listOnly: boolean = false): string {
    const key = (listOnly && LIST_ONLY_HELP_KEYS[problem]) || HEALTH_HELP_KEYS[problem];
    return t(key, store);
}

// Also reads the English text earlier versions stored.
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
