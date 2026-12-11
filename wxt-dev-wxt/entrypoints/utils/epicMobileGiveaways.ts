import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {EPIC_PRODUCT_BASE} from "@/entrypoints/utils/epicGames.ts";
import {assertStoreOk, StoreChangedError} from "@/entrypoints/utils/network.ts";

// Epic gives away a mobile game every week (Android everywhere, iOS in the EU), shown only in its
// mobile store, never in the curated free-games feed. Each platform's copy is its own offer with its
// own web product page, claimed like any free game ("Get") when signed in.
export const EPIC_MOBILE_PLATFORMS = ["android", "ios"] as const satisfies readonly NonNullable<FreeGame["mobilePlatform"]>[];
export type EpicMobilePlatform = typeof EPIC_MOBILE_PLATFORMS[number];

const PLATFORM_NAMES: Record<EpicMobilePlatform, string> = { android: "Android", ios: "iOS" };

// "Epic's iOS store": how a failure names where it happened.
export function epicMobileStoreName(platform: EpicMobilePlatform): string {
  return `Epic's ${PLATFORM_NAMES[platform]} store`;
}

// A mobile product page's slug: the title, the platform, then the 6-character hash newer Epic slugs
// end with. The canary checks it on each week's giveaways. A PC game whose name ends in "Android" or
// "iOS" would match too: none is known.
const MOBILE_SLUG = /-(?:android|ios)-[0-9a-f]{6}$/i;

// Whether a product page is an Android or iOS game's. The store search drops those: mobile games
// come only from here.
export function isEpicMobileSlug(slug: string): boolean {
  return MOBILE_SLUG.test(slug);
}

const DISCOVER_URL = "https://egs-platform-service.store.epicgames.com/api/v2/public/discover/home";
// The shelf holding the week's free games (topicId "mobile-<platform>-free-game").
const FREE_GAME_MODULE = "freeGame";

// country is required (400 without), and the US answer lists the iOS
// giveaway too.
export function epicMobileDiscoverUrl(platform: EpicMobilePlatform): string {
  const params = new URLSearchParams({ count: "10", country: "US", locale: "en", platform, start: "0", store: "EGS" });
  return `${DISCOVER_URL}?${params}`;
}

type Purchase = {
  purchaseType?: string;
  purchaseStateEffectiveDate?: string;
  discount?: { discountEndDate?: string };
};

type MobileOffer = {
  content?: {
    title?: string;
    mapping?: { slug?: string };
    media?: { card16x9?: { imageSrc?: string }; appIcon?: { imageSrc?: string } };
    purchase?: Purchase[];
  };
};

type DiscoverModule = { type?: string; offers?: unknown };

function effectiveAt(purchase: Purchase): number {
  const time = new Date(purchase.purchaseStateEffectiveDate ?? 0).getTime();
  return Number.isFinite(time) ? time : 0;
}

// An offer's purchase states are listed ahead of time, each from its effective date on: the Claim,
// then a Purchase once it ends. The current one is the last that has started. The Claim's date is
// about the time of the answer, so a clock running behind sees none started: then it's the first.
function currentPurchase(purchases: readonly Purchase[], now: Date): { current: Purchase; next?: Purchase } | null {
  const ordered = [...purchases].sort((a, b) => effectiveAt(a) - effectiveAt(b));
  if (ordered.length === 0) return null;
  const started = ordered.filter((purchase) => effectiveAt(purchase) <= now.getTime()).length;
  const index = Math.max(started - 1, 0);
  return { current: ordered[index], next: ordered[index + 1] };
}

// When the giveaway ends: the sale's end, else when the next state starts.
// Free-to-play games have neither.
function claimEnd(current: Purchase, next: Purchase | undefined): string | undefined {
  const end = current.discount?.discountEndDate ?? next?.purchaseStateEffectiveDate;
  return end ? new Date(end).toISOString() : undefined;
}

function formatMobileGiveaway(offer: MobileOffer, platform: EpicMobilePlatform, now: Date): FreeGame | null {
  const content = offer.content;
  const slug = content?.mapping?.slug?.trim();
  const title = content?.title?.trim();
  const state = currentPurchase(content?.purchase ?? [], now);
  if (!slug || !title || state?.current.purchaseType !== "Claim") return null;

  const endDate = claimEnd(state.current, state.next);
  return {
    // Each platform's copy has a page of its own: the name says which.
    title: `${title} (${PLATFORM_NAMES[platform]})`,
    platform: Platforms.Epic,
    link: `${EPIC_PRODUCT_BASE}/p/${slug}`,
    // Wide first, like Epic's other games: the popup's cards are landscape.
    img: content?.media?.card16x9?.imageSrc || content?.media?.appIcon?.imageSrc || "/icon/128.png",
    ...(endDate ? { endDate } : {}),
    mobilePlatform: platform,
  };
}

export function parseEpicMobileGiveaways(data: unknown, platform: EpicMobilePlatform, now: Date): FreeGame[] {
  const modules = (data as { data?: unknown } | null)?.data;
  if (!Array.isArray(modules)) {
    throw new StoreChangedError(`${epicMobileStoreName(platform)} answered without its shelves`);
  }
  const shelf = (modules as DiscoverModule[]).find((module) => module?.type === FREE_GAME_MODULE);
  // A week without a giveaway may simply have no such shelf.
  if (!shelf) return [];
  if (!Array.isArray(shelf.offers)) {
    throw new StoreChangedError(`Epic's ${PLATFORM_NAMES[platform]} free-games shelf has no offer list`);
  }
  return (shelf.offers as MobileOffer[])
      .map((offer) => formatMobileGiveaway(offer, platform, now))
      .filter((game): game is FreeGame => game !== null);
}

// One platform's giveaways, asked apart from the other so one failing still lists the other's.
export async function fetchEpicMobileGiveaways(
    fetchImpl: typeof fetch,
    platform: EpicMobilePlatform,
    now: Date
): Promise<FreeGame[]> {
  const response = assertStoreOk(await fetchImpl(epicMobileDiscoverUrl(platform)), epicMobileStoreName(platform));
  return parseEpicMobileGiveaways(await response.json(), platform, now);
}
