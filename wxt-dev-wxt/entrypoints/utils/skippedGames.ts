import {getStorageItem, setStorageItem} from "@/entrypoints/hooks/useStorage.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {epicProductKey} from "@/entrypoints/utils/epicGames.ts";
import {parseGameDate} from "@/entrypoints/utils/gameDates.ts";

// The games the user pressed "Skip" on: no claim tab opens for them again
// while the store still lists them. Purely the user's own choice — nothing
// here decides what a store offers.
//
// Keyed by a stable identity rather than the link, since a link can carry a
// locale or a regional host (Epic's ?lang, Prime's Luna site) that changes
// without the game changing. Pruned to what's still listed on every run, so an
// entry can't outlive its giveaway: skipping this week's freebie says nothing
// about the same game when it is free again months later.

export const SKIPPED_GAMES_KEY = "skippedGames";

// What a game is called in storage: "<platform>:<identity>".
export type SkippedGames = Record<string, string>;

// The background is the sole writer. Serialize its read/modify/write operations:
// claim tabs, popup clicks and list pruning can arrive at the same moment.
let writes: Promise<void> = Promise.resolve();

function updateSkippedGames(update: (stored: SkippedGames) => SkippedGames | null): Promise<void> {
    const write = writes.then(async () => {
        const raw = await getStorageItem<unknown>(SKIPPED_GAMES_KEY);
        const stored = readSkippedGames(raw);
        const next = update(stored);
        // A no-op prune still persists old URL identities in their new form.
        const migrated = skipEntries(raw).some(([key]) => {
            const normalized = normalizeSkipKey(key);
            return normalized !== null && normalized !== key;
        });
        if (next !== null || migrated) await setStorageItem(SKIPPED_GAMES_KEY, next ?? stored);
    });
    // Report this failure to its caller, but let later updates keep working.
    writes = write.catch(() => undefined);
    return write;
}

// Kept short and stable: these are written to storage and read back by
// whichever version is installed later, so they must not be renamed.
const PLATFORM_IDS: Record<Platforms, string> = {
    [Platforms.Steam]: "steam",
    [Platforms.Epic]: "epic",
    [Platforms.GOG]: "gog",
    [Platforms.IndieGala]: "indiegala",
    [Platforms.PrimeGaming]: "prime",
};

// The identity a game is skipped under, or null when it has none (an Epic or
// GOG fallback to a shared store page, which no single game owns): such a game
// can't be skipped, since skipping it would skip every game that shares the
// link.
export function skipKey(game: FreeGame): string | null {
    const platformId = PLATFORM_IDS[game.platform];
    if (!platformId || !game.link) return null;
    if (game.platform === Platforms.Steam) {
        return `${platformId}:${steamProductIdentity(game.link) ?? game.link}`;
    }
    if (game.platform === Platforms.Epic) {
        const productKey = epicProductKey(game.link);
        return productKey ? `${platformId}:${productKey}` : null;
    }
    // Prime Gaming's link is rewritten to the user's own Luna site on every
    // run (see onLunaSite), and Amazon redirects between them, so the host
    // would change under a link that names the same offer: the path is what
    // does not.
    if (game.platform === Platforms.PrimeGaming) {
        const path = lunaPath(game.link);
        return path === null ? null : `${platformId}:${path}`;
    }
    if (game.platform === Platforms.GOG) {
        try {
            // Missing slugs fall back to the shared homepage. Locales, queries
            // and fragments cannot turn that page into a product identity.
            const {pathname} = new URL(game.link);
            if (/^\/(?:[a-z]{2,3}(?:-[a-z0-9]{2,8})*)?\/?$/i.test(pathname)) return null;
        } catch {
            return null;
        }
    }
    return `${platformId}:${game.link}`;
}

// Steam titles, slugs and tracking queries can change while the product does
// not. Product kinds stay distinct because an app and a package may share an id.
function steamProductIdentity(identity: string): string | null {
    const canonical = /^(app|sub|bundle)\/(\d+)$/.exec(identity);
    if (canonical) return `${canonical[1]}/${canonical[2].replace(/^0+(?=\d)/, "")}`;
    try {
        const url = new URL(identity);
        if (url.hostname !== "store.steampowered.com" || !["https:", "http:"].includes(url.protocol)) return null;
        const product = /^\/(app|sub|bundle)\/(\d+)(?:\/|$)/.exec(url.pathname);
        return product ? `${product[1]}/${product[2].replace(/^0+(?=\d)/, "")}` : null;
    } catch {
        return null;
    }
}

// Old popups and stored records may still send a full Steam URL. Normalize at
// every read/write boundary so they address the same current skip and retry.
export function normalizeSkipKey(value: unknown): string | null {
    if (!isSkipKey(value)) return null;
    if (!value.startsWith("steam:")) return value;
    const identity = value.slice("steam:".length);
    return `steam:${steamProductIdentity(identity) ?? identity}`;
}

// An offer's path on any Luna site, query dropped; null for a link outside
// them (which the claim could not open as a claims page anyway).
function lunaPath(link: string): string | null {
    try {
        const url = new URL(link);
        if (url.hostname !== "luna.amazon.com" && !/^luna\.amazon\.[a-z.]+$/.test(url.hostname)) return null;
        return url.pathname.replace(/\/+$/, "") || "/";
    } catch {
        return null;
    }
}

function skipEntries(stored: unknown): [string, string][] {
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) return [];
    return Object.entries(stored as Record<string, unknown>)
        .filter((entry): entry is [string, string] => typeof entry[1] === "string");
}

function conservativeTimestamp(previous: string, next: string): string {
    const previousDate = parseGameDate(previous);
    const nextDate = parseGameDate(next);
    // An incomparable old record must not become eligible for expiration just
    // because another URL alias has a date. Otherwise keep the newest skip.
    if (previousDate === null || nextDate === null) {
        if (previousDate === null && nextDate === null) return previous < next ? previous : next;
        return previousDate === null ? previous : next;
    }
    return previousDate.getTime() >= nextDate.getTime() ? previous : next;
}

export function readSkippedGames(stored: unknown): SkippedGames {
    const normalized = new Map<string, string>();
    for (const [original, timestamp] of skipEntries(stored)) {
        const key = normalizeSkipKey(original) ?? original;
        const previous = normalized.get(key);
        normalized.set(key, previous === undefined ? timestamp : conservativeTimestamp(previous, timestamp));
    }
    return Object.fromEntries(normalized);
}

export async function getSkippedGames(): Promise<SkippedGames> {
    return readSkippedGames(await getStorageItem<unknown>(SKIPPED_GAMES_KEY));
}

// Whether the user has skipped this game.
export function isGameSkipped(game: FreeGame, skipped: Readonly<SkippedGames>): boolean {
    const key = skipKey(game);
    return key !== null && (key in skipped || Object.keys(skipped).some((stored) => normalizeSkipKey(stored) === key));
}

// The games a claim may still open a tab for.
export function withoutSkippedGames(games: FreeGame[], skipped: Readonly<SkippedGames>): FreeGame[] {
    if (Object.keys(skipped).length === 0) return games;
    return games.filter((game) => !isGameSkipped(game, skipped));
}

// The record without the entries for games this platform no longer lists. Only
// that platform's entries are looked at: a store whose list is being pruned
// says nothing about the others'. A still-listed key expires only when every
// version has a reliable start strictly later than its skip timestamp.
export function pruneSkippedGames(
    skipped: Readonly<SkippedGames>,
    platform: Platforms,
    listed: readonly FreeGame[]
): SkippedGames {
    const platformId = PLATFORM_IDS[platform];
    if (!platformId) return { ...skipped };
    const prefix = `${platformId}:`;
    const listedByKey = new Map<string, FreeGame[]>();
    for (const game of listed) {
        if (game.platform !== platform) continue;
        const key = skipKey(game);
        if (key === null) continue;
        const versions = listedByKey.get(key) ?? [];
        versions.push(game);
        listedByKey.set(key, versions);
    }
    const records = platform === Platforms.Steam ? readSkippedGames(skipped) : skipped;
    return Object.fromEntries(
        Object.entries(records).filter(([key, timestamp]) => {
            if (!key.startsWith(prefix)) return true;
            const versions = listedByKey.get(key);
            if (!versions) return false;
            const skippedAt = parseGameDate(timestamp);
            if (skippedAt === null) return true;
            return !versions.every((game) => {
                const start = parseGameDate(game.startDate);
                return start !== null && start.getTime() > skippedAt.getTime();
            });
        })
    );
}

// Prunes the stored record to `listed`, writing it back only when that
// dropped something: a run must never overwrite the popup's toggle with the
// same entries it just read.
export function pruneStoredSkippedGames(platform: Platforms, listed: readonly FreeGame[]): Promise<void> {
    return updateSkippedGames((stored) => {
        const pruned = pruneSkippedGames(stored, platform, listed);
        return Object.keys(pruned).length !== Object.keys(stored).length ? pruned : null;
    });
}

// Shares the queue with toggles and pruning, so an older write cannot undo a
// popup's request to restore every game.
export function clearSkippedGames(): Promise<void> {
    return updateSkippedGames(() => ({}));
}

// Adds or removes one game without overwriting another concurrent update.
export function setGameSkipped(key: string, isSkipped: boolean, now: Date = new Date()): Promise<void> {
    const normalized = normalizeSkipKey(key) ?? key;
    return updateSkippedGames((stored) => {
        const next = {...stored};
        if (isSkipped) next[normalized] = now.toISOString();
        else delete next[normalized];
        return next;
    });
}

// Only what skipKey() could have produced, so a malformed message can't put
// arbitrary keys in storage.
export function isSkipKey(value: unknown): value is string {
    if (typeof value !== "string") return false;
    const separator = value.indexOf(":");
    if (separator <= 0) return false;
    const platformId = value.slice(0, separator);
    return Object.values(PLATFORM_IDS).includes(platformId) && value.length > separator + 1;
}
