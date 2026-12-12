import {parse} from 'node-html-parser';
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {LoginState, readSteamLoginState} from "@/entrypoints/utils/loginState.ts";

// When a claim tab last tried each listed game, by link (see claimSteamGames).
export const STEAM_CLAIM_ATTEMPTS_KEY = "steamClaimAttempts";

export const STEAM_GAMES_URL =
    "https://store.steampowered.com/search/?sort_by=Price_ASC&maxprice=free&category1=998&specials=1&ndl=1";

// The service worker has no DOM, so the fetched page is read with the same
// header selectors steam.content.ts uses on a live one.
export function parseSteamLoginState(html: string): LoginState {
  return readSteamLoginState(parse(html));
}

// The search page's result list, present whether or not anything is free.
// Missing means the page changed (or isn't the search page at all).
export function hasSteamResultList(html: string): boolean {
  return parse(html).querySelector('div#search_result_container') !== null;
}

// A search result's link carries a navigation token (?snr=…) that encodes
// its position on the page; the link keys a game's claim attempts, so it's
// kept without the query.
function withoutQuery(link: string): string {
  const url = new URL(link);
  return `${url.origin}${url.pathname}`;
}

// Parses the free-games search page; null when the result container has no rows
// (the page layout changed or the search returned nothing).
export function parseSteamFreeGames(html: string): FreeGame[] | null {
  const root = parse(html);

  const resolveUrl = (u: string) =>
      u ? new URL(u, 'https://store.steampowered.com').toString() : '';

  const container = root.querySelector('div#search_result_container');
  const freeGameNodes = container
      ? container.querySelectorAll('a.search_result_row')
      : [];
  if (freeGameNodes.length === 0) return null;

  const gamesArr: FreeGame[] = [];

  for (const node of freeGameNodes) {
    const href = node.getAttribute('href') ?? '';
    const title = node.querySelector('span.title')?.text?.trim() ?? '';

    const imgEl = node.querySelector('img');
    const imgRaw =
        imgEl?.getAttribute('src')?.trim() ||
        imgEl?.getAttribute('data-src')?.trim() ||
        imgEl?.getAttribute('data-lazy')?.trim() ||
        '';

    if (href && title) {
      gamesArr.push({
        link: withoutQuery(resolveUrl(href)),
        img: imgRaw ? resolveUrl(imgRaw) : '',
        title,
        platform: Platforms.Steam,
      });
    }
    }

  return gamesArr;
}
