import {EpicElement, EpicKeyImage} from "@/entrypoints/types/epicGame.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {CLAIM_RETRY_INTERVAL_MS, type ClaimAttempts} from "@/entrypoints/utils/primeGamingApi.ts";

export const EPIC_API_URL = "https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=en-US";
export const EPIC_GAMES_URL =
    "https://store.epicgames.com/";
// Not www.epicgames.com/store/...: that redirects, and some slugs land on /site/... paths that 404
// outside the content script's matches, so the claim tab gets no script.
export const EPIC_PRODUCT_BASE = "https://store.epicgames.com/en-US";
export const EPIC_FREE_GAMES_URL = "https://store.epicgames.com/en-US/free-games";

// Product keys ("p/<slug>") a claim tab confirmed as claimed or already owned; every other listed
// game is retried.
export const EPIC_CLAIMED_KEY = "epicClaimed";

// Product keys a claim tab found behind Epic's region gate, and only those: runs don't open them again while listed.
// A sale Epic's list blocks in the visitor's country carries `unavailable` in the stored list instead.
export const EPIC_UNAVAILABLE_KEY = "epicUnavailable";

export const EPIC_SOON_RETRY_MS = 3 * 60 * 60 * 1000;

// A game that ends before the next daily try would be gone by then.
export function epicRetryIntervalMs(game: Pick<FreeGame, "endDate">, lastAttempt: Date): number {
  const end = game.endDate ? Date.parse(game.endDate) : NaN;
  return end - lastAttempt.getTime() < CLAIM_RETRY_INTERVAL_MS ? EPIC_SOON_RETRY_MS : CLAIM_RETRY_INTERVAL_MS;
}

// 4.3.0 and 4.3.1 read some free checkouts as priced and settled those games for good.
export function shouldResetEpicUnavailable(previousVersion: string | undefined): boolean {
  return previousVersion === "4.3.0" || previousVersion === "4.3.1";
}

// Before 4.3.4 Firefox could take a checkout that was still loading for a finished order (see epicPurchaseDone.ts).
// Which marks are wrong isn't known, so all are checked again: an owned game's tab only reads "In Library".
export function shouldRecheckEpicClaims(previousVersion: string | undefined, isFirefox: boolean): boolean {
  if (!isFirefox || !previousVersion) return false;
  const [major = 0, minor = 0, patch = 0] = previousVersion.split(".").map(Number);
  return major < 4 || (major === 4 && (minor < 3 || (minor === 3 && patch < 4)));
}

// What the link the background builds and the page the claim tab lands on (locale dropped, ?lang
// added) have in common. Null for anything else, e.g. the free-games hub fallback.
export function epicProductKey(url: string): string | null {
  try {
    const match = new URL(url).pathname.match(/\/(p|bundle)\/([^/]+)/);
    return match ? `${match[1]}/${match[2]}` : null;
  } catch {
    return null;
  }
}

// A game whose tab found Epic signed out is tried on the first run after sign-in, not a day later.
export function forgetEpicClaimAttempt(attempts: Readonly<ClaimAttempts>, url: string | undefined): ClaimAttempts {
  const key = url ? epicProductKey(url) : null;
  if (!key) return { ...attempts };
  return Object.fromEntries(Object.entries(attempts).filter(([link]) => epicProductKey(link) !== key));
}

// Epic's claim tabs open one at a time, so the newest attempt is the one a stopped run cut short.
export function newestClaimAttempt(attempts: Readonly<ClaimAttempts>): string | null {
  const links = Object.keys(attempts);
  return links.length === 0 ? null : links.reduce((newest, link) => (attempts[link] > attempts[newest] ? link : newest));
}

// Claim tabs' records stand in for ownership: Epic has no ownership lookup without a further host
// permission. A confirmed claim wins over the region gate's mark.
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

// Epic doesn't sell these here, so nobody in this region can claim them.
export function withoutRegionBlocked(games: readonly FreeGame[]): FreeGame[] {
  return games.filter((game) => !(game.platform === Platforms.Epic && game.unavailable === true && game.claimed !== true));
}

export function readProductKeys(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((key): key is string => typeof key === "string") : [];
}

// Returns what was stored when nothing goes, so it isn't written again.
export function pruneProductKeys(stored: unknown, isKept: (key: string) => boolean): unknown {
  if (stored == null) return stored;
  const kept = readProductKeys(stored).filter(isKept);
  return Array.isArray(stored) && kept.length === stored.length ? stored : kept;
}

// The content script matches Epic's buttons by their English text, whatever the account's language.
export function withEpicEnglishLocale(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === "epicgames.com" || parsed.hostname.endsWith(".epicgames.com")) {
      parsed.searchParams.set("lang", "en-US");
      return parsed.toString();
    }
  } catch {
    // Not an absolute URL: left as it is.
  }
  return url;
}

// `productSlug` is a legacy path that often ends in "/home" ("cardpocalypse/home"), a 404 product
// URL; the page mappings carry the bare slug, so they come first.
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
  // /p/ takes one segment: "cardpocalypse/home" -> "cardpocalypse".
  const slug = trimmed.split("/")[0] ?? "";
  // Epic sends "[]" for a mystery game it hasn't revealed, and /p/[] is a 404.
  return slug === "[]" ? "" : slug;
}

// During the weekly changeover Epic can report a current and an upcoming free offer for one title;
// it goes in current only, or the popup lists it twice.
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
    // A bare "/p/" is a 404; the free-games hub is still claimable and runs the content script.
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

// iOS giveaways are EU-only: a page with no "Get" is expected outside the EU, not a store change.
export function isEpicIosGiveaway(url: string, listed: readonly FreeGame[]): boolean {
  const key = epicProductKey(url);
  return key !== null && listed.some((game) => game.mobilePlatform === "ios" && epicProductKey(game.link) === key);
}

// A game in both keeps its curated entry, which has Epic's own giveaway dates.
// Only the store search knows where a game isn't sold, so its mark carries over to the curated entry.
export function mergeEpicGames(curated: readonly FreeGame[], extra: readonly FreeGame[]): FreeGame[] {
  const identity = (game: FreeGame) => epicProductKey(game.link) ?? game.link;
  const blocked = new Set(extra.filter((game) => game.unavailable === true).map(identity));
  const seen = new Set<string>();
  return [...curated, ...extra].filter((game) => {
    const id = identity(game);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  }).map((game) => game.unavailable !== true && blocked.has(identity(game)) ? { ...game, unavailable: true } : game);
}
