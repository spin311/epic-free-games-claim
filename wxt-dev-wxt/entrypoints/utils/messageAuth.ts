import type { Browser } from "wxt/browser";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import type { FreeGame } from "@/entrypoints/types/freeGame.ts";
import { isMicrosoftRedeemFrame } from "@/entrypoints/utils/microsoftRedeem.ts";
import {
  hostOfHttpsUrl,
  isAllowedGameImage,
  isAllowedStoreUrl,
  isExtensionPageUrl,
  safeHttpsUrl,
  STORE_HOSTS_BY_PLATFORM,
  storePlatformForUrl,
} from "@/entrypoints/utils/safeUrl.ts";

const POPUP_ONLY_ACTIONS: ReadonlySet<string> = new Set([
  "claim",
  "retryEpicClaim",
  "dismissHealthWarning",
  "claimListedGame",
  "updateFrequency",
  "updateActive",
  "recheckLogins",
]);

const EPIC_ONLY_ACTIONS: ReadonlySet<string> = new Set([
  "epicGateWaiting",
  "epicGateLeft",
  "epicCheckoutTurn",
  "epicClaimSignedOut",
  "epicClaimPageLeft",
  "epicClaimUnavailable",
  "epicClaimNoProductPage",
  "epicClaimPageError",
  "epicClaimNotFree",
  "epicClaimPriced",
  "epicCheckoutStarted",
  "epicClaimed",
]);

const EPIC_OR_FAB_ACTIONS: ReadonlySet<string> = new Set([
  "epicOrderPlaced",
  "showStalledCheckout",
  "bringTabToFront",
]);

const FAB_ONLY_ACTIONS: ReadonlySet<string> = new Set([
  "fabCheckoutTask",
  "fabCheckoutStarted",
  "fabCheckoutCaptcha",
  "fabCheckoutEnd",
]);

const STEAM_ONLY_ACTIONS: ReadonlySet<string> = new Set([
  "steamAddFreeLicense",
  "steamPassAgeCheck",
  "steamRegisterKey",
  "steamKeyResult",
  "steamClaimNoFreeOffer",
]);

const INDIEGALA_WHEEL_ACTIONS: ReadonlySet<string> = new Set([
  "wheelSignedOut",
  "wheelSpun",
  "giftKeysRead",
]);

const PRIME_GAMING_ACTIONS: ReadonlySet<string> = new Set([
  "primeClaimNotTried",
  "markPrimeGameClaimed",
]);

const CLAIM_FREE_GAMES_PLATFORMS: ReadonlySet<Platforms> = new Set([
  Platforms.Steam,
  Platforms.GOG,
  Platforms.IndieGala,
  Platforms.PrimeGaming,
]);

const PLATFORMS: ReadonlySet<string> = new Set(Object.values(Platforms));

function isFromExtension(sender: Browser.runtime.MessageSender | undefined): boolean {
  if (sender?.tab != null) return false;
  return !sender?.url || isExtensionPageUrl(sender.url);
}

function senderPageUrl(sender: Browser.runtime.MessageSender | undefined): string | undefined {
  return sender?.url ?? sender?.tab?.url;
}

function matchesHosts(url: string | undefined, hosts: ReadonlySet<string>): boolean {
  const host = hostOfHttpsUrl(url);
  return host !== null && hosts.has(host);
}

function hasValidTakeRedeemHost(url: string | undefined, platform: unknown): boolean {
  const safe = safeHttpsUrl(url);
  if (!safe) return false;
  try {
    const parsed = new URL(safe);
    const host = parsed.host.toLowerCase();
    if (platform === "GOG") return host === "www.gog.com";
    if (platform === "Windows") return host === "www.microsoft.com" && isMicrosoftRedeemFrame(parsed.pathname);
    if (platform === "Legacy") return host === "promo.legacygames.com";
    return false;
  } catch {
    return false;
  }
}

// Enforces sender origin/context per background action. When a unit test invokes handleMessage
// directly without sender URL/tab metadata, sender constraints are skipped unless tab/url is present.
export function isAuthorizedMessage(
  action: unknown,
  data: unknown,
  sender: Browser.runtime.MessageSender | undefined,
): boolean {
  if (typeof action !== "string") return false;

  if (POPUP_ONLY_ACTIONS.has(action)) {
    return isFromExtension(sender);
  }

  const url = senderPageUrl(sender);
  const hasSenderUrl = typeof url === "string" && url.length > 0;

  if (action === "takeRedeemTask") {
    const platform = (data as { platform?: unknown } | undefined)?.platform;
    return sender?.tab?.id != null && hasValidTakeRedeemHost(url, platform);
  }

  if (action === "startRedeemTab") {
    if (sender?.tab != null) return hasSenderUrl && matchesHosts(url, STORE_HOSTS_BY_PLATFORM[Platforms.PrimeGaming]);
    return !url || isExtensionPageUrl(url);
  }

  if (action === "pendingRedemption") {
    if (!url) return true;
    return sender?.tab == null ? (isExtensionPageUrl(url) || isAllowedStoreUrl(url)) : isAllowedStoreUrl(url);
  }

  if (action === "closeTab") {
    if (sender?.tab?.id == null) return false;
    return !hasSenderUrl || isAllowedStoreUrl(url);
  }

  if (EPIC_ONLY_ACTIONS.has(action)) {
    return !hasSenderUrl || matchesHosts(url, STORE_HOSTS_BY_PLATFORM[Platforms.Epic]);
  }
  if (EPIC_OR_FAB_ACTIONS.has(action)) {
    return !hasSenderUrl || matchesHosts(url, STORE_HOSTS_BY_PLATFORM[Platforms.Epic]) || matchesHosts(url, STORE_HOSTS_BY_PLATFORM[Platforms.Fab]);
  }
  if (FAB_ONLY_ACTIONS.has(action)) {
    return !hasSenderUrl || matchesHosts(url, STORE_HOSTS_BY_PLATFORM[Platforms.Fab]);
  }
  if (STEAM_ONLY_ACTIONS.has(action)) {
    return !hasSenderUrl || matchesHosts(url, STORE_HOSTS_BY_PLATFORM[Platforms.Steam]);
  }
  if (action === "indieGalaClaimResult") {
    return !hasSenderUrl || hostOfHttpsUrl(url) === "freebies.indiegala.com";
  }
  if (INDIEGALA_WHEEL_ACTIONS.has(action)) {
    return !hasSenderUrl || hostOfHttpsUrl(url) === "www.indiegala.com";
  }
  if (PRIME_GAMING_ACTIONS.has(action)) {
    return !hasSenderUrl || matchesHosts(url, STORE_HOSTS_BY_PLATFORM[Platforms.PrimeGaming]);
  }
  if (action === "legacySubmission") {
    if (!hasSenderUrl) return true;
    const host = hostOfHttpsUrl(url);
    return host === "promo.legacygames.com" || host === "legacygames.com";
  }
  if (action === "claimFreeGames") {
    if (!hasSenderUrl) return true;
    const platform = storePlatformForUrl(url);
    return platform !== null && CLAIM_FREE_GAMES_PLATFORMS.has(platform);
  }
  if (action === "reportHealth") {
    if (!hasSenderUrl) return true;
    const platform = (data as { platform?: unknown } | undefined)?.platform;
    if (typeof platform !== "string" || !PLATFORMS.has(platform)) return false;
    return matchesHosts(url, STORE_HOSTS_BY_PLATFORM[platform as Platforms]);
  }
  if (action === "claimConfirmed") {
    return !hasSenderUrl || isAllowedStoreUrl(url);
  }

  return false;
}

export function filterValidClaimFreeGames(rawGames: unknown, senderUrl: string | undefined): FreeGame[] {
  if (!Array.isArray(rawGames)) return [];
  const senderPlatform = senderUrl ? storePlatformForUrl(senderUrl) : null;
  if (senderUrl && senderPlatform === null) return [];

  return rawGames.filter((item): item is FreeGame => {
    if (typeof item !== "object" || item === null) return false;
    const game = item as Partial<FreeGame>;
    if (typeof game.title !== "string" || !game.title.trim()) return false;
    if (typeof game.platform !== "string" || !PLATFORMS.has(game.platform)) return false;
    if (senderPlatform !== null && game.platform !== senderPlatform) return false;
    if (!isAllowedStoreUrl(game.link, game.platform)) return false;
    return isAllowedGameImage(game.img ?? "");
  });
}
