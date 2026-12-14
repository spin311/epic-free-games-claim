import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";

// The Free Games tab's own list order.
export const ALL_PLATFORMS: Platforms[] = [
    Platforms.Epic,
    Platforms.PrimeGaming,
    Platforms.Steam,
    Platforms.GOG,
    Platforms.IndieGala,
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

// With fewer than two stores there are no chips, so a store hidden earlier must not empty the list.
export function isShownByFilter(game: Pick<FreeGame, "platform">, chipPlatforms: readonly Platforms[], visiblePlatforms: readonly Platforms[]): boolean {
    return chipPlatforms.length < 2 || visiblePlatforms.includes(game.platform);
}

// Games still to claim lead each section; otherwise the stores' own order stays.
export function withClaimedLast<T extends Pick<FreeGame, "claimed">>(games: readonly T[]): T[] {
    return [...games.filter((game) => game.claimed !== true), ...games.filter((game) => game.claimed === true)];
}
