import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {AccessGroup, hasAccessFor} from "@/entrypoints/utils/optionalAccess.ts";
import {PLATFORM_ACCESS_TOGGLES, resolvePlatformToggles} from "@/entrypoints/utils/platformToggles.ts";

// List-only mode: runs list the stores that are on and claim nothing; the user claims from a card.
export const LIST_ONLY_KEY = "listOnly";

export function isListOnly(value: unknown): boolean {
    return value === true;
}

// The stores a card can claim one game from. Not Prime Gaming: its claims page claims every
// unclaimed offer in one visit.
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

// GOG and IndieGala also need site access: their claim tab needs the content script, registered
// only while it is granted.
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

export function canClaimFromCard(game: FreeGame, listOnly: boolean, platforms: ReadonlySet<PickablePlatform>): boolean {
    return listOnly && !game.future && game.claimed !== true && isPickablePlatform(game.platform) && platforms.has(game.platform);
}

export type GamePick = { platform: PickablePlatform; link: string };

// The link is only a key into that store's list.
export function parseGamePick(data: unknown): GamePick | null {
    if (typeof data !== "object" || data === null) return null;
    const { platform, link } = data as Record<string, unknown>;
    if (typeof link !== "string" || !link || !isPickablePlatform(platform)) return null;
    return { platform, link };
}
