import {EpicElement, EpicKeyImage} from "@/entrypoints/types/epicGame.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import type {ClaimAttempts} from "@/entrypoints/utils/primeGamingApi.ts";

export const EPIC_API_URL = "https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=en-US";
export const EPIC_GAMES_URL =
    "https://store.epicgames.com/";
// Product pages use store.epicgames.com: the www form redirects, and some slugs bounce onto /site/...
// paths that 404 and fall outside the content script's match patterns, so no script is injected.
export const EPIC_PRODUCT_BASE = "https://store.epicgames.com/en-US";
export const EPIC_FREE_GAMES_URL = "https://store.epicgames.com/en-US/free-games";

// Product keys ("p/<slug>") of free games a claim tab confirmed as claimed or already owned.
// Written by epic.content.ts; read and pruned by the background.
export const EPIC_CLAIMED_KEY = "epicClaimed";

// Product keys of free games found behind Epic's region gate: runs don't open them while listed.
export const EPIC_UNAVAILABLE_KEY = "epicUnavailable";

// "p/<slug>" or "bundle/<slug>": what a background link and a claim tab's landing page share.
// Null for anything else, e.g. the free-games hub fallback.
export function epicProductKey(url: string): string | null {
  try {
    const match = new URL(url).pathname.match(/\/(p|bundle)\/([^/]+)/);
    return match ? `${match[1]}/${match[2]}` : null;
  } catch {
    return null;
  }
}

// Claim attempts without the one for the game at `url`: a game found signed out is retried on the
// first run after sign-in.
export function forgetEpicClaimAttempt(attempts: Readonly<ClaimAttempts>, url: string | undefined): ClaimAttempts {
  const key = url ? epicProductKey(url) : null;
  if (!key) return { ...attempts };
  return Object.fromEntries(Object.entries(attempts).filter(([link]) => epicProductKey(link) !== key));
}

// Free games a claim tab confirmed claimed or "In Library". Epic offers no ownership lookup without
// a further host permission. Games behind the region gate are unavailable unless confirmed claimed.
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

export function readProductKeys(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((key): key is string => typeof key === "string") : [];
}

// Returns the stored record itself when nothing is dropped, so it isn't written again.
export function pruneProductKeys(stored: unknown, isKept: (key: string) => boolean): unknown {
  if (stored == null) return stored;
  const kept = readProductKeys(stored).filter(isKept);
  return Array.isArray(stored) && kept.length === stored.length ? stored : kept;
}

// Force English (?lang=en-US) so the content script can match button text whatever the account
// language. Non-Epic URLs are returned unchanged.
export function withEpicEnglishLocale(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.hostname.endsWith("epicgames.com")) {
      parsed.searchParams.set("lang", "en-US");
      return parsed.toString();
    }
  } catch {
  }
  return url;
}

// Epic exposes the same product under several slug fields. `productSlug` is a legacy path that often
// carries a "/home" suffix (404 as a product URL); the page-mapping tables carry the bare slug.
// Prefer those, and normalise so a stray path segment can't leak into the URL.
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
  // "cardpocalypse/home" -> "cardpocalypse". /p/ takes one segment, so any other multi-segment slug
  // is cut to its first.
  return trimmed.split("/")[0] ?? "";
}

// Splits a search payload into games free now and games announced as free next. A game goes in one
// bucket only: Epic can report both offers at the weekly changeover.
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
    // No slug would give a bare "/p/" 404: fall back to the free-games hub, where the content script
    // runs.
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

// Whether the claim tab's page is an iOS giveaway the background listed. iOS is EU-only, so a missing
// "Get" there is expected, not a store change.
export function isEpicIosGiveaway(url: string, listed: readonly FreeGame[]): boolean {
  const key = epicProductKey(url);
  return key !== null && listed.some((game) => game.mobilePlatform === "ios" && epicProductKey(game.link) === key);
}

// The curated list followed by what other sources found, each game once. A game in both keeps its
// curated entry, which has Epic's own giveaway dates.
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
