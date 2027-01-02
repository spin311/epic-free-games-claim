import { parse } from "node-html-parser";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import type { FreeGame, GameTraits } from "@/entrypoints/types/freeGame.ts";
import { assertStoreOk, StoreChangedError, StoreRefusedError } from "@/entrypoints/utils/network.ts";
import { readRowTraits } from "@/entrypoints/utils/steamGames.ts";
import type { SkipRules } from "@/entrypoints/utils/skipRules.ts";

// Most stores tell little about a game, so the skip rules borrow what Steam says about the same title.
export const STEAM_MATCHES_KEY = "steamMatches";
export const STEAM_SEARCH_PAUSED_UNTIL_KEY = "steamSearchPausedUntil";

// Steam answered 429 after about 100 quick requests (Dec 2026).
export const STEAM_SEARCH_SPACING_MS = 4_000;
export const STEAM_SEARCH_WAIT_MS = 120_000;
// Chrome stops an idle worker after 30 s, and a pending request doesn't count as work.
export const STEAM_SEARCH_TIMEOUT_MS = 15_000;
export const MAX_FAILED_SEARCHES_IN_A_ROW = 2;
export const STEAM_SEARCH_PAUSE_MS = 60 * 60_000;
const DAY_MS = 86_400_000;
const MATCH_MAX_AGE_MS = 14 * DAY_MS;

export interface SteamMatch {
  at: string;
  // steamAppId is null when Steam has no single game with the title.
  traits: GameTraits & { steamAppId: number | null };
}

export type SteamMatches = Readonly<Record<string, SteamMatch>>;

// Without ignore_preferences, Steam leaves adult-only games out for a visitor who isn't signed in.
export function steamTitleSearchUrl(title: string): string {
  const query = new URLSearchParams({ term: searchTitle(title), category1: "998", infinite: "1", count: "25", l: "english", cc: "US", ignore_preferences: "1" });
  return `https://store.steampowered.com/search/results/?${query}`;
}

// The extension adds these endings to Epic's mobile giveaways itself.
function searchTitle(title: string): string {
  return title.replace(/ \((?:Android|iOS)\)$/, "").trim();
}

function comparableTitle(title: string): string {
  return searchTitle(title).replace(/[™®©]/g, "").replace(/&/g, " and ").normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

// Steam's own games carry their traits, and Fab lists assets, not games.
export function matchKey(game: FreeGame): string | null {
  if (game.platform === Platforms.Steam || game.platform === Platforms.Fab) return null;
  return comparableTitle(game.title) || null;
}

function readReviews(tooltip: string | undefined): Pick<GameTraits, "positivePercent" | "reviewCount"> {
  const match = /(\d{1,3})% of the ([\d,]+) user reviews/.exec(tooltip ?? "");
  return match ? { positivePercent: Number(match[1]), reviewCount: Number(match[2].replace(/,/g, "")) } : {};
}

// Only a single row with the same title counts: a remake can share its original's.
export function readSteamTitleTraits(answer: unknown, title: string): SteamMatch["traits"] {
  const { results_html: html, total_count: total } = (answer ?? {}) as { results_html?: unknown; total_count?: unknown };
  if (typeof html !== "string") throw new StoreChangedError("Steam's title search has no result list");
  const all = parse(html).querySelectorAll("a.search_result_row");
  if (all.length === 0 && typeof total === "number" && total > 0) throw new StoreChangedError("Steam's title search has no readable results");
  const wanted = comparableTitle(title);
  const rows = all.filter((row) => /^\d+$/.test(row.getAttribute("data-ds-appid") ?? "")
      && comparableTitle(row.querySelector("span.title")?.text ?? "") === wanted);
  if (rows.length !== 1) return { steamAppId: null };
  const [row] = rows;
  return {
    ...readRowTraits(row),
    ...readReviews(row.querySelector(".search_review_summary")?.getAttribute("data-tooltip-html")),
    steamAppId: Number(row.getAttribute("data-ds-appid")),
  };
}

export async function fetchSteamTitleTraits(title: string, fetchImpl: typeof fetch): Promise<SteamMatch["traits"]> {
  const what = "Steam's title search";
  // Without cookies: the user's own Steam preferences would hide some games.
  const response = await fetchImpl(steamTitleSearchUrl(title), { credentials: "omit" });
  if (response.status === 429 || response.status === 403) throw new StoreRefusedError(`${what} answered ${response.status}`);
  return readSteamTitleTraits(await assertStoreOk(response, what).json(), title);
}

function ageOf(match: SteamMatch, now: Date): number {
  return now.getTime() - Date.parse(match.at);
}

export function readSteamMatches(stored: unknown, now: Date): SteamMatches {
  if (typeof stored !== "object" || stored === null || Array.isArray(stored)) return {};
  return Object.fromEntries(Object.entries(stored as Record<string, Partial<SteamMatch> | null>).filter((entry): entry is [string, SteamMatch] => {
    const match = entry[1];
    return typeof match?.at === "string" && typeof match.traits === "object" && match.traits !== null
        && ageOf(match as SteamMatch, now) < MATCH_MAX_AGE_MS;
  }));
}

export function withSteamMatch(matches: SteamMatches, key: string, traits: SteamMatch["traits"], now: Date): SteamMatches {
  const earlier = matches[key]?.traits;
  const aiDisclosure = earlier && earlier.steamAppId === traits.steamAppId ? earlier.aiDisclosure : undefined;
  return { ...matches, [key]: { at: now.toISOString(), traits: { ...(aiDisclosure !== undefined && { aiDisclosure }), ...traits } } };
}

// A new game's reviews come in during its giveaway, and a game can reach Steam meanwhile: both are asked again
// after a day. Titles never asked come first.
export function titlesToLookUp(games: readonly FreeGame[], matches: SteamMatches, rules: SkipRules, now: Date): { key: string; title: string }[] {
  const needsReviews = rules.minPositivePercent !== null || (rules.minReviews ?? null) !== null;
  const due = new Map<string, string>();
  for (const game of games) {
    const key = matchKey(game);
    if (key === null || game.claimed === true || game.future === true || due.has(key)) continue;
    const match = matches[key];
    const isOld = match !== undefined && !(ageOf(match, now) >= 0 && ageOf(match, now) < DAY_MS);
    if (!match || (isOld && (match.traits.steamAppId === null || needsReviews))) due.set(key, game.title);
  }
  const titles = [...due].map(([key, title]) => ({ key, title }));
  return [...titles.filter(({ key }) => !matches[key]), ...titles.filter(({ key }) => matches[key])];
}

// Steam's answer comes first; what it leaves out stays as the store itself said.
export function withSteamMatches(games: readonly FreeGame[], matches: SteamMatches): FreeGame[] {
  return games.map((game) => {
    const key = matchKey(game);
    const steam = key === null ? undefined : matches[key]?.traits;
    if (!steam) return game;
    const { coveredTagIds, ...own } = game.traits ?? {};
    const keepsOwnTags = steam.tagIds === undefined && coveredTagIds !== undefined;
    return { ...game, traits: { ...own, ...(keepsOwnTags && { coveredTagIds }), ...steam } };
  });
}

// A time further off than a pause lasts (the clock set back) holds nothing.
export function isSteamSearchPaused(pausedUntil: unknown, now: Date): boolean {
  const left = (typeof pausedUntil === "string" ? Date.parse(pausedUntil) : NaN) - now.getTime();
  return left > 0 && left <= STEAM_SEARCH_PAUSE_MS;
}
