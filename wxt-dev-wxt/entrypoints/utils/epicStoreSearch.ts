import {EpicElement, EpicSearchResponse} from "@/entrypoints/types/epicGame.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {formatEpicFreeGame, resolveEpicSlug} from "@/entrypoints/utils/epicGames.ts";
import {isEpicMobileSlug} from "@/entrypoints/utils/epicMobileGiveaways.ts";
import {assertStoreOk, NetworkError, StoreChangedError} from "@/entrypoints/utils/network.ts";

// Epic's curated free-games feed (EPIC_API_URL) lists only Epic's own weekly
// picks. A publisher can also put a game on sale at -100% for a while (issue
// #16: "Contractor: The Clean Up Part II", Nov 2026), which only the store's
// own search finds. Signed out, with no cookies; Epic's Cloudflare answers a
// request from outside a browser with 403, but not the extension's (confirmed
// live in Chrome, Nov 2026).
export const EPIC_GRAPHQL_URL = "https://store.epicgames.com/graphql";

// A page of 100 came back as 40 (Nov 2026); there are only ever a handful,
// so a few pages are plenty, and the cap keeps a broken total from paging on.
const SALES_PAGE_SIZE = 40;
const MAX_SALES_PAGES = 5;
// price() requires a country, and whether a game is free can differ by
// country. US, like the curated feed's prices. A game not free in the user's
// own country is still never bought: the claim tab clicks only "Get".
const SALES_COUNTRY = "US";

const FULL_GAME_OFFER_TYPES: ReadonlySet<string> = new Set(["BASE_GAME", "BUNDLE"]);

export const EPIC_FREE_SALES_QUERY = `query searchStoreQuery($count: Int, $start: Int, $country: String!) {
  Catalog {
    searchStore(onSale: true, priceRange: "[0, 0]", count: $count, start: $start, sortBy: "currentPrice", sortDir: "ASC", country: $country) {
      elements {
        title description offerType productSlug
        categories { path }
        offerMappings { pageSlug pageType }
        catalogNs { mappings(pageType: "productHome") { pageSlug } }
        keyImages { type url }
        price(country: $country) { totalPrice { discountPrice originalPrice } lineOffers { appliedRules { endDate } } }
        promotions { promotionalOffers { promotionalOffers { startDate endDate discountSetting { discountPercentage } } } }
      }
      paging { count total }
    }
  }
}`;

// Free now and normally paid, i.e. on a -100% sale, and a whole game: the
// search also finds add-ons, "digital extras" and free-to-play games at 0.
function isFreeSaleOfFullGame(element: EpicElement): boolean {
  const total = element.price?.totalPrice;
  const slug = resolveEpicSlug(element);
  return FULL_GAME_OFFER_TYPES.has(element.offerType ?? "")
      && total?.discountPrice === 0
      && (total.originalPrice ?? 0) > 0
      // A claim tab on the free-games hub would find no "Get" to click.
      && slug !== ""
      // Android and iOS games come only from the mobile store, while that
      // platform's switch is on (issue #99). The search answer marks them by
      // their page's slug alone (see isEpicMobileSlug).
      && !isEpicMobileSlug(slug);
}

function priceRuleEnd(element: EpicElement): string | undefined {
  return element.price?.lineOffers?.[0]?.appliedRules?.[0]?.endDate;
}

function formatEpicSale(element: EpicElement): FreeGame {
  const game = formatEpicFreeGame(element, false);
  const hasPromotion = (element.promotions?.promotionalOffers?.length ?? 0) > 0;
  const fallbackEnd = priceRuleEnd(element);
  return hasPromotion || !fallbackEnd ? game : { ...game, endDate: new Date(fallbackEnd).toISOString() };
}

type SalesAnswer = EpicSearchResponse & {
  data?: { Catalog?: { searchStore?: { paging?: { total?: number } } } };
  errors?: { message?: string }[];
};

// One page's offers, and how many there are in all (this page's count when
// Epic doesn't say).
function readSalesPage(data: unknown): { elements: EpicElement[]; total: number } {
  const answer = data as SalesAnswer | null;
  const elements = answer?.data?.Catalog?.searchStore?.elements;
  if (!Array.isArray(elements)) {
    const reason = answer?.errors?.[0]?.message;
    const message = `Epic's store search answered without a game list${reason ? `: ${reason}` : ""}`;
    // Epic's catalog service failing behind the search, not a change (#140).
    throw isCatalogServiceFailure(reason) ? new NetworkError(message) : new StoreChangedError(message);
  }
  const total = answer?.data?.Catalog?.searchStore?.paging?.total;
  return { elements, total: typeof total === "number" ? total : elements.length };
}

// "CatalogQuery/searchStore: Request failed with status code 401". A 400 or
// 404 there would mean the query itself no longer fits: a change.
function isCatalogServiceFailure(reason: string | undefined): boolean {
  return typeof reason === "string" && /Request failed with status code (401|429|5\d\d)\b/.test(reason);
}

export function parseEpicFreeSales(data: unknown): FreeGame[] {
  return readSalesPage(data).elements.filter(isFreeSaleOfFullGame).map(formatEpicSale);
}

async function fetchSalesPage(fetchImpl: typeof fetch, start: number): Promise<{ elements: EpicElement[]; total: number }> {
  const response = assertStoreOk(await fetchImpl(EPIC_GRAPHQL_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      query: EPIC_FREE_SALES_QUERY,
      variables: { count: SALES_PAGE_SIZE, country: SALES_COUNTRY, start },
    }),
  }), "Epic's store search");
  return readSalesPage(await response.json());
}

// Every page Epic says there is, up to MAX_SALES_PAGES.
export async function fetchEpicFreeSales(fetchImpl: typeof fetch): Promise<FreeGame[]> {
  let elements: EpicElement[] = [];
  for (let page = 0; page < MAX_SALES_PAGES; page++) {
    const answer = await fetchSalesPage(fetchImpl, elements.length);
    elements = [...elements, ...answer.elements];
    if (answer.elements.length === 0 || elements.length >= answer.total) break;
    if (page === MAX_SALES_PAGES - 1) {
      console.warn(`Epic's store search lists ${answer.total} offers; only the first ${elements.length} were read`);
    }
  }
  return elements.filter(isFreeSaleOfFullGame).map(formatEpicSale);
}
