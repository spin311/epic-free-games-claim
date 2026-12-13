import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {AccessGroup, AccessToggle, hasAccessFor} from "@/entrypoints/utils/optionalAccess.ts";
import type {EpicMobilePlatform} from "@/entrypoints/utils/epicMobileGiveaways.ts";
import type {LoginState} from "@/entrypoints/utils/loginState.ts";

// The toggle whose optional hosts each platform's own check needs (see
// optionalAccess.ts); Steam and Epic use only required hosts.
export const PLATFORM_ACCESS_TOGGLES: Partial<Record<Platforms, AccessToggle>> = {
  [Platforms.GOG]: "gogCheck",
  [Platforms.IndieGala]: "indieGalaCheck",
  [Platforms.PrimeGaming]: "primeGamingCheck",
};

// Steam and Epic default ON; GOG, IndieGala and Prime Gaming default OFF on a
// fresh install (they need optional host access, and GOG defaulting on meant
// granting gog.com for GOG-linked Prime offers also switched on GOG giveaway
// claiming) — so an unset ("never stored") value must resolve opposite ways
// for the two groups. This is a pure, testable extraction of that asymmetry:
// getStorageItems returns raw storage, not the useStorage hook's own
// defaultValue, and the popup never writes its defaults to storage (only a
// switch the user flips is stored).
//
// Steam/Epic are included too even though they default ON: passing
// a raw `null` straight into getEpicGamesList(shouldClaim: boolean = true)
// does NOT fall back to the default — JS default parameters only trigger for
// `undefined`, and getStorageItems resolves an unset key to `null`. Without
// resolving it here first, the very first (install-time) run silently never
// claims or detects login state for Steam/Epic on a fresh install.
export interface PlatformFlags {
  steamCheck?: boolean | null;
  epicCheck?: boolean | null;
  gogCheck?: boolean | null;
  indieGalaCheck?: boolean | null;
  primeGamingCheck?: boolean | null;
}

export const PLATFORM_FLAG_KEYS = ["steamCheck", "epicCheck", "gogCheck", "indieGalaCheck", "primeGamingCheck"] as const;

export function resolvePlatformToggles(flags: PlatformFlags): {
  claimSteam: boolean;
  claimEpic: boolean;
  claimGog: boolean;
  claimIndieGala: boolean;
  claimPrimeGaming: boolean;
} {
  return {
    claimSteam: flags.steamCheck !== false,
    claimEpic: flags.epicCheck !== false,
    claimGog: flags.gogCheck === true,
    claimIndieGala: flags.indieGalaCheck === true,
    claimPrimeGaming: flags.primeGamingCheck === true,
  };
}

export function switchedOnStores(flags: PlatformFlags): Record<Platforms, boolean> {
  const toggles = resolvePlatformToggles(flags);
  return {
    [Platforms.Steam]: toggles.claimSteam,
    [Platforms.Epic]: toggles.claimEpic,
    [Platforms.GOG]: toggles.claimGog,
    [Platforms.IndieGala]: toggles.claimIndieGala,
    [Platforms.PrimeGaming]: toggles.claimPrimeGaming,
  };
}

// The stores a run checks: switched on, with their site access granted.
export function enabledStores(flags: PlatformFlags, granted: ReadonlySet<AccessGroup>): Platforms[] {
  const isOn = switchedOnStores(flags);
  return (Object.keys(isOn) as Platforms[]).filter((platform) => {
    const toggle = PLATFORM_ACCESS_TOGGLES[platform];
    return isOn[platform] && (!toggle || hasAccessFor(toggle, granted));
  });
}

// Only a recorded `false`: no answer yet is not signed out (see loginState.ts).
export function signedOutStores(enabled: readonly Platforms[], loginStates: Partial<Record<Platforms, LoginState>>): Platforms[] {
  return enabled.filter((platform) => loginStates[platform] === false);
}

// Each mobile platform's switch: most people own only one kind of phone.
const EPIC_MOBILE_TOGGLES = {
  android: "epicAndroidCheck",
  ios: "epicIosCheck",
} as const satisfies Record<EpicMobilePlatform, AccessToggle>;

type EpicExtraFlags = { epicSalesCheck?: boolean | null } &
    Partial<Record<typeof EPIC_MOBILE_TOGGLES[EpicMobilePlatform], boolean | null>>;

// What Epic's check adds to Epic's curated list: games a publisher made free
// for a while (default ON: they're claimed like the curated ones) and Epic's
// mobile giveaways per platform (default OFF: games for a phone). Each is
// effective only while Epic is on, its flag is on and its site access is
// granted.
export function resolveEpicExtras(
    flags: EpicExtraFlags,
    isEpicOn: boolean,
    granted: ReadonlySet<AccessGroup>
): { searchSales: boolean; mobilePlatforms: EpicMobilePlatform[] } {
  const platforms = Object.keys(EPIC_MOBILE_TOGGLES) as EpicMobilePlatform[];
  return {
    searchSales: isEpicOn && flags.epicSalesCheck !== false && hasAccessFor("epicSalesCheck", granted),
    mobilePlatforms: platforms.filter((platform) => {
      const toggle = EPIC_MOBILE_TOGGLES[platform];
      return isEpicOn && flags[toggle] === true && hasAccessFor(toggle, granted);
    }),
  };
}
