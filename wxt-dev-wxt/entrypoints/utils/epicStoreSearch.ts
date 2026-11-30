import {EpicElement, EpicSearchResponse} from "@/entrypoints/types/epicGame.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {formatEpicFreeGame, resolveEpicSlug} from "@/entrypoints/utils/epicGames.ts";
import {assertStoreOk, StoreChangedError} from "@/entrypoints/utils/network.ts";

// Epic's curated free-games feed (EPIC_API_URL) lists only Epic's own weekly
// picks. A publisher can also put a game on sale at -100% for a while (issue
// #16: "Contractor: The Clean Up Part II", Nov 2026), which only the store's
// own search finds. Signed out, with no cookies; Epic's Cloudflare answers a
// request from outside a browser with 403, but not the extension's (confirmed
// live in Chrome, Nov 2026).
export const EPIC_GRAPHQL_URL = "https://store.epicgames.com/graphql";

// A page of 100 came back as 40 (Nov 2026); there are only ever a handful.
const SALES_PAGE_SIZE = 40;
// price() requires a country, and whether a game is free can differ by
// country. US, like the curated feed's prices. A game not free in the user's
// own country is still never bought: the claim tab clicks only "Get".
const SALES_COUNTRY = "US";

const FULL_GAME_OFFER_TYPES: ReadonlySet<string> = new Set(["BASE_GAME", "BUNDLE"]);

export const EPIC_FREE_SALES_QUERY = `query searchStoreQuery($count: Int, $country: String!) {
  Catalog {
    searchStore(onSale: true, priceRange: "[0, 0]", count: $count, sortBy: "currentPrice", sortDir: "ASC", country: $country) {
      elements {
        title description offerType productSlug
        categories { path }
        offerMappings { pageSlug pageType }
        catalogNs { mappings(pageType: "productHome") { pageSlug } }
        keyImages { type url }
        price(country: $country) { totalPrice { discountPrice originalPrice } lineOffers { appliedRules { endDate } } }
        promotions { promotionalOffers { promotionalOffers { startDate endDate discountSetting { discountPercentage } } } }
      }
    }
  }
}`;

// Free now and normally paid, i.e. on a -100% sale, and a whole game: the
// search also finds add-ons, "digital extras" and free-to-play games at 0.
function isFreeSaleOfFullGame(element: EpicElement): boolean {
  const total = element.price?.totalPrice;
  return FULL_GAME_OFFER_TYPES.has(element.offerType ?? "")
      && total?.discountPrice === 0
      && (total.originalPrice ?? 0) > 0
      // A claim tab on the free-games hub would find no "Get" to click.
      && resolveEpicSlug(element) !== "";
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

export function parseEpicFreeSales(data: unknown): FreeGame[] {
  const answer = data as (EpicSearchResponse & { errors?: { message?: string }[] }) | null;
  const elements = answer?.data?.Catalog?.searchStore?.elements;
  if (!Array.isArray(elements)) {
    const reason = answer?.errors?.[0]?.message;
    throw new StoreChangedError(`Epic's store search answered without a game list${reason ? `: ${reason}` : ""}`);
  }
  return elements.filter(isFreeSaleOfFullGame).map(formatEpicSale);
}

export async function fetchEpicFreeSales(fetchImpl: typeof fetch): Promise<FreeGame[]> {
  const response = assertStoreOk(await fetchImpl(EPIC_GRAPHQL_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: EPIC_FREE_SALES_QUERY, variables: { count: SALES_PAGE_SIZE, country: SALES_COUNTRY } }),
  }), "Epic's store search");
  return parseEpicFreeSales(await response.json());
}
