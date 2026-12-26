import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {AccessGroup} from "@/entrypoints/utils/optionalAccess.ts";
import {enabledStores, PlatformFlags} from "@/entrypoints/utils/platformToggles.ts";

// List-only mode: runs list the stores and claim nothing; the user claims one game at a time from its card.
export const LIST_ONLY_KEY = "listOnly";

export function isListOnly(value: unknown): boolean {
    return value === true;
}

// When a card's Claim was last sent, per store. List-only mode lists without signing in, so a sign-out warns there
// only for a day after that store's card was claimed: that claim needs the sign-in.
export const CARD_CLAIM_AT_KEY = "cardClaimAt";
export const CARD_CLAIM_SIGN_IN_WINDOW_MS = 24 * 60 * 60_000;

export function isSignOutShown(listOnly: boolean, cardClaimAt: unknown, platform: Platforms, now: Date): boolean {
    if (!listOnly) return true;
    if (!cardClaimAt || typeof cardClaimAt !== "object") return false;
    const at = (cardClaimAt as Record<string, unknown>)[platform];
    const elapsed = now.getTime() - (typeof at === "string" ? Date.parse(at) : NaN);
    return elapsed >= 0 && elapsed <= CARD_CLAIM_SIGN_IN_WINDOW_MS;
}

// The background claims only a game it finds in the store's list. Not Prime Gaming: its claims page
// claims every unclaimed offer in one visit.
export const PICKABLE_GAME_LISTS = {
    [Platforms.Epic]: "epicGames",
    [Platforms.Steam]: "steamGames",
    [Platforms.Fab]: "fabGames",
    [Platforms.GOG]: "gogGames",
    [Platforms.IndieGala]: "indieGalaGames",
} as const;

export type PickablePlatform = keyof typeof PICKABLE_GAME_LISTS;

const PICKABLE = Object.keys(PICKABLE_GAME_LISTS) as PickablePlatform[];

export function isPickablePlatform(value: unknown): value is PickablePlatform {
    return PICKABLE.some((platform) => platform === value);
}

// Site access counts too: a GOG or IndieGala claim tab needs their content script, registered only
// while that access is granted.
export function pickablePlatforms(flags: PlatformFlags, granted: ReadonlySet<AccessGroup>): ReadonlySet<PickablePlatform> {
    return new Set(enabledStores(flags, granted).filter(isPickablePlatform));
}

// For users who claim on the store page themselves, from any store. With list-only off the whole card
// opens the page.
export function canOpenFromCard(game: FreeGame, listOnly: boolean): boolean {
    return listOnly && !game.future && game.claimed !== true;
}

// In and outside list-only mode: outside it a card claims a game the rules skip, one Epic doesn't sell here,
// and one a run hasn't claimed yet (it tried less than a day ago, or the first run is still waiting).
export function canClaimFromCard(game: FreeGame, platforms: ReadonlySet<PickablePlatform>): boolean {
    return !game.future && game.claimed !== true && isPickablePlatform(game.platform) && platforms.has(game.platform);
}

export type GamePick = { platform: PickablePlatform; link: string };

// The link is still only a key into that store's list: the background claims nothing outside it.
export function parseGamePick(data: unknown): GamePick | null {
    if (typeof data !== "object" || data === null) return null;
    const { platform, link } = data as Record<string, unknown>;
    if (typeof link !== "string" || !link || !isPickablePlatform(platform)) return null;
    return { platform, link };
}
