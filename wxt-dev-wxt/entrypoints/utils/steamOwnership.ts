import { FreeGame } from "@/entrypoints/types/freeGame.ts";

// What Steam's store reads to mark games "In Library": rgOwnedApps lists the account's app ids. A
// request without the session answers with empty lists.
export const STEAM_USERDATA_URL = "https://store.steampowered.com/dynamicstore/userdata/";
// The list can lag a moment behind a license Steam has just added.
export const STEAM_OWNERSHIP_RECHECK_MS = 3_000;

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
// read as "owns nothing" or "owns everything".
export function parseSteamOwnedApps(data: unknown): Set<number> | null {
  const owned = (data as { rgOwnedApps?: unknown } | null)?.rgOwnedApps;
  if (!Array.isArray(owned) || !owned.every((id) => typeof id === "number")) return null;
  return new Set(owned);
}

export function markSteamOwned(games: FreeGame[], owned: ReadonlySet<number> | null): FreeGame[] {
  if (!owned) return games;
  return games.map((game) => {
    const appId = steamAppId(game.link);
    return appId !== null && owned.has(appId) ? { ...game, claimed: true } : game;
  });
}

// The marks the popup shows. An empty list is what Steam answers without the session, so the last known marks
// stay on show (#426); never for claims, since an account that owns nothing answers the same. A list with apps
// decides: a refund or another account takes a mark away.
export function withShownSteamMarks(games: FreeGame[], owned: ReadonlySet<number> | null, previous: readonly FreeGame[]): FreeGame[] {
  return owned && owned.size > 0 ? markSteamOwned(games, owned) : withLastSteamMarks(games, previous);
}

// By app id, since the same game's links differ in `?snr=` and slug; a link without one, by the link.
export function withLastSteamMarks(games: FreeGame[], previous: readonly FreeGame[]): FreeGame[] {
  const gameKey = (game: FreeGame) => steamAppId(game.link) ?? game.link;
  const marked = new Set(previous.filter((game) => game?.claimed === true).map(gameKey));
  return games.map((game) => marked.has(gameKey(game)) ? { ...game, claimed: true } : game);
}
