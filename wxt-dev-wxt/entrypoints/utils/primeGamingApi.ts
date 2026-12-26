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

// A background lookup, so a check opens no tab unless there's something to claim. Luna's claims page
// loads its offers from one GraphQL query, authenticated by cookies plus a csrf token in the page's HTML.

export const LUNA_CLAIMS_URL = "https://luna.amazon.com/claims/home";
export const LUNA_GRAPHQL_URL = "https://luna.amazon.com/graphql";
export const LUNA_HOST = "luna.amazon.com";
export const LUNA_ORIGIN = `https://${LUNA_HOST}`;
const LUNA_CLAIM_BASE = "https://luna.amazon.com/claims";
const REQUEST_TIMEOUT_MS = 15_000;
// A regional Luna site serves the same claims page and GraphQL query as luna.amazon.com. Claim links
// stay on luna.amazon.com: Amazon redirects those too, keeping their path.
const LUNA_HOSTS: readonly string[] = [LUNA_HOST, ...LUNA_REGIONAL_HOSTS];

// The regional Luna site Amazon redirects this user to while the extension
// has no access to it (null otherwise); the popup asks for exactly that site.
export const PRIME_REGIONAL_HOST_KEY = "primeGamingRegionalHost";
// A region lookup opens a tab, so it runs at most once per interval; in between, its last answer stands.
export const LUNA_REGION_CHECKED_AT_KEY = "primeGamingRegionCheckedAt";
export const LUNA_REGION_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

// Trimmed variants (a literal pageSize, no operation name) returned every eligibility null and
// currentUser signed out, so change this query only with a live re-check.
const FREE_GAMES_QUERY = `query PrimeFreeGames($pageSize: Int) {
  currentUser { isSignedIn isAmazonPrime isTwitchPrime }
  games: items(collectionType: FREE_GAMES, pageSize: $pageSize) {
    items {
      id isFGWP isDirectEntitlement
      assets { title externalClaimLink cardMedia { defaultMedia { src1x } } }
      offers { id endTime offerSelfConnection { eligibility { offerState isClaimed canClaim missingRequiredAccountLink } } }
    }
  }
}`;

export type PrimeOffer = {
  game: FreeGame;
  // null = Amazon returned no per-user eligibility, so the state is unknown.
  isClaimed: boolean | null;
  isLive: boolean;
  // Amazon's "this user may claim this now": false once claimed (maxOrdersExceeded); null when not reported.
  canClaim: boolean | null;
  // Amazon wants the store's account linked first. False unless Amazon says so.
  needsAccountLink: boolean;
  externalPlatform: ExternalPlatform | null;
};

// Signed-out and no-Prime are definitive answers, not failures: neither can
// claim anything, so the caller records the state and opens no tab at all.
// A signed-out answer still lists the offers, without any claim state.
export type PrimeLookup =
  | { status: "signed-out"; offers: PrimeOffer[] }
  | { status: "no-prime" }
  | { status: "ok"; offers: PrimeOffer[] };

// The page carries <input type='hidden' name='csrf-key' value='...' />.
export function extractCsrfToken(html: string): string | null {
  const input = html.match(/<input[^>]*name=["']csrf-key["'][^>]*>/i)?.[0];
  return input?.match(/value=["']([^"']+)["']/i)?.[1] ?? null;
}

// Only an eligibility with a real boolean isClaimed counts as known: a
// partial schema change must read as "unknown", never as "unclaimed".
type KnownEligibility = { isLive: boolean; isClaimed: boolean; canClaim: boolean | null; needsAccountLink: boolean; endTime: string | null };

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
      needsAccountLink: eligibility.missingRequiredAccountLink === true,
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

// From a warning's stored offer key (primeOfferKey). Amazon sends the link on to the user's own Luna site.
export function primeOfferUrl(offerKey: string | undefined): string {
  return offerKey ? `${LUNA_CLAIM_BASE}/${offerKey}` : LUNA_CLAIMS_URL;
}

// For the popup only: an unparseable or missing endTime just shows no date.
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
  // An item can carry an old (claimed) offer next to the live one, which is what a claim acts on.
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
    needsAccountLink: relevant.some((e) => e.needsAccountLink),
    externalPlatform,
  };
}

// Throws on an unexpected shape rather than returning []: "no offers" must stay distinct from
// "couldn't read the offers", so the caller can fall back to the claims page.
export function parsePrimeOffers(payload: unknown): PrimeOffer[] {
  const items = asObject(asObject(asObject(payload)?.data)?.games)?.items;
  if (!Array.isArray(items)) throw new Error("Prime Gaming offers response had an unexpected shape");
  return items.map(parseItem).filter((offer): offer is PrimeOffer => offer !== null);
}

type AccountStatus = "signed-out" | "no-prime" | "unknown";

// The no-Prime state is unconfirmed, so it needs both Prime flags explicitly false and no offer Amazon
// marks claimable (Luna Premium subscribers can claim without Prime). Anything malformed is "unknown".
function readAccountStatus(currentUser: unknown, offers: PrimeOffer[]): AccountStatus {
  const user = asObject(currentUser);
  if (user?.isSignedIn === false) return "signed-out";
  if (user?.isSignedIn !== true) return "unknown";
  const lacksPrime = user.isAmazonPrime === false && user.isTwitchPrime === false;
  return lacksPrime && !offers.some((offer) => offer.canClaim === true) ? "no-prime" : "unknown";
}

// Throws when the answer can't be trusted, so the caller can fall back to the claims page.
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

// Amazon's isClaimed is the source of truth: an offer whose claim failed is retried until Amazon
// reports it claimed.
export function selectClaimableOffers(
    offers: PrimeOffer[],
    allowedPlatforms: ReadonlySet<ExternalPlatform>
): FreeGame[] {
  return offers
      .filter((offer) => offer.isClaimed === false && offer.isLive)
      .filter((offer) => offer.externalPlatform !== null && allowedPlatforms.has(offer.externalPlatform))
      .map((offer) => offer.game);
}

// An offer whose claim can't finish
// would otherwise reopen on every scheduled run, hourly at the shortest setting.
export const CLAIM_RETRY_INTERVAL_MS = 24 * 60 * 60 * 1000;

export type ClaimAttempts = Record<string, string>;

export function excludeRecentlyAttempted(
    games: FreeGame[],
    attempts: Readonly<ClaimAttempts>,
    now: Date,
    interval: number | ((game: FreeGame, lastAttempt: Date) => number) = CLAIM_RETRY_INTERVAL_MS
): FreeGame[] {
  return games.filter((game) => {
    const last = attempts[game.link];
    if (!last) return true;
    const lastAttempt = new Date(last);
    const intervalMs = typeof interval === "function" ? interval(game, lastAttempt) : interval;
    return now.getTime() - lastAttempt.getTime() >= intervalMs;
  });
}

// Entries for offers no longer listed are dropped, so the record can't grow forever.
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

// Throws on any failure so the background can fall back to opening the claims page. `lunaOrigin` is the
// user's regional site once known and granted, since Amazon's redirect from luna.amazon.com is inconsistent.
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
  // Here a 403 is Luna rejecting the extension's Origin: the extension's own fault, not a refusal for now.
  if (response.status === 403) throw new StoreChangedError("Luna's GraphQL API answered 403");
  assertStoreOk(response, "Luna's GraphQL API");
  return parsePrimeLookup(JSON.parse(await response.text()));
}

// An empty url (only on a constructed Response) means no redirect.
function lunaOriginOf(page: Response): string {
  if (!page.url) return LUNA_ORIGIN;
  const { host } = new URL(page.url);
  if (!LUNA_HOSTS.includes(host)) throw new StoreChangedError(`Luna's claims page ended up on ${host}`);
  return `https://${host}`;
}

// Following the redirect to a regional site without access fails like a dropped connection, while
// "manual" shows the redirect itself (an opaqueredirect, whose target stays hidden).
export async function isLunaRedirecting(fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const response = await fetchImpl(LUNA_CLAIMS_URL, {
    credentials: "include",
    redirect: "manual",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  return response.type === "opaqueredirect";
}

// null for any other page, luna.amazon.com included.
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

export function onLunaSiteOffers(offers: readonly PrimeOffer[], lunaOrigin: string): PrimeOffer[] {
  return offers.map((offer) => ({ ...offer, game: { ...offer.game, link: onLunaSite(offer.game.link, lunaOrigin) } }));
}

// luna.amazon.com's rule keeps id 1; the regional sites follow it.
export const LUNA_ORIGIN_RULE_ID = 1;

type SessionRulesApi = {
  updateSessionRules(options: Browser.declarativeNetRequest.UpdateRuleOptions): Promise<void>;
};

// Luna's GraphQL rejects a foreign Origin with 403 and a fetch can't set Origin, so this rewrites it for
// this extension's own requests only (initiatorDomains), never a website's. Session rules don't survive
// a browser restart, so it's reinstalled before every lookup; replacing the rules by id keeps that idempotent.
export async function ensureLunaOriginRule(
    dnr: SessionRulesApi | undefined,
    extensionHost: string
): Promise<void> {
  if (!dnr?.updateSessionRules) throw new Error("declarativeNetRequest is unavailable in this browser");
  // WXT's typings model these wire strings as ambient enums that can't be used as values, hence the cast.
  // A rule applies only on a site the extension has access to, so regional ones idle until granted.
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
