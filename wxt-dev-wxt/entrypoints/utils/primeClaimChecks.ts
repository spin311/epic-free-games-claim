import { FreeGame } from "@/entrypoints/types/freeGame.ts";
import { PlatformHealth, unresolvedProblem } from "@/entrypoints/utils/health.ts";
import type { PrimeOffer } from "@/entrypoints/utils/primeGamingApi.ts";

// Offers a scheduled run leaves alone until the user has done something first.
export interface PrimeHold {
  unlinked: readonly FreeGame[];
  waitingForGog: readonly FreeGame[];
}

export const EMPTY_PRIME_HOLD: PrimeHold = { unlinked: [], waitingForGog: [] };

// Nearer its end an offer is claimed signed out too: its code then waits in the pending list instead of being lost.
export const GOG_HOLD_MIN_LEFT_MS = 3 * 24 * 60 * 60 * 1000;

export function holdPrimeOffers(
    offers: readonly PrimeOffer[],
    claimable: readonly FreeGame[],
    isGogSignedOut: boolean,
    now: Date
): PrimeHold {
  const listed = offers.filter((offer) => claimable.includes(offer.game));
  const endsLate = ({ endDate }: FreeGame) => !!endDate && Date.parse(endDate) - now.getTime() > GOG_HOLD_MIN_LEFT_MS;
  return {
    unlinked: listed.filter((offer) => offer.needsAccountLink).map((offer) => offer.game),
    waitingForGog: listed
        .filter((offer) => isGogSignedOut && !offer.needsAccountLink && offer.externalPlatform === "GOG" && endsLate(offer.game))
        .map((offer) => offer.game),
  };
}

// Every run finds the same unlinked account, so a warning that shows, or that the user dismissed, isn't recorded again.
export function isWarnedAboutLink(health: PlatformHealth | null, game: string | undefined): boolean {
  const error = unresolvedProblem(health);
  return error !== null && error.detailKey === "healthPrimeLinkAccount" && error.game === game;
}

// Longer than a claim tab takes, so "Claim now" pressed twice doesn't report a claim that is still going.
export const CLAIM_SETTLE_MS = 5 * 60 * 1000;

// A try Amazon doesn't show as claimed, which no warning recorded since then is about.
export function isClaimUnreported(
    health: PlatformHealth | null,
    game: string | undefined,
    triedAt: string | undefined,
    now: Date
): boolean {
  if (!triedAt || !(now.getTime() - Date.parse(triedAt) >= CLAIM_SETTLE_MS)) return false;
  const error = health?.lastError;
  return !(error && error.game === game && error.at >= triedAt);
}
