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

// A listing that does not read this way is a changed page, not a sale that ended.
export function readsAsFabListing(listing: unknown, uid: string): boolean {
  if (!listing || typeof listing !== "object") return false;
  const { uid: listed, licenses } = listing as { uid?: unknown; licenses?: unknown };
  if (typeof listed !== "string" || listed.toLowerCase() !== uid.toLowerCase() || !Array.isArray(licenses)) return false;
  return licenses.every((licence) => {
    const tier = licence && typeof licence === "object" ? (licence as { priceTier?: unknown }).priceTier : null;
    if (!tier || typeof tier !== "object") return false;
    const discounted = (tier as { discountedPrice?: unknown }).discountedPrice;
    return discounted === null || typeof discounted === "number";
  });
}
