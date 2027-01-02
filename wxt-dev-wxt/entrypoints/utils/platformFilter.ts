import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";

// The Free Games tab's own list order.
export const ALL_PLATFORMS: Platforms[] = [
    Platforms.Epic,
    Platforms.Fab,
    Platforms.PrimeGaming,
    Platforms.Steam,
    Platforms.GOG,
    Platforms.IndieGala,
    Platforms.Meta,
];

// For display only: the Platforms values are stored and matched against game.platform.
const SHORT_STORE_NAMES: Readonly<Record<string, string>> = {
    [Platforms.Epic]: "Epic",
    [Platforms.PrimeGaming]: "Prime",
    "Epic Games Store": "Epic",
    "Amazon Games App": "Amazon Games",
};

export function shortStoreName(name: string): string {
    return SHORT_STORE_NAMES[name] ?? name;
}

export function platformsWithGames(games: readonly Pick<FreeGame, "platform">[]): Platforms[] {
    return ALL_PLATFORMS.filter((platform) => games.some((game) => game.platform === platform));
}

// The Free Games chips: which of the stores that are on the list shows.
export const VISIBLE_PLATFORMS_KEY = "visiblePlatforms";
export const CLAIMED_VISIBLE_PLATFORMS_KEY = "claimedVisiblePlatforms";

export function readVisiblePlatforms(stored: unknown): Platforms[] {
    if (!Array.isArray(stored)) return ALL_PLATFORMS;
    return stored.filter((value): value is Platforms => ALL_PLATFORMS.includes(value));
}

// A chip list is saved only once a chip is clicked; undefined means there is nothing to change.
export function withStoreShown(stored: unknown, platform: Platforms): Platforms[] | undefined {
    if (!Array.isArray(stored) || !stored.every((value) => typeof value === "string")) return undefined;
    const platforms = stored as Platforms[];
    return platforms.includes(platform) ? platforms : [...platforms, platform];
}

export function isFromStores(game: Pick<FreeGame, "platform">, platforms: readonly Platforms[]): boolean {
    return platforms.includes(game.platform);
}

// One store that is shown needs no chip; a hidden one keeps its chip, the only way to show it again.
export function showsStoreChips(chipPlatforms: readonly Platforms[], visiblePlatforms: readonly Platforms[]): boolean {
    return chipPlatforms.length > 1 || chipPlatforms.some((platform) => !visiblePlatforms.includes(platform));
}

// Games still to claim lead each section; otherwise the stores' own order stays.
export function withClaimedLast<T extends Pick<FreeGame, "claimed">>(games: readonly T[]): T[] {
    return [...games.filter((game) => game.claimed !== true), ...games.filter((game) => game.claimed === true)];
}
