import { FreeGame } from "@/entrypoints/types/freeGame.ts";
import { activeProblem, PlatformHealth, unresolvedProblem } from "@/entrypoints/utils/health.ts";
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

// When each listed offer's last try was reported, by offer key: every try gets one warning at most, and
// a link warning the user dismissed stays away for that offer.
export const PRIME_REPORTED_KEY = "primeGamingClaimReports";
export type PrimeReports = Record<string, string>;

export function withPrimeReport(reports: unknown, offerKey: string, now: Date): PrimeReports {
  return { ...(reports as PrimeReports | null), [offerKey]: now.toISOString() };
}

export function pruneToListed(reports: unknown, listedKeys: ReadonlySet<string>): PrimeReports {
  return Object.fromEntries(Object.entries((reports as PrimeReports | null) ?? {}).filter(([key]) => listedKeys.has(key)));
}

// The store holds one warning, so this never replaces one that shows. Gone or resolved, the link is still missing.
export function isLinkWarningDue(health: PlatformHealth | null, wasReported: boolean): boolean {
  if (activeProblem(health)) return false;
  const isUsersChoice = unresolvedProblem(health) !== null
      && (health?.dismissedWhy === "dismissed" || health?.dismissedWhy === "storeOff");
  return !(isUsersChoice && wasReported);
}

// Longer than a claim tab takes, so "Claim now" pressed twice doesn't report a claim that is still going.
export const CLAIM_SETTLE_MS = 5 * 60 * 1000;

// A try Amazon doesn't show as claimed, and nothing was reported about since.
export function isTryUnreported(triedAt: string | undefined, reportedAt: string | undefined, now: Date): boolean {
  if (!triedAt || !(now.getTime() - Date.parse(triedAt) >= CLAIM_SETTLE_MS)) return false;
  return !(reportedAt && reportedAt >= triedAt);
}
