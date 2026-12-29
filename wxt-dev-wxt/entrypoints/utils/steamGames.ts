import {parse} from 'node-html-parser';
import {FreeGame, GameTraits} from "@/entrypoints/types/freeGame.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {isStoreListingLink} from "@/entrypoints/utils/storeLinks.ts";
import {LoginState, readSteamLoginState} from "@/entrypoints/utils/loginState.ts";

// When a claim tab last tried each listed game, by link.
export const STEAM_CLAIM_ATTEMPTS_KEY = "steamClaimAttempts";

// When Steam last refused the search page (403), until it answers again.
export const STEAM_REFUSED_AT_KEY = "steamRefusedAt";
// Asking on may prolong a block of the user's address. Under a day, so a daily run at a fixed hour isn't
// skipped for starting a few seconds short of 24 hours.
const STEAM_REFUSAL_PAUSE_MS = 23 * 60 * 60_000;

// The time the pause ends, or null when Steam may be asked. An unreadable or future time never pauses.
export function steamPausedUntil(refusedAt: unknown, now: Date): Date | null {
  const refused = typeof refusedAt === "string" ? Date.parse(refusedAt) : NaN;
  const age = now.getTime() - refused;
  return age >= 0 && age < STEAM_REFUSAL_PAUSE_MS ? new Date(refused + STEAM_REFUSAL_PAUSE_MS) : null;
}

export const STEAM_GAMES_URL =
    "https://store.steampowered.com/search/?sort_by=Price_ASC&maxprice=free&category1=998&specials=1&ndl=1";

// The service worker has no DOM, so the fetched page is read with the same
// header selectors steam.content.ts uses on a live one.
export function parseSteamLoginState(html: string): LoginState {
  return readSteamLoginState(parse(html));
}

// Present whether or not anything is free: missing means the page changed.
export function hasSteamResultList(html: string): boolean {
  return parse(html).querySelector('div#search_result_container') !== null;
}

// A result's link carries a position token (?snr=…), and the link keys a game's claim attempts.
function withoutQuery(link: string): string {
  const url = new URL(link);
  return `${url.origin}${url.pathname}`;
}

function readIdList(value: string | null | undefined): number[] | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((id): id is number => Number.isInteger(id)) : null;
  } catch {
    return null;
  }
}

// Steam leaves data-ds-descids out of a game without content descriptors, so a row whose tags
// read fine and has none has no mature content; a row whose ids can't be read tells nothing.
// A parsed row or a live one: the store tab reads its rows from the page.
export function readRowTraits(row: {getAttribute(name: string): string | null | undefined}): GameTraits {
  const tagIds = readIdList(row.getAttribute('data-ds-tagids'));
  if (tagIds === null) return {};
  const descriptors = row.getAttribute('data-ds-descids');
  const contentDescriptorIds = descriptors == null ? [] : readIdList(descriptors);
  return contentDescriptorIds === null ? {tagIds} : {tagIds, contentDescriptorIds};
}

type SearchRow = { querySelector(selector: string): { getAttribute(name: string): string | null | undefined } | null };

// The search also returns a game whose free package is sold on another app's page, with its own price (#350).
// A price that doesn't read keeps the row, so a layout change can't empty the list.
export function isPricedSearchRow(row: SearchRow): boolean {
  return (searchRowPrice(row) ?? 0) > 0;
}

// In the currency's smallest unit; null when the row has no price that reads.
export function searchRowPrice(row: SearchRow): number | null {
  const price = row.querySelector('[data-price-final]')?.getAttribute('data-price-final') ?? '';
  return /^\d+$/.test(price) ? Number(price) : null;
}

// Null when the result container has no rows: the layout changed or the search found nothing.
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

    const link = withoutQuery(resolveUrl(href));
    if (title && isStoreListingLink(Platforms.Steam, link) && !isPricedSearchRow(node)) {
      gamesArr.push({
        link,
        img: imgRaw ? resolveUrl(imgRaw) : '',
        title,
        platform: Platforms.Steam,
        traits: readRowTraits(node),
      });
    }
    }

  return gamesArr;
}
