import { assertStoreOk, StoreChangedError } from "@/entrypoints/utils/network.ts";
import { FreeGame } from "@/entrypoints/types/freeGame.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";

// The front page's "Limited-Time Free" row: public JSON, the same assets as FAB_FREE_PAGE_URL lists.
export const FAB_BLADE_URL = "https://www.fab.com/i/blades/free_content_blade";
export const FAB_FREE_PAGE_URL = "https://www.fab.com/limited-time-free";
export const FAB_LOGIN_URL = "https://www.fab.com/login";

export const FAB_GAMES_KEY = "fabGames";
export const FAB_CLAIMED_KEY = "fabClaimed";
export const FAB_CLAIM_ATTEMPTS_KEY = "fabClaimAttempts";

const FAB_ORIGIN = "https://www.fab.com";
const UUID_PATTERN = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const UUID = new RegExp(`^${UUID_PATTERN}$`, "i");
const LISTING_PATH = new RegExp(`^/listings/(${UUID_PATTERN})/?$`, "i");
// Covers the card's 104 px at three times density, the size cardImage.ts asks Epic's CDN for.
const CARD_IMAGE_WIDTH = 320;

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function fabListingLink(uid: string): string {
  return `${FAB_ORIGIN}/listings/${uid}`;
}

// The key of the claim records; null for any page but a listing's. Lower case, as the parser reads uids, so
// records always match.
export function fabListingUid(link: string | undefined): string | null {
  try {
    const url = new URL(link ?? "");
    if (url.origin !== FAB_ORIGIN) return null;
    return LISTING_PATH.exec(url.pathname)?.[1].toLowerCase() ?? null;
  } catch {
    return null;
  }
}

// Signed in it answers 200, signed out 401.
export function fabListingsStatesUrl(uid: string): string {
  return `${FAB_ORIGIN}/i/users/me/listings-states?listing_ids=${uid}`;
}

type PricedLicence = Json & { priceTier: Json & { discountedPrice: number } };

// A licence can carry no price (`null` on a "reference only" licence beside priced ones).
function hasReadablePrice(licence: unknown): licence is PricedLicence {
  return isObject(licence) && isObject(licence.priceTier) && typeof licence.priceTier.discountedPrice === "number";
}

function earliestDate(values: readonly unknown[]): string | undefined {
  const dates = values.filter((value): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value)));
  return dates.reduce<string | undefined>((earliest, date) =>
    earliest === undefined || Date.parse(date) < Date.parse(earliest) ? date : earliest, undefined);
}

function cardImage(thumbnails: unknown): string {
  const thumbnail = Array.isArray(thumbnails) && isObject(thumbnails[0]) ? thumbnails[0] : null;
  if (!thumbnail) return "";
  const images = (Array.isArray(thumbnail.images) ? thumbnail.images : [])
      .filter((image): image is { url: string; width: number } =>
          isObject(image) && typeof image.url === "string" && typeof image.width === "number");
  const closest = images.reduce<{ url: string; width: number } | null>((best, image) =>
      best === null || Math.abs(image.width - CARD_IMAGE_WIDTH) < Math.abs(best.width - CARD_IMAGE_WIDTH) ? image : best, null);
  if (closest) return closest.url;
  return typeof thumbnail.mediaUrl === "string" ? thumbnail.mediaUrl : "";
}

// Null for a listing with no licence free right now.
function parseListing(tile: unknown): FreeGame | null {
  const listing = isObject(tile) ? tile.listing : undefined;
  if (!isObject(listing)) throw new StoreChangedError("Fab's free content list has a tile without a listing");
  const { uid: rawUid, title, licenses } = listing;
  if (typeof rawUid !== "string" || !UUID.test(rawUid)) throw new StoreChangedError("Fab's free content list has a listing without a uid");
  const uid = rawUid.toLowerCase();
  if (typeof title !== "string") throw new StoreChangedError(`Fab's listing ${uid} has no title`);
  if (!Array.isArray(licenses) || licenses.length === 0) throw new StoreChangedError(`Fab's listing ${uid} has no licences`);

  // With no price read at all, Fab's answer changed: listing nothing would look like an empty period.
  const priced = licenses.filter(hasReadablePrice);
  if (priced.length === 0) throw new StoreChangedError(`Fab's listing ${uid} has no licence with a numeric price`);
  // Only the number 0: a claim must never cost.
  const free = priced.filter((licence) => licence.priceTier.discountedPrice === 0);
  if (free.length === 0) return null;
  const sellerName = isObject(listing.user) ? listing.user.sellerName : undefined;
  return {
    title,
    platform: Platforms.Fab,
    link: fabListingLink(uid),
    img: cardImage(listing.thumbnails),
    description: typeof sellerName === "string" ? sellerName : undefined,
    startDate: earliestDate(free.map((licence) => licence.priceTier.discountStartDate)),
    endDate: earliestDate(free.map((licence) => licence.priceTier.discountEndDate)),
  };
}

// An empty `tiles` is a period with nothing free, not a change.
export function parseFabFreeContent(json: unknown): FreeGame[] {
  if (!isObject(json) || !Array.isArray(json.tiles)) throw new StoreChangedError("Fab's free content list has no tiles");
  return json.tiles.map(parseListing).filter((game): game is FreeGame => game !== null);
}

export async function fetchFabFreeContent(fetchImpl: typeof fetch): Promise<FreeGame[]> {
  const response = assertStoreOk(await fetchImpl(FAB_BLADE_URL, { credentials: "omit" }), "Fab's free content list");
  return parseFabFreeContent(await response.json());
}

// Only a mark for the popup and problem reports, as withIndieGalaClaimStatus.
export function withFabClaimStatus(listed: readonly FreeGame[], claimedUids: readonly string[]): FreeGame[] {
  const claimed = new Set(claimedUids.map((uid) => uid.toLowerCase()));
  return listed.map((game) => {
    const uid = fabListingUid(game.link);
    return uid !== null && claimed.has(uid) ? { ...game, claimed: true } : game;
  });
}
