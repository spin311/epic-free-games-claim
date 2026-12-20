export type FabLicenseSlug = "professional" | "personal";

export const FAB_LICENSE_KEY = "fabLicense";

export function readFabLicense(value: unknown): FabLicenseSlug {
  return value === "personal" ? "personal" : "professional";
}

export interface FabOffer {
  offerId: string;
  slug: string;
}

const OFFER_ID = /^[0-9a-f]{32}$/i;

function freeOffer(licence: unknown): FabOffer | null {
  if (!licence || typeof licence !== "object") return null;
  const { slug, offerId, priceTier } = licence as { slug?: unknown; offerId?: unknown; priceTier?: unknown };
  const discounted = priceTier && typeof priceTier === "object" ? (priceTier as { discountedPrice?: unknown }).discountedPrice : undefined;
  // Only the number 0 passes: a string, null or a cent never counts as free.
  if (discounted !== 0 || typeof slug !== "string" || typeof offerId !== "string" || !OFFER_ID.test(offerId)) return null;
  return { offerId, slug };
}

export function pickFreeOffer(listing: unknown, preferred: FabLicenseSlug): FabOffer | null {
  const licences = listing && typeof listing === "object" ? (listing as { licenses?: unknown }).licenses : undefined;
  if (!Array.isArray(licences)) return null;
  const offers = licences.map(freeOffer).filter((offer): offer is FabOffer => offer !== null);
  return offers.find((offer) => offer.slug === preferred) ?? offers[0] ?? null;
}

export type PricedLicence = Record<string, unknown> & { priceTier: Record<string, unknown> & { discountedPrice: number } };

// A licence can carry no price (`null` on a "reference only" licence beside priced ones). The free list and the
// claim both read a listing only when one of its licences has a numeric price.
export function hasNumericPrice(licence: unknown): licence is PricedLicence {
  if (!licence || typeof licence !== "object") return false;
  const tier = (licence as { priceTier?: unknown }).priceTier;
  return !!tier && typeof tier === "object" && typeof (tier as { discountedPrice?: unknown }).discountedPrice === "number";
}

// A listing that does not read this way is a changed page, not a sale that ended.
export function readsAsFabListing(listing: unknown, uid: string): boolean {
  if (!listing || typeof listing !== "object") return false;
  const { uid: listed, licenses } = listing as { uid?: unknown; licenses?: unknown };
  if (typeof listed !== "string" || listed.toLowerCase() !== uid.toLowerCase() || !Array.isArray(licenses)) return false;
  return licenses.some(hasNumericPrice);
}
