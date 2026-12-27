import { APP_PLATFORMS, type AppPlatform } from "@/android-app/stores.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import {
    CLAIM_TAB_SPACING_MS, EPIC_CLAIM_SPACING_MS, EPIC_CLAIM_TAB_MAX_WAIT_MS, EPIC_ORDER_WINDOW_MS, EPIC_ORDERS_PER_WINDOW,
} from "@/entrypoints/utils/claimPacing.ts";
import { INDIEGALA_FREEBIES_URL } from "@/entrypoints/utils/indieGalaGiveaway.ts";
import { LOGIN_STATE_KEYS, PRIME_MEMBERSHIP_KEY } from "@/entrypoints/utils/loginState.ts";
import { storeLoginUrl } from "@/entrypoints/utils/loginUrls.ts";
import { LUNA_REGIONAL_HOSTS } from "@/entrypoints/utils/optionalAccess.ts";
import { shortStoreName } from "@/entrypoints/utils/platformFilter.ts";
import { LUNA_CLAIMS_URL } from "@/entrypoints/utils/primeGamingApi.ts";
import { REDEEM_CODE_PARAM, REDEEM_TITLE_PARAM } from "@/entrypoints/utils/redeemCode.ts";
import { RUNTIME_CONTENT_SCRIPTS } from "@/entrypoints/utils/runtimeContentScripts.ts";

// What the app's Kotlin code needs to know about the stores, written to claim-config.json at build time, so no
// address or waiting time is typed twice.

type StaticScript = { matches: string[]; js: string[] };

const SCRIPTS: Record<AppPlatform, string> = {
    [Platforms.Epic]: "epic",
    [Platforms.Steam]: "steam",
    [Platforms.GOG]: "gog",
    [Platforms.IndieGala]: "indiegala",
    [Platforms.PrimeGaming]: "primegaming",
};

// Hosts a claim or a sign-in may move to without leaving the app, subdomains included.
const AMAZON_SITES = ["amazon.com", ...LUNA_REGIONAL_HOSTS.map((host) => host.replace(/^luna\./, ""))];
const SITES: Record<AppPlatform, string[]> = {
    [Platforms.Epic]: ["epicgames.com"],
    [Platforms.Steam]: ["steampowered.com", "steamcommunity.com"],
    [Platforms.GOG]: ["gog.com"],
    [Platforms.IndieGala]: ["indiegala.com"],
    // Epic's is where Amazon links an Epic account for its Epic offers.
    [Platforms.PrimeGaming]: [...AMAZON_SITES, "epicgames.com"],
};

// Where a sign-in shows: IndieGala's sign-in site isn't the site its script runs on, and Prime Gaming's script
// reads the session only when asked for the games.
const SIGN_IN_CHECKS: Partial<Record<AppPlatform, { url: string; action?: string }>> = {
    [Platforms.IndieGala]: { url: INDIEGALA_FREEBIES_URL },
    [Platforms.PrimeGaming]: { url: LUNA_CLAIMS_URL, action: "getFreeGames" },
};

export function claimConfig(staticScripts: readonly StaticScript[]) {
    const matchesOf = (script: string): string[] => {
        const declared = staticScripts.find(({ js }) => js.includes(`content-scripts/${script}.js`));
        if (declared) return declared.matches;
        const runtime = RUNTIME_CONTENT_SCRIPTS[script as keyof typeof RUNTIME_CONTENT_SCRIPTS];
        if (!runtime) throw new Error(`No page addresses for the ${script} script`);
        return [...runtime.matches, ...(runtime.extraMatches ?? []).flatMap(({ matches }) => matches)];
    };
    return {
        epicClaimMaxMs: EPIC_CLAIM_TAB_MAX_WAIT_MS,
        epicSpacingMs: EPIC_CLAIM_SPACING_MS,
        epicOrderWindowMs: EPIC_ORDER_WINDOW_MS,
        epicOrdersPerWindow: EPIC_ORDERS_PER_WINDOW,
        spacingMs: CLAIM_TAB_SPACING_MS,
        redeemCodeParam: REDEEM_CODE_PARAM,
        redeemTitleParam: REDEEM_TITLE_PARAM,
        primeClaimsUrl: LUNA_CLAIMS_URL,
        primeMembershipKey: PRIME_MEMBERSHIP_KEY,
        stores: APP_PLATFORMS.map((platform) => ({
            platform,
            name: shortStoreName(platform),
            script: SCRIPTS[platform],
            matches: matchesOf(SCRIPTS[platform]),
            sites: SITES[platform],
            loginUrl: storeLoginUrl(platform, null),
            loginStateKey: LOGIN_STATE_KEYS[platform],
            signInCheck: SIGN_IN_CHECKS[platform] ?? null,
        })),
    };
}
