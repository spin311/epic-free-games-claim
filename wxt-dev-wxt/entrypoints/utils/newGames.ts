import { FreeGame } from "@/entrypoints/types/freeGame.ts";

// The games the popup has shown, so one it hasn't is tagged "New". Only the
// popup writes it.
export const SEEN_GAMES_KEY = "seenGames";
// When the last run that reached a store ended. Unlike lastOpened (the
// schedule's), "Claim now" and "Check now" stamp it too.
export const LAST_CHECK_AT_KEY = "lastCheckAt";
// Many weeks of giveaways; the oldest go first.
export const SEEN_GAMES_LIMIT = 300;

// With the title: Prime Gaming offers without a claim page of their own all
// link to the claims page.
export function gameKey(game: FreeGame): string {
    return `${game.platform}|${game.link}|${game.title}`;
}

// The record with the given games added, or null when it already has them
// all. Games are never dropped for leaving the list: "Claim now" empties the
// lists while it runs, and a popup closed then would forget them. No record is
// started from an empty list, which may just not have loaded yet.
export function rememberSeen(seen: unknown, keys: readonly string[]): string[] | null {
    const known = Array.isArray(seen) ? seen.filter((key): key is string => typeof key === "string") : [];
    const added = [...new Set(keys)].filter((key) => !known.includes(key));
    if (added.length === 0 && (!Array.isArray(seen) || known.length === seen.length)) return null;
    return [...known, ...added].slice(-SEEN_GAMES_LIMIT);
}
