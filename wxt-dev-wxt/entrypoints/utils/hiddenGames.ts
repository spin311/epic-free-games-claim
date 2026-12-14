import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";

// Games the user hid on the Free Games tab, which no run claims. Written by the popup only
// (hooks/useHiddenGames.ts).
export const HIDDEN_GAMES_KEY = "hiddenGames";
// Not pruned to what's listed: "Claim now" empties the lists while it runs.
export const HIDDEN_GAMES_LIMIT = 300;

export interface HiddenGame {
    platform: Platforms;
    link: string;
    title: string;
}

type GameIdentity = Pick<FreeGame, "platform" | "link" | "title">;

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
// claims page's link, so there the title tells them apart.
function isSameGame(entry: HiddenGame, game: GameIdentity): boolean {
    return entry.platform === game.platform && entry.link === game.link
        && (game.platform !== Platforms.PrimeGaming || entry.title === game.title);
}

export function isHiddenGame(game: GameIdentity, hidden: readonly HiddenGame[]): boolean {
    return hidden.some((entry) => isSameGame(entry, game));
}

export function hideGame(hidden: readonly HiddenGame[], game: GameIdentity): HiddenGame[] {
    if (isHiddenGame(game, hidden)) return [...hidden];
    return [...hidden, {platform: game.platform, link: game.link, title: game.title}].slice(-HIDDEN_GAMES_LIMIT);
}

export function unhideGame(hidden: readonly HiddenGame[], game: GameIdentity): HiddenGame[] {
    return hidden.filter((entry) => !isSameGame(entry, game));
}

const comparableTitle = (title: string) => title.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();

// Prime Gaming's claims page claims every in-place offer in one visit and knows a card only by its
// title, read from the page, while the popup's comes from the lookup: spacing and case may differ.
export function isHiddenPrimeTitle(title: string | undefined, hidden: readonly HiddenGame[]): boolean {
    if (title === undefined) return false;
    const wanted = comparableTitle(title);
    return hidden.some((entry) => entry.platform === Platforms.PrimeGaming && comparableTitle(entry.title) === wanted);
}
