import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { isLunaRegionalHost } from "@/entrypoints/utils/optionalAccess.ts";

// Where a store's "Log in" link goes. Only a sign-in page: the store's own page
// (or the popup's sign-in recheck) records the state, and nothing is claimed.

// Confirmed live: the plain login page sends an already signed-in user to
// their account page, where no content script runs. Redirected to the store,
// epic.content.ts sees the session and records it (which also lifts the
// background's "signed out" pause on claiming).
export const EPIC_LOGIN_URL = "https://www.epicgames.com/id/login?redirectUrl=https%3A%2F%2Fstore.epicgames.com%2Fen-US%2F";
export const STEAM_LOGIN_URL = "https://store.steampowered.com/login/";
export const GOG_LOGIN_URL = "https://www.gog.com/en";
export const INDIEGALA_LOGIN_URL = "https://www.indiegala.com/login";

// On the user's own Luna site once a check found it: a .com page can't see a
// session on e.g. amazon.de, and Amazon's redirect there isn't consistent.
export function primeGamingLoginUrl(regionalHost: unknown): string {
    return isLunaRegionalHost(regionalHost) ? `https://${regionalHost}/claims/home` : "https://gaming.amazon.com/home";
}

export function storeLoginUrl(platform: Platforms, primeRegionalHost: unknown): string {
    switch (platform) {
        case Platforms.Epic:
            return EPIC_LOGIN_URL;
        case Platforms.Steam:
            return STEAM_LOGIN_URL;
        case Platforms.GOG:
            return GOG_LOGIN_URL;
        case Platforms.IndieGala:
            return INDIEGALA_LOGIN_URL;
        case Platforms.PrimeGaming:
            return primeGamingLoginUrl(primeRegionalHost);
    }
}
