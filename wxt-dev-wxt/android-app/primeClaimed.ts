import { gameKey } from "@/entrypoints/utils/newGames.ts";
import { fetchPrimeLookup, LUNA_HOST } from "@/entrypoints/utils/primeGamingApi.ts";
import { isLunaRegionalHost } from "@/entrypoints/utils/optionalAccess.ts";

// The app's daily check asks Amazon without the user's login, so only Luna's own pages can tell what the user
// already claimed.
export function isLunaClaimsPage(url: string): boolean {
    const { host, pathname } = new URL(url);
    return (host === LUNA_HOST || isLunaRegionalHost(host)) && pathname.startsWith("/claims");
}

// The app's ids (gameId in listing.ts) of the offers Amazon says are claimed. Null when it doesn't say.
export async function readClaimedPrimeIds(origin: string, fetchImpl: typeof fetch = fetch): Promise<string[] | null> {
    try {
        const lookup = await fetchPrimeLookup(fetchImpl, origin);
        return lookup.status === "ok" ? lookup.offers.filter((offer) => offer.isClaimed === true).map(({ game }) => gameKey(game)) : null;
    } catch (error: unknown) {
        console.warn("[primegaming] couldn't read the claimed offers:", error);
        return null;
    }
}
