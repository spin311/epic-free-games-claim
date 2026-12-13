import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {EPIC_PRODUCT_BASE} from "@/entrypoints/utils/epicGames.ts";
import {assertStoreOk, StoreChangedError} from "@/entrypoints/utils/network.ts";

// Epic's weekly mobile giveaway (Android everywhere, iOS in the EU) is only in its mobile store. Each
// platform's copy has its own web product page, where it's claimed like any free game ("Get").
export const EPIC_MOBILE_PLATFORMS = ["android", "ios"] as const satisfies readonly NonNullable<FreeGame["mobilePlatform"]>[];
export type EpicMobilePlatform = typeof EPIC_MOBILE_PLATFORMS[number];

const PLATFORM_NAMES: Record<EpicMobilePlatform, string> = { android: "Android", ios: "iOS" };

// "Epic's iOS store": how a failure names where it happened.
export function epicMobileStoreName(platform: EpicMobilePlatform): string {
  return `Epic's ${PLATFORM_NAMES[platform]} store`;
}

// The title, the platform, then the 6-hex hash newer Epic slugs end with (the canary checks it each
// week). A PC game whose name ends in "Android" or "iOS" would match too: none is known.
const MOBILE_SLUG = /-(?:android|ios)-[0-9a-f]{6}$/i;

// The store search drops these: mobile games come only from here.
export function isEpicMobileSlug(slug: string): boolean {
  return MOBILE_SLUG.test(slug);
}

const DISCOVER_URL = "https://egs-platform-service.store.epicgames.com/api/v2/public/discover/home";
// The shelf holding the week's free games (topicId "mobile-<platform>-free-game").
const FREE_GAME_MODULE = "freeGame";

// country is required (400 without), and the US answer lists the iOS giveaway too.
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

// Purchase states are listed ahead of time (the giveaway's Claim, then a Purchase once it ends); the
// current one is the last started, or the first when a clock running behind sees none started.
function currentPurchase(purchases: readonly Purchase[], now: Date): { current: Purchase; next?: Purchase } | null {
  const ordered = [...purchases].sort((a, b) => effectiveAt(a) - effectiveAt(b));
  if (ordered.length === 0) return null;
  const started = ordered.filter((purchase) => effectiveAt(purchase) <= now.getTime()).length;
  const index = Math.max(started - 1, 0);
  return { current: ordered[index], next: ordered[index + 1] };
}

// Free-to-play games have neither a sale end nor a next state.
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
    // The claim tab reads it (see isEpicIosGiveaway).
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

export async function fetchEpicMobileGiveaways(
    fetchImpl: typeof fetch,
    platform: EpicMobilePlatform,
    now: Date
): Promise<FreeGame[]> {
  const response = assertStoreOk(await fetchImpl(epicMobileDiscoverUrl(platform)), epicMobileStoreName(platform));
  return parseEpicMobileGiveaways(await response.json(), platform, now);
}
