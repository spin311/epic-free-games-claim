export type FabLicenseSlug = "professional" | "personal";

export const FAB_LICENSE_KEY = "fabLicense";

export function readFabLicense(value: unknown): FabLicenseSlug {
  return value === "personal" ? "personal" : "professional";
}

export interface FabOffer {
  offerId: string;
  slug: string;
  // Fab's own page adds a licence whose list price is 0 to the library and sells any other, a -100% sale's too,
  // through Epic's checkout (its client's `isFree` reads the list price, Dec 21 2026).
  isListedFree: boolean;
  // The licence's name in Fab's licence menu, which is in the page's language like the listing's own answer.
  name: string | null;
}

const OFFER_ID = /^[0-9a-f]{32}$/i;

function freeOffer(licence: unknown): FabOffer | null {
  if (!licence || typeof licence !== "object") return null;
  const { slug, offerId, priceTier, name } = licence as { slug?: unknown; offerId?: unknown; priceTier?: unknown; name?: unknown };
  const tier = priceTier && typeof priceTier === "object" ? (priceTier as { discountedPrice?: unknown; price?: unknown }) : {};
  // Only the number 0 passes: a string, null or a cent never counts as free.
  if (tier.discountedPrice !== 0 || typeof slug !== "string" || typeof offerId !== "string" || !OFFER_ID.test(offerId)) return null;
  return { offerId, slug, isListedFree: tier.price === 0, name: typeof name === "string" && name.trim() ? name.trim() : null };
}

export function pickFreeOffer(listing: unknown, preferred: FabLicenseSlug): FabOffer | null {
  const licences = listing && typeof listing === "object" ? (listing as { licenses?: unknown }).licenses : undefined;
  if (!Array.isArray(licences)) return null;
  const offers = licences.map(freeOffer).filter((offer): offer is FabOffer => offer !== null);
  return offers.find((offer) => offer.slug === preferred) ?? offers[0] ?? null;
}

// `discountedPrice` is null on a licence that isn't discounted; only the number 0 is free.
export type PricedLicence = Record<string, unknown> & {
  priceTier: Record<string, unknown> & { discountedPrice: number | null };
};

// A discounted price, or none beside a numeric list price (a sale that ended, a permanently free listing). A
// "reference only" licence has neither. The free list and the claim both read a listing only when some licence
// has a readable price.
export function hasReadablePrice(licence: unknown): licence is PricedLicence {
  if (!licence || typeof licence !== "object") return false;
  const tier = (licence as { priceTier?: unknown }).priceTier;
  if (!tier || typeof tier !== "object") return false;
  const { discountedPrice, price } = tier as { discountedPrice?: unknown; price?: unknown };
  return typeof discountedPrice === "number" || (discountedPrice === null && typeof price === "number");
}

// A listing that does not read this way is a changed page, not a sale that ended.
export function readsAsFabListing(listing: unknown, uid: string): boolean {
  if (!listing || typeof listing !== "object") return false;
  const { uid: listed, licenses } = listing as { uid?: unknown; licenses?: unknown };
  if (typeof listed !== "string" || listed.toLowerCase() !== uid.toLowerCase() || !Array.isArray(licenses)) return false;
  return licenses.some(hasReadablePrice);
}
