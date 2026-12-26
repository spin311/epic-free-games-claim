import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {isFromStores} from "@/entrypoints/utils/platformFilter.ts";

// Games the user hid on the Free Games or Claimed tab, one list for both. Popup only: a hidden game is still
// claimed and counted.
export const HIDDEN_GAMES_KEY = "hiddenGames";
// Not pruned to what's listed, so a game that leaves a list and comes back stays hidden.
export const HIDDEN_GAMES_LIMIT = 2000;

export interface HiddenGame {
    platform: Platforms;
    link: string;
    title: string;
}

export type HideIdentity = {platform: Platforms; link?: string; title: string};

const PLATFORMS: readonly string[] = Object.values(Platforms);

function isHiddenEntry(value: unknown): value is HiddenGame {
    const entry = value as Partial<Record<keyof HiddenGame, unknown>> | null;
    return typeof entry?.platform === "string" && PLATFORMS.includes(entry.platform)
        && typeof entry.link === "string" && typeof entry.title === "string";
}

export function readHiddenGames(stored: unknown): HiddenGame[] {
    return Array.isArray(stored) ? stored.filter(isHiddenEntry) : [];
}

// By the link, which stays when a store renames a game. Prime Gaming's in-place offers share the
// claims page's link, so there the title tells them apart; a game with no link on either side is
// known by its title.
function isSameGame(entry: HiddenGame, game: HideIdentity): boolean {
    if (entry.platform !== game.platform) return false;
    if (!entry.link || !game.link) return entry.title === game.title;
    return entry.link === game.link && (game.platform !== Platforms.PrimeGaming || entry.title === game.title);
}

export function isHiddenGame(game: HideIdentity, hidden: readonly HiddenGame[]): boolean {
    return hidden.some((entry) => isSameGame(entry, game));
}

// What Free Games lists, which the "new" count reads too: the stores the chips show, without hidden games.
export function shownInFreeGames<T extends HideIdentity>(games: readonly T[], visiblePlatforms: readonly Platforms[],
                                                         hidden: readonly HiddenGame[]): T[] {
    return games.filter((game) => isFromStores(game, visiblePlatforms) && !isHiddenGame(game, hidden));
}

export function hideGame(hidden: readonly HiddenGame[], game: HideIdentity): HiddenGame[] {
    if (isHiddenGame(game, hidden)) return [...hidden];
    return [...hidden, {platform: game.platform, link: game.link ?? "", title: game.title}].slice(-HIDDEN_GAMES_LIMIT);
}

export function unhideGame(hidden: readonly HiddenGame[], game: HideIdentity): HiddenGame[] {
    return hidden.filter((entry) => !isSameGame(entry, game));
}
