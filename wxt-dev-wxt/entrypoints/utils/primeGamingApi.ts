import { FreeGame } from "@/entrypoints/types/freeGame.ts";
import { assertStoreOk, StoreChangedError } from "@/entrypoints/utils/network.ts";
import { isLunaRegionalHost, LUNA_REGIONAL_HOSTS, LunaRegionalHost } from "@/entrypoints/utils/optionalAccess.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import {
  detectExternalPlatform,
  EXTERNAL_PLATFORM_STORE_NAMES,
  ExternalPlatform,
} from "@/entrypoints/utils/primeGamingGiveaway.ts";
import type { Browser } from "wxt/browser";

// Background-only Prime Gaming lookup, so a check opens no tab unless there's
// something to claim — the same fetch-first shape as Epic/Steam. Everything
// here was confirmed live (Oct 2026) against the Luna claims page's own
// traffic: it loads its offer list from one GraphQL query, authenticated by
// the session cookies plus a csrf token embedded in the page's HTML.

export const LUNA_CLAIMS_URL = "https://luna.amazon.com/claims/home";
export const LUNA_GRAPHQL_URL = "https://luna.amazon.com/graphql";
export const LUNA_ORIGIN = "https://luna.amazon.com";
const LUNA_CLAIM_BASE = "https://luna.amazon.com/claims";
const REQUEST_TIMEOUT_MS = 15_000;
// Every Luna site a lookup can end up on. A regional one serves the same
// claims page and GraphQL query as luna.amazon.com (confirmed on
// luna.amazon.fr through a French VPN, Nov 2026). Claim links stay on
// luna.amazon.com: Amazon redirects those too, keeping their path.
const LUNA_HOSTS: readonly string[] = ["luna.amazon.com", ...LUNA_REGIONAL_HOSTS];

// The regional Luna site Amazon redirects this user to while the extension
// has no access to it (null otherwise); the popup asks for exactly that site.
export const PRIME_REGIONAL_HOST_KEY = "primeGamingRegionalHost";
// When that site was last looked up. A lookup opens a tab, so it runs at most
// once per interval, whatever it found; in between, its last answer stands.
export const LUNA_REGION_CHECKED_AT_KEY = "primeGamingRegionCheckedAt";
export const LUNA_REGION_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

// Confirmed live: these exact selections return per-user eligibility.
// Trimmed variants (e.g. a literal pageSize, no operation name) came back
// with every eligibility null — and currentUser as signed out — so treat
// this as known-good and change it only with a live re-check. currentUser
// and canClaim were added and re-checked live in Oct 2026; currentUser is
// the same selection Luna's own Entry_Points_User query makes.
const FREE_GAMES_QUERY = `query PrimeFreeGames($pageSize: Int) {
  currentUser { isSignedIn isAmazonPrime isTwitchPrime }
  games: items(collectionType: FREE_GAMES, pageSize: $pageSize) {
    items {
      id isFGWP isDirectEntitlement
      assets { title externalClaimLink cardMedia { defaultMedia { src1x } } }
      offers { id endTime offerSelfConnection { eligibility { offerState isClaimed canClaim } } }
    }
  }
}`;

export type PrimeOffer = {
  game: FreeGame;
  // null = Amazon returned no per-user eligibility, so the state is unknown.
  isClaimed: boolean | null;
  isLive: boolean;
  // Amazon's own "this user may claim this now"; null when not reported.
  // Confirmed live: false once claimed (maxOrdersExceeded), true while open.
  canClaim: boolean | null;
  externalPlatform: ExternalPlatform | null;
};

// Signed-out and no-Prime are definitive answers, not failures: neither can
// claim anything, so the caller records the state and opens no tab at all.
// A signed-out answer still lists the offers, without any claim state.
export type PrimeLookup =
  | { status: "signed-out"; offers: PrimeOffer[] }
  | { status: "no-prime" }
  | { status: "ok"; offers: PrimeOffer[] };

// Confirmed live: <input type='hidden' name='csrf-key' value='...' />.
export function extractCsrfToken(html: string): string | null {
  const input = html.match(/<input[^>]*name=["']csrf-key["'][^>]*>/i)?.[0];
  return input?.match(/value=["']([^"']+)["']/i)?.[1] ?? null;
}

// Only an eligibility with a real boolean isClaimed counts as known: a
// partial schema change must read as "unknown", never as "unclaimed".
type KnownEligibility = { isLive: boolean; isClaimed: boolean; canClaim: boolean | null; endTime: string | null };

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? value as Record<string, unknown> : null;
}

function readKnownEligibilities(item: Record<string, unknown>): KnownEligibility[] {
  const offers = Array.isArray(item.offers) ? item.offers : [];
  const known: KnownEligibility[] = [];
  for (const offer of offers) {
    const endTime = asObject(offer)?.endTime;
    const eligibility = asObject(asObject(asObject(offer)?.offerSelfConnection)?.eligibility);
    if (typeof eligibility?.isClaimed !== "boolean") continue;
    known.push({
      isLive: eligibility.offerState === "LIVE",
      isClaimed: eligibility.isClaimed,
      canClaim: typeof eligibility.canClaim === "boolean" ? eligibility.canClaim : null,
      endTime: typeof endTime === "string" ? endTime : null,
    });
  }
  return known;
}

// externalClaimLink is gaming.amazon.com/{slug}/dp/{itemId}?ref_=...; the
// claim page the content script handles is luna.amazon.com/claims/{slug}/dp/{itemId}.
function toLunaClaimLink(externalClaimLink: string): string | null {
  try {
    const path = new URL(externalClaimLink).pathname.replace(/^\/claims/, "").replace(/\/$/, "");
    return /^\/[^/]+\/dp\/[^/]+$/.test(path) ? `${LUNA_CLAIM_BASE}${path}` : null;
  } catch {
    return null;
  }
}

// For the popup only — an unparseable or missing endTime just shows no date.
function readEndDate(eligibilities: KnownEligibility[]): string | null {
  for (const { endTime } of eligibilities) {
    const end = endTime ? new Date(endTime) : null;
    if (end && !Number.isNaN(end.getTime())) return end.toISOString();
  }
  return null;
}

function readCanClaim(eligibilities: KnownEligibility[]): boolean | null {
  const reported = eligibilities.flatMap((e) => (e.canClaim === null ? [] : [e.canClaim]));
  return reported.length === 0 ? null : reported.some(Boolean);
}

function parseItem(raw: unknown): PrimeOffer | null {
  const item = asObject(raw);
  const assets = asObject(item?.assets);
  const title = typeof assets?.title === "string" ? assets.title.trim() : "";
  if (!item || !title) return null;

  // No usable claim link: still listed for the popup, but with no page to
  // claim it on it stays unclaimable (externalPlatform null).
  const claimLink = typeof assets?.externalClaimLink === "string" ? toLunaClaimLink(assets.externalClaimLink) : null;
  const img = asObject(asObject(assets?.cardMedia)?.defaultMedia)?.src1x;
  const known = readKnownEligibilities(item);
  // An item can carry an old (claimed) offer next to the live one — the live
  // one is what a claim would act on.
  const live = known.filter((e) => e.isLive);
  const relevant = live.length > 0 ? live : known;
  const isClaimed = relevant.length === 0 ? null : relevant.some((e) => e.isClaimed);
  const externalPlatform = claimLink ? detectExternalPlatform(claimLink) : null;
  const endDate = readEndDate(live);

  return {
    game: {
      title,
      platform: Platforms.PrimeGaming,
      link: claimLink ?? LUNA_CLAIMS_URL,
      img: typeof img === "string" && img ? img : "/icon/128.png",
      ...(isClaimed === null ? {} : { claimed: isClaimed }),
      ...(endDate ? { endDate } : {}),
      ...(externalPlatform ? { store: EXTERNAL_PLATFORM_STORE_NAMES[externalPlatform] } : {}),
    },
    isClaimed,
    isLive: live.length > 0,
    canClaim: readCanClaim(relevant),
    externalPlatform,
  };
}

// Throws on an unexpected shape (an error response, a schema change) rather
// than returning [] — "no offers" must stay distinguishable from "couldn't
// read the offers", so the caller can fall back to the claims page instead.
export function parsePrimeOffers(payload: unknown): PrimeOffer[] {
  const items = asObject(asObject(asObject(payload)?.data)?.games)?.items;
  if (!Array.isArray(items)) throw new Error("Prime Gaming offers response had an unexpected shape");
  return items.map(parseItem).filter((offer): offer is PrimeOffer => offer !== null);
}

type AccountStatus = "signed-out" | "no-prime" | "unknown";

// Confirmed live (Oct 2026): signed out, currentUser is { isSignedIn: false,
// isAmazonPrime: false, isTwitchPrime: false } and every eligibility is null.
// No non-Prime account was available to confirm that state, so it's read
// conservatively: both Prime flags must be an explicit false, and any offer
// Amazon itself marks claimable (Luna Premium subscribers can claim without
// Prime) overrides them. Anything malformed is "unknown", never signed out.
function readAccountStatus(currentUser: unknown, offers: PrimeOffer[]): AccountStatus {
  const user = asObject(currentUser);
  if (user?.isSignedIn === false) return "signed-out";
  if (user?.isSignedIn !== true) return "unknown";
  const lacksPrime = user.isAmazonPrime === false && user.isTwitchPrime === false;
  return lacksPrime && !offers.some((offer) => offer.canClaim === true) ? "no-prime" : "unknown";
}

// Throws when the answer can't be trusted (see parsePrimeOffers), so the
// caller can fall back to the claims page.
export function parsePrimeLookup(payload: unknown): PrimeLookup {
  const offers = parsePrimeOffers(payload);
  const status = readAccountStatus(asObject(asObject(payload)?.data)?.currentUser, offers);
  if (status === "signed-out") return { status, offers };
  if (status === "no-prime") return { status };

  // At least one known claim state is the evidence this is a signed-in,
  // trustworthy answer; an empty list or all-unknown can't be told apart from
  // an odd response and must not wipe the popup's list.
  if (!offers.some((offer) => offer.isClaimed !== null)) {
    throw new Error("Prime Gaming offers carried no per-user claim state (signed out?)");
  }
  return { status: "ok", offers };
}

// Amazon's own isClaimed is the source of truth — unlike Epic/Steam's
// "not in last run's list", an offer whose claim failed last time is retried
// until Amazon reports it claimed.
export function selectClaimableOffers(
    offers: PrimeOffer[],
    allowedPlatforms: ReadonlySet<ExternalPlatform>
): FreeGame[] {
  return offers
      .filter((offer) => offer.isClaimed === false && offer.isLive)
      .filter((offer) => offer.externalPlatform !== null && allowedPlatforms.has(offer.externalPlatform))
      .map((offer) => offer.game);
}

// Amazon's isClaimed is retried until true, so an offer whose claim can't
// finish (e.g. an unlinked Epic account, where the tab is left on Amazon's
// linking page) would otherwise reopen on every scheduled run — hourly, at
// the shortest setting. Automatic runs retry an offer at most this often.
export const CLAIM_RETRY_INTERVAL_MS = 24 * 60 * 60 * 1000;

export type ClaimAttempts = Record<string, string>;

export function excludeRecentlyAttempted(
    games: FreeGame[],
    attempts: Readonly<ClaimAttempts>,
    now: Date,
    intervalMs = CLAIM_RETRY_INTERVAL_MS
): FreeGame[] {
  return games.filter((game) => {
    const last = attempts[game.link];
    return !last || now.getTime() - new Date(last).getTime() >= intervalMs;
  });
}

// Returns a new record: attempted links stamped with `now`, entries for
// offers no longer listed dropped so the record can't grow forever.
export function updateClaimAttempts(
    attempts: Readonly<ClaimAttempts>,
    attempted: FreeGame[],
    listed: readonly Pick<FreeGame, "link">[],
    now: Date
): ClaimAttempts {
  const listedLinks = new Set(listed.map((game) => game.link));
  const kept = Object.entries(attempts).filter(([link]) => listedLinks.has(link));
  return {
    ...Object.fromEntries(kept),
    ...Object.fromEntries(attempted.map((game) => [game.link, now.toISOString()])),
  };
}

// Throws on any failure (markup/API change, transport error) so the
// background can fall back to the old open-the-claims-page check.
// `lunaOrigin` is where it starts: the user's own regional site once that's
// known and granted, since Amazon's redirect to it from luna.amazon.com is
// inconsistent (the same German IP got .com and .de alternately, Nov 2026).
export async function fetchPrimeLookup(fetchImpl: typeof fetch = fetch, lunaOrigin: string = LUNA_ORIGIN): Promise<PrimeLookup> {
  const page = await fetchImpl(`${lunaOrigin}/claims/home`, { credentials: "include", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  assertStoreOk(page, "Luna's claims page");
  // The csrf token only works on the site that issued it.
  const landedOrigin = lunaOriginOf(page);
  const csrfToken = extractCsrfToken(await page.text());
  if (!csrfToken) throw new Error("Luna claims page had no csrf token");

  const response = await fetchImpl(`${landedOrigin}/graphql`, {
    method: "POST",
    credentials: "include",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: {
      "content-type": "application/json",
      "csrf-token": csrfToken,
      "client-id": "CarboniteApp",
      "prime-gaming-language": "en-US",
    },
    body: JSON.stringify({ operationName: "PrimeFreeGames", variables: { pageSize: 999 }, query: FREE_GAMES_QUERY }),
  });
  assertStoreOk(response, "Luna's GraphQL API");
  return parsePrimeLookup(JSON.parse(await response.text()));
}

// The Luna site the claims page request ended up on. An empty url means the
// response wasn't redirected (it's empty only on a constructed Response).
function lunaOriginOf(page: Response): string {
  if (!page.url) return LUNA_ORIGIN;
  const { host } = new URL(page.url);
  if (!LUNA_HOSTS.includes(host)) throw new StoreChangedError(`Luna's claims page ended up on ${host}`);
  return `https://${host}`;
}

// Whether luna.amazon.com sends this user to another site. Asked without
// following the redirect: following it to a regional site the extension has
// no access to fails like a dropped connection, while this shows the redirect
// itself (an "opaqueredirect" response, whose target stays hidden).
export async function isLunaRedirecting(fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const response = await fetchImpl(LUNA_CLAIMS_URL, {
    credentials: "include",
    redirect: "manual",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  return response.type === "opaqueredirect";
}

// The regional Luna site a page ended up on, read from its URL; null for any
// other page, including luna.amazon.com itself.
export function lunaRegionalHostOf(url: string | undefined): LunaRegionalHost | null {
  if (!url) return null;
  try {
    const { host } = new URL(url);
    return isLunaRegionalHost(host) ? host : null;
  } catch {
    return null;
  }
}

// A luna.amazon.com link moved to the user's own Luna site, where their
// session is (a .com page can't see a sign-in on amazon.de); others unchanged.
export function onLunaSite(link: string, lunaOrigin: string): string {
  return link.startsWith(`${LUNA_ORIGIN}/`) ? lunaOrigin + link.slice(LUNA_ORIGIN.length) : link;
}

// Each offer's claim page (and the popup's link) on the user's own Luna site.
export function onLunaSiteOffers(offers: readonly PrimeOffer[], lunaOrigin: string): PrimeOffer[] {
  return offers.map((offer) => ({ ...offer, game: { ...offer.game, link: onLunaSite(offer.game.link, lunaOrigin) } }));
}

// luna.amazon.com's rule keeps id 1; the regional sites follow it.
export const LUNA_ORIGIN_RULE_ID = 1;

type SessionRulesApi = {
  updateSessionRules(options: Browser.declarativeNetRequest.UpdateRuleOptions): Promise<void>;
};

// Confirmed live: Luna's GraphQL rejects any foreign Origin with 403 "Invalid
// CORS request", and a fetch can't set Origin itself. This rewrites it — for
// this extension's own requests only (initiatorDomains), never for any
// website's, so it can't widen what other pages can do against Luna. Session
// rules don't survive a browser restart, so this is (re)installed before
// every lookup; replacing the rules by id keeps that idempotent.
export async function ensureLunaOriginRule(
    dnr: SessionRulesApi | undefined,
    extensionHost: string
): Promise<void> {
  if (!dnr?.updateSessionRules) throw new Error("declarativeNetRequest is unavailable in this browser");
  // The values are the spec's wire strings; WXT's generated typings model
  // them as ambient enums that can't be referenced as values, hence the cast.
  // A rule only applies on a site the extension has access to, so the
  // regional ones lie idle until they're granted.
  const rules = LUNA_HOSTS.map((host, index) => ({
    id: LUNA_ORIGIN_RULE_ID + index,
    priority: 1,
    action: {
      type: "modifyHeaders",
      requestHeaders: [{ header: "origin", operation: "set", value: `https://${host}` }],
    },
    condition: {
      urlFilter: `|https://${host}/graphql|`,
      initiatorDomains: [extensionHost],
      resourceTypes: ["xmlhttprequest"],
      requestMethods: ["post"],
    },
  })) as unknown as Browser.declarativeNetRequest.Rule[];
  await dnr.updateSessionRules({ removeRuleIds: rules.map((rule) => rule.id), addRules: rules });
}
