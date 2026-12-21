import {EpicElement, EpicSearchResponse} from "@/entrypoints/types/epicGame.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {formatEpicFreeGame, resolveEpicSlug} from "@/entrypoints/utils/epicGames.ts";
import {isEpicMobileSlug} from "@/entrypoints/utils/epicMobileGiveaways.ts";
import {isBlockedInCountry} from "@/entrypoints/utils/epicRegion.ts";
import {assertStoreOk, NetworkError, StoreChangedError} from "@/entrypoints/utils/network.ts";

// The curated feed lists only Epic's weekly picks; a publisher's -100% sale shows only in the store's
// own search. Epic's Cloudflare answers requests from outside a browser with 403, but not the extension's.
export const EPIC_GRAPHQL_URL = "https://store.epicgames.com/graphql";

// Epic returns at most 40 per page. Free sales are a handful, and the page cap
// keeps a broken total from paging on.
const SALES_PAGE_SIZE = 40;
const MAX_SALES_PAGES = 5;
// price() needs a country, and freeness can differ by country (US, like the curated feed). A game
// not free in the user's country is still never bought: its claim tab orders only on a free total.
const SALES_COUNTRY = "US";

const FULL_GAME_OFFER_TYPES: ReadonlySet<string> = new Set(["BASE_GAME", "BUNDLE"]);

export const EPIC_FREE_SALES_QUERY = `query searchStoreQuery($count: Int, $start: Int, $country: String!) {
  Catalog {
    searchStore(onSale: true, priceRange: "[0, 0]", count: $count, start: $start, sortBy: "currentPrice", sortDir: "ASC", country: $country) {
      elements {
        title description offerType productSlug countriesBlacklist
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
      // Mobile games come only from the mobile store, while that platform's switch is on;
      // the search marks them by their page's slug alone.
      && !isEpicMobileSlug(slug);
}

function priceRuleEnd(element: EpicElement): string | undefined {
  return element.price?.lineOffers?.[0]?.appliedRules?.[0]?.endDate;
}

// A sale blocked in the visitor's country would only meet Epic's region gate in its claim tab.
function formatEpicSale(element: EpicElement, country: string | null): FreeGame {
  const game = { ...formatEpicFreeGame(element, false), epicSale: true };
  const hasPromotion = (element.promotions?.promotionalOffers?.length ?? 0) > 0;
  const fallbackEnd = priceRuleEnd(element);
  const dated = hasPromotion || !fallbackEnd ? game : { ...game, endDate: new Date(fallbackEnd).toISOString() };
  return isBlockedInCountry(element.countriesBlacklist, country) ? { ...dated, unavailable: true } : dated;
}

type SalesAnswer = EpicSearchResponse & {
  data?: { Catalog?: { searchStore?: { paging?: { total?: number } } } };
  errors?: { message?: string }[];
};

function readSalesPage(data: unknown): { elements: EpicElement[]; total: number } {
  const answer = data as SalesAnswer | null;
  const elements = answer?.data?.Catalog?.searchStore?.elements;
  if (!Array.isArray(elements)) {
    const reason = answer?.errors?.[0]?.message;
    const message = `Epic's store search answered without a game list${reason ? `: ${reason}` : ""}`;
    // Epic's catalog service failing behind the search, not a change.
    throw isCatalogServiceFailure(reason) ? new NetworkError(message) : new StoreChangedError(message);
  }
  const total = answer?.data?.Catalog?.searchStore?.paging?.total;
  return { elements, total: typeof total === "number" ? total : elements.length };
}

// "CatalogQuery/searchStore: Request failed with status code 401". A 403 is a refusal for now, as from Epic's
// other services (#352). A 400 or 404 there would mean the query itself no longer fits: a change.
function isCatalogServiceFailure(reason: string | undefined): boolean {
  return typeof reason === "string" && /Request failed with status code (401|403|429|5\d\d)\b/.test(reason);
}

export function parseEpicFreeSales(data: unknown): FreeGame[] {
  return readSalesPage(data).elements.filter(isFreeSaleOfFullGame).map((element) => formatEpicSale(element, null));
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

// `visitorCountry` is asked alongside the search (fetchEpicVisitorCountry).
export async function fetchEpicFreeSales(
    fetchImpl: typeof fetch,
    visitorCountry: PromiseLike<string | null> | string | null = null
): Promise<FreeGame[]> {
  let elements: EpicElement[] = [];
  for (let page = 0; page < MAX_SALES_PAGES; page++) {
    const answer = await fetchSalesPage(fetchImpl, elements.length);
    elements = [...elements, ...answer.elements];
    if (answer.elements.length === 0 || elements.length >= answer.total) break;
    if (page === MAX_SALES_PAGES - 1) {
      console.warn(`Epic's store search lists ${answer.total} offers; only the first ${elements.length} were read`);
    }
  }
  const country = await visitorCountry;
  return elements.filter(isFreeSaleOfFullGame).map((element) => formatEpicSale(element, country));
}
