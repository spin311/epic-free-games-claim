import { FreeGame } from "@/entrypoints/types/freeGame.ts";

// What Steam's store reads to mark games "In Library": rgOwnedApps lists the account's app ids. A
// request without the session answers with empty lists. Steam lets the browser keep an answer for
// an hour, so the background asks with no-store.
export const STEAM_USERDATA_URL = "https://store.steampowered.com/dynamicstore/userdata/";

const APP_ID_RE = /\/app\/(\d+)/;

export function steamAppId(link: string): number | null {
  try {
    const match = new URL(link).pathname.match(APP_ID_RE);
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

// Null for anything but a list of app ids: an unexpected answer must not be
// read as "owns nothing" or "owns everything". An empty list is null too: it's
// the answer without the session, and would unmark a game a claim tab confirmed.
export function parseSteamOwnedApps(data: unknown): Set<number> | null {
  const owned = (data as { rgOwnedApps?: unknown } | null)?.rgOwnedApps;
  if (!Array.isArray(owned) || owned.length === 0 || !owned.every((id) => typeof id === "number")) return null;
  return new Set(owned);
}

export function markSteamOwned(games: FreeGame[], owned: ReadonlySet<number> | null): FreeGame[] {
  if (!owned) return games;
  return games.map((game) => {
    const appId = steamAppId(game.link);
    return appId !== null && owned.has(appId) ? { ...game, claimed: true } : game;
  });
}

// Without an ownership answer the last known marks stand, a claim tab's included; by app id, so
// `?snr=` and slug differences don't matter. The next answer that lists apps decides again.
export function withKnownSteamMarks(games: FreeGame[], previous: readonly FreeGame[]): FreeGame[] {
  const marked = new Set(previous.filter((game) => game?.claimed === true).map((game) => steamAppId(game.link)));
  return games.map((game) => {
    const appId = steamAppId(game.link);
    return game.claimed !== true && appId !== null && marked.has(appId) ? { ...game, claimed: true } : game;
  });
}
