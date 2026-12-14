import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {AccessGroup} from "@/entrypoints/utils/optionalAccess.ts";
import {enabledStores, PlatformFlags} from "@/entrypoints/utils/platformToggles.ts";

// List-only mode: runs list the stores and claim nothing; the user claims one game at a time from its card.
export const LIST_ONLY_KEY = "listOnly";

export function isListOnly(value: unknown): boolean {
    return value === true;
}

// The background claims only a game it finds in the store's list. Not Prime Gaming: its claims page
// claims every unclaimed offer in one visit.
export const PICKABLE_GAME_LISTS = {
    [Platforms.Epic]: "epicGames",
    [Platforms.Steam]: "steamGames",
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
// The popup leaves it off hidden games.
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
