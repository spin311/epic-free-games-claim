import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { isLunaRegionalHost } from "@/entrypoints/utils/optionalAccess.ts";
import { FAB_LOGIN_URL } from "@/entrypoints/utils/fabGiveaway.ts";

// Only sign-in pages: the store's own page or the popup's recheck records the state, and nothing is claimed.

// The plain login page sends a signed-in user to their account page, where no content script runs;
// redirected to the store, epic.content.ts records the session.
export const EPIC_LOGIN_URL = "https://www.epicgames.com/id/login?redirectUrl=https%3A%2F%2Fstore.epicgames.com%2Fen-US%2F";
export const STEAM_LOGIN_URL = "https://store.steampowered.com/login/";
export const GOG_LOGIN_URL = "https://www.gog.com/en";
export const INDIEGALA_LOGIN_URL = "https://www.indiegala.com/login";

export const META_LOGIN_URL = "https://www.meta.com/en-gb/experiences/meta-horizon-plus/";

// "Get" sends a session Epic no longer accepts to store.epicgames.com/login, which redirects here (seen Dec 19 2026).
export function isEpicSignInPage(url: string): boolean {
    try {
        const { protocol, host, pathname } = new URL(url);
        if (protocol !== "https:") return false;
        if (host === "www.epicgames.com") return pathname === "/id/login" || pathname.startsWith("/id/login/");
        return host === "store.epicgames.com" && pathname === "/login";
    } catch {
        return false;
    }
}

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
        case Platforms.Fab:
            return FAB_LOGIN_URL;
        case Platforms.GOG:
            return GOG_LOGIN_URL;
        case Platforms.IndieGala:
            return INDIEGALA_LOGIN_URL;
        case Platforms.Meta:
            return META_LOGIN_URL;
        case Platforms.PrimeGaming:
            return primeGamingLoginUrl(primeRegionalHost);
    }
}
