import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {AccessGroup, hasAccessFor} from "@/entrypoints/utils/optionalAccess.ts";
import {PLATFORM_ACCESS_TOGGLES, resolvePlatformToggles} from "@/entrypoints/utils/platformToggles.ts";

// List-only mode (Settings' "Only list games"): every run, scheduled or
// "Check now", lists the stores that are switched on and claims nothing. The
// user claims a game from its card's "Claim" (the background's
// claimListedGame), one at a time. Off by default.
export const LIST_ONLY_KEY = "listOnly";

export function isListOnly(value: unknown): boolean {
    return value === true;
}

// The stores a card can claim one game from, each with the storage key of its
// list: the background claims only a game it finds there. Not Prime Gaming:
// its claims page claims every unclaimed offer in one visit.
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

type StoreFlags = Parameters<typeof resolvePlatformToggles>[0];

// The stores whose games a card's "Claim" can claim right now: switched on,
// and GOG and IndieGala with their site access too, since a claim tab there
// needs their content script, registered only while that access is granted.
// The popup shows the button only for these, and the background refuses the
// rest.
export function pickablePlatforms(flags: StoreFlags, granted: ReadonlySet<AccessGroup>): ReadonlySet<PickablePlatform> {
    const toggles = resolvePlatformToggles(flags);
    const isOn: Record<PickablePlatform, boolean> = {
        [Platforms.Epic]: toggles.claimEpic,
        [Platforms.Steam]: toggles.claimSteam,
        [Platforms.GOG]: toggles.claimGog,
        [Platforms.IndieGala]: toggles.claimIndieGala,
    };
    return new Set(PICKABLE.filter((platform) => {
        const toggle = PLATFORM_ACCESS_TOGGLES[platform];
        return isOn[platform] && (!toggle || hasAccessFor(toggle, granted));
    }));
}

// Whether a game's card shows "Claim": list-only mode, a store it can be
// claimed from, free now (an upcoming game can't be claimed yet) and not
// already on the account.
export function canClaimFromCard(game: FreeGame, listOnly: boolean, platforms: ReadonlySet<PickablePlatform>): boolean {
    return listOnly && !game.future && game.claimed !== true && isPickablePlatform(game.platform) && platforms.has(game.platform);
}

export type GamePick = { platform: PickablePlatform; link: string };

// A card's "claimListedGame" message, checked. Null for anything but a
// pickable store and a link; the link is still only a key into that store's
// list (see the background's claimListedGame).
export function parseGamePick(data: unknown): GamePick | null {
    if (typeof data !== "object" || data === null) return null;
    const { platform, link } = data as Record<string, unknown>;
    if (typeof link !== "string" || !link || !isPickablePlatform(platform)) return null;
    return { platform, link };
}
