import { getStorageItem, setStorageItem } from "@/entrypoints/hooks/useStorage.ts";
import { FreeGame } from "@/entrypoints/types/freeGame.ts";
import { setBadgeText } from "@/entrypoints/utils/badge.ts";
import { withoutEnded } from "@/entrypoints/utils/gameDates.ts";
import { activeProblem, PlatformHealth } from "@/entrypoints/utils/health.ts";
import { readCounter } from "@/entrypoints/utils/helpers.ts";
import { LoginState } from "@/entrypoints/utils/loginState.ts";
import { AccessGroup, isLunaRegionalHost } from "@/entrypoints/utils/optionalAccess.ts";
import { readPendingRedemption } from "@/entrypoints/utils/pendingRedemptions.ts";

// `counter` as it was when the popup was last opened: the badge shows the
// claims since then.
export const BADGE_SEEN_COUNTER_KEY = "badgeSeenCounter";

export const PROBLEM_BADGE_COLOR = "#d9534f";
export const DONE_BADGE_COLOR = "#50ca26";
export const WAITING_BADGE_COLOR = "#2f80ed";

export interface RunResult {
    needsYou: boolean;
    claimedSinceSeen: number;
    listOnly: boolean;
    waitingCount: number;
}

export interface BadgeLook {
    text: string;
    color: string;
}

export function runResultBadge(result: RunResult): BadgeLook {
    if (result.needsYou) return { text: "!", color: PROBLEM_BADGE_COLOR };
    if (result.claimedSinceSeen > 0) return { text: String(result.claimedSinceSeen), color: DONE_BADGE_COLOR };
    if (result.listOnly && result.waitingCount > 0) return { text: String(result.waitingCount), color: WAITING_BADGE_COLOR };
    return { text: "✓", color: DONE_BADGE_COLOR };
}

export function claimedSince(counter: unknown, seenCounter: unknown): number {
    return Math.max(0, readCounter(counter) - readCounter(seenCounter));
}

// Free now and not on the account yet, as the popup shows them.
export function waitingGames(games: readonly FreeGame[], now: Date = new Date()): FreeGame[] {
    return withoutEnded(games, now).filter((game) => !game.future && game.claimed !== true && game.unavailable !== true);
}

// The same rule that makes the popup's store row ask for the user. A sign-out counts while list-only's isSignOutShown
// says so.
export function storeNeedsYou(
    check: PlatformHealth | null,
    claim: PlatformHealth | null,
    loginState: LoginState,
    isSignOutShown: boolean = true,
): boolean {
    return activeProblem(check) !== null || activeProblem(claim) !== null || (loginState === false && isSignOutShown);
}

// A code that waits to be redeemed keeps the "!" until the user clears it.
export function hasPendingRedemptions(value: unknown): boolean {
    return Array.isArray(value) && value.some((entry) => readPendingRedemption(entry) !== null);
}

export function lacksRegionalAccess(regionalHost: unknown, granted: ReadonlySet<AccessGroup>): boolean {
    return isLunaRegionalHost(regionalHost) && !granted.has(regionalHost);
}

export async function markBadgeSeen(): Promise<void> {
    await setStorageItem(BADGE_SEEN_COUNTER_KEY, readCounter(await getStorageItem<unknown>("counter")));
    await setBadgeText("");
}
