import {EpicElement, EpicKeyImage} from "@/entrypoints/types/epicGame.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import type {ClaimAttempts} from "@/entrypoints/utils/primeGamingApi.ts";

export const EPIC_API_URL = "https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=en-US";
export const EPIC_GAMES_URL =
    "https://store.epicgames.com/";
// Product pages are built on store.epicgames.com rather than
// www.epicgames.com/store/...: the www form is a redirect, and Epic bounces
// some slugs onto /site/... paths that 404 *and* fall outside the Epic content
// script's match patterns, so the claim tab ends up with no script injected.
export const EPIC_PRODUCT_BASE = "https://store.epicgames.com/en-US";
export const EPIC_FREE_GAMES_URL = "https://store.epicgames.com/en-US/free-games";

// Product keys ("p/<slug>") of the free games a claim tab confirmed as claimed
// or already owned. Written by epic.content.ts; read (and pruned to what's
// still free) by the background, which retries every other listed game.
export const EPIC_CLAIMED_KEY = "epicClaimed";

// Product keys of the free games a claim tab found behind Epic's region gate
// (#103, #106): runs don't open them again while they're listed. Written and
// pruned by the background.
export const EPIC_UNAVAILABLE_KEY = "epicUnavailable";

// "p/<slug>" or "bundle/<slug>": what the link the background builds and the
// page the claim tab lands on (locale dropped, ?lang added) have in common.
// Null for anything else, e.g. the free-games hub fallback.
export function epicProductKey(url: string): string | null {
  try {
    const match = new URL(url).pathname.match(/\/(p|bundle)\/([^/]+)/);
    return match ? `${match[1]}/${match[2]}` : null;
  } catch {
    return null;
  }
}

// The claim attempts (epicClaimAttempts) without the one for the game at
// `url`, a claim tab's page: a game its tab found signed out is tried on the
// first run after the user signs in, not a day after it.
export function forgetEpicClaimAttempt(attempts: Readonly<ClaimAttempts>, url: string | undefined): ClaimAttempts {
  const key = url ? epicProductKey(url) : null;
  if (!key) return { ...attempts };
  return Object.fromEntries(Object.entries(attempts).filter(([link]) => epicProductKey(link) !== key));
}

// The free games a claim tab confirmed (EPIC_CLAIMED_KEY): it records a game
// once it's claimed or its page says "In Library", so these are on the
// account. Epic offers no ownership lookup without a further host permission.
// The ones it found behind the region gate (EPIC_UNAVAILABLE_KEY) are marked
// unavailable, unless confirmed claimed.
export function withEpicClaimStatus(
    games: FreeGame[], claimedKeys: readonly string[], unavailableKeys: readonly string[] = []
): FreeGame[] {
  if (claimedKeys.length === 0 && unavailableKeys.length === 0) return games;
  const claimed = new Set(claimedKeys);
  const unavailable = new Set(unavailableKeys);
  return games.map((game) => {
    const key = epicProductKey(game.link);
    if (key === null) return game;
    if (claimed.has(key)) return { ...game, claimed: true };
    return unavailable.has(key) ? { ...game, unavailable: true } : game;
  });
}

// A stored list of product keys, or none when the value is anything else.
export function readProductKeys(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((key): key is string => typeof key === "string") : [];
}

// A product-key record without the keys `isKept` turns down; what was stored
// when nothing goes, so it isn't written again.
export function pruneProductKeys(stored: unknown, isKept: (key: string) => boolean): unknown {
  if (stored == null) return stored;
  const kept = readProductKeys(stored).filter(isKept);
  return Array.isArray(stored) && kept.length === stored.length ? stored : kept;
}

// Force Epic claim pages into English (?lang=en-US) so the content script can match
// confirmation buttons ("Add to library", etc.) by text regardless of the user's
// account language. Non-Epic URLs (e.g. Steam) are returned unchanged.
export function withEpicEnglishLocale(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.hostname.endsWith("epicgames.com")) {
      parsed.searchParams.set("lang", "en-US");
      return parsed.toString();
    }
  } catch {
    // Not an absolute URL — leave it as-is.
  }
  return url;
}

// Epic exposes the same product under several slug fields and they are not
// interchangeable. `productSlug` is a legacy *path* that often carries a
// "/home" suffix (e.g. "cardpocalypse/home"), which produces a 404 product URL;
// the page-mapping tables carry the bare slug ("cardpocalypse"). Prefer those,
// and normalise whatever we get so a stray path segment can never leak into the
// URL again.
export function resolveEpicSlug(game: EpicElement): string {
  const candidates = [
    ...(game.catalogNs?.mappings ?? []).map((m) => m?.pageSlug),
    ...(game.offerMappings ?? []).map((m) => m?.pageSlug),
    game.productSlug,
  ];

  for (const candidate of candidates) {
    const slug = normalizeEpicSlug(candidate);
    if (slug) return slug;
  }
  return "";
}

function normalizeEpicSlug(raw: string | undefined | null): string {
  const trimmed = (raw ?? "").trim().replace(/^\/+|\/+$/g, "");
  if (!trimmed) return "";
  // "cardpocalypse/home" -> "cardpocalypse". Any other multi-segment slug is
  // reduced to its first segment for the same reason: /p/ takes one segment.
  return trimmed.split("/")[0] ?? "";
}

// Splits an Epic search payload into the games that are free right now and the
// ones announced as free next. A game must appear in exactly one bucket — Epic
// can report both a current and an upcoming free offer for the same title
// during the weekly changeover, and listing it twice made the popup show
// duplicates.
export function partitionEpicPromotions(games: EpicElement[]): {
  current: EpicElement[];
  future: EpicElement[];
} {
  const current = games.filter((game) =>
      game.price?.totalPrice?.discountPrice === 0 &&
      (game.promotions?.promotionalOffers?.length ?? 0) > 0
  );
  const currentTitles = new Set(current.map((game) => game.title));

  const future = games.filter((game) =>
      !currentTitles.has(game.title) &&
      game.promotions?.upcomingPromotionalOffers?.[0]?.promotionalOffers?.[0]
          ?.discountSetting?.discountPercentage === 0
  );

  return { current, future };
}

export function formatEpicFreeGame(game: EpicElement, future: boolean): FreeGame {
  const slug = resolveEpicSlug(game);

  const isEpicBundle =
      Array.isArray(game.categories) &&
      game.categories.some((c) => c?.path === "bundles");

  const path = isEpicBundle ? "bundle" : "p";

  const promo =
      (future
          ? game.promotions?.upcomingPromotionalOffers?.[0]?.promotionalOffers?.[0]
          : game.promotions?.promotionalOffers?.[0]?.promotionalOffers?.[0]) ?? {};

  return {
    title: game.title ?? "",
    platform: Platforms.Epic,
    // No resolvable slug would mean a bare "/p/" 404, so fall back to the
    // free-games hub: still claimable, and the content script runs there.
    link: slug ? `${EPIC_PRODUCT_BASE}/${path}/${slug}` : EPIC_FREE_GAMES_URL,
    // Wide first: the popup's game cards are landscape, the Thumbnail portrait.
    img:
        game.keyImages?.find((img: EpicKeyImage) => img.type === "OfferImageWide")?.url ||
        game.keyImages?.find((img: EpicKeyImage) => img.type === "Thumbnail")?.url ||
        game.keyImages?.[0]?.url ||
        "/icon/128.png",
    description: game.description ?? "",
    startDate: new Date(promo.startDate ?? 0).toISOString(),
    endDate: new Date(promo.endDate ?? 0).toISOString(),
    future,
  };
}

// Whether the claim tab's page is an iOS giveaway the background listed (see
// epicMobileGiveaways.ts). iOS is EU-only; unverified what non-EU accounts
// see. A page with no "Get" there is expected for them, not a store change,
// so the claim tab doesn't report it as one.
export function isEpicIosGiveaway(url: string, listed: readonly FreeGame[]): boolean {
  const key = epicProductKey(url);
  return key !== null && listed.some((game) => game.mobilePlatform === "ios" && epicProductKey(game.link) === key);
}

// The curated list followed by what other sources found (see background's
// getEpicGamesList), each game once. A game in both keeps its curated entry,
// which has Epic's own giveaway dates.
export function mergeEpicGames(curated: readonly FreeGame[], extra: readonly FreeGame[]): FreeGame[] {
  const identity = (game: FreeGame) => epicProductKey(game.link) ?? game.link;
  const seen = new Set<string>();
  return [...curated, ...extra].filter((game) => {
    const id = identity(game);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}
