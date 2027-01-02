import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {AccessGroup, AccessToggle, hasAccessFor, TOGGLES_ENABLED_WITH} from "@/entrypoints/utils/optionalAccess.ts";
import type {EpicMobilePlatform} from "@/entrypoints/utils/epicMobileGiveaways.ts";
import type {LoginState} from "@/entrypoints/utils/loginState.ts";

// The toggle whose optional hosts each platform's check needs; Steam and Epic use only
// required hosts.
export const PLATFORM_ACCESS_TOGGLES: Partial<Record<Platforms, AccessToggle>> = {
  [Platforms.Fab]: "fabCheck",
  [Platforms.GOG]: "gogCheck",
  [Platforms.IndieGala]: "indieGalaCheck",
  [Platforms.PrimeGaming]: "primeGamingCheck",
  [Platforms.Meta]: "metaCheck",
};

// Unset keys read as null (the popup never stores its defaults, and default parameters skip
// null), so they resolve here: Steam and Epic on, the stores needing optional hosts off.
export interface PlatformFlags {
  steamCheck?: boolean | null;
  epicCheck?: boolean | null;
  fabCheck?: boolean | null;
  gogCheck?: boolean | null;
  indieGalaCheck?: boolean | null;
  primeGamingCheck?: boolean | null;
  metaCheck?: boolean | null;
}

export const PLATFORM_FLAG_KEYS = ["steamCheck", "epicCheck", "fabCheck", "gogCheck", "indieGalaCheck", "primeGamingCheck", "metaCheck"] as const;

export const PLATFORM_BY_FLAG_KEY: Record<(typeof PLATFORM_FLAG_KEYS)[number], Platforms> = {
  steamCheck: Platforms.Steam,
  epicCheck: Platforms.Epic,
  fabCheck: Platforms.Fab,
  gogCheck: Platforms.GOG,
  indieGalaCheck: Platforms.IndieGala,
  primeGamingCheck: Platforms.PrimeGaming,
  metaCheck: Platforms.Meta,
};

export function resolvePlatformToggles(flags: PlatformFlags): {
  claimSteam: boolean;
  claimEpic: boolean;
  claimFab: boolean;
  claimGog: boolean;
  claimIndieGala: boolean;
  claimPrimeGaming: boolean;
  claimMeta: boolean;
} {
  return {
    claimSteam: flags.steamCheck !== false,
    claimEpic: flags.epicCheck !== false,
    // Fab's switch sits under Epic Games and shows only while Epic is on.
    claimFab: flags.epicCheck !== false && flags.fabCheck === true,
    claimGog: flags.gogCheck === true,
    claimIndieGala: flags.indieGalaCheck === true,
    claimPrimeGaming: flags.primeGamingCheck === true,
    claimMeta: flags.metaCheck === true,
  };
}

export function switchedOnStores(flags: PlatformFlags): Record<Platforms, boolean> {
  const toggles = resolvePlatformToggles(flags);
  return {
    [Platforms.Steam]: toggles.claimSteam,
    [Platforms.Epic]: toggles.claimEpic,
    [Platforms.Fab]: toggles.claimFab,
    [Platforms.GOG]: toggles.claimGog,
    [Platforms.IndieGala]: toggles.claimIndieGala,
    [Platforms.PrimeGaming]: toggles.claimPrimeGaming,
    [Platforms.Meta]: toggles.claimMeta,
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

// Turning Prime Gaming on also picks its Epic and GOG offers for the stores that are on (the user has
// those accounts); later changes on either side are left alone.
export function togglesEnabledWith(toggle: AccessToggle, flags: PlatformFlags, granted: ReadonlySet<AccessGroup>): AccessToggle[] {
  const always = TOGGLES_ENABLED_WITH[toggle] ?? [];
  if (toggle !== "primeGamingCheck") return [...always];
  const stores = enabledStores(flags, granted);
  const picks: AccessToggle[] = [
    ...(stores.includes(Platforms.Epic) ? ["primeGamingClaimEpic" as const] : []),
    ...(stores.includes(Platforms.GOG) ? ["primeGamingClaimGog" as const] : []),
  ];
  return [...always, ...picks];
}

// Only a recorded `false`: no answer yet is not signed out.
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

// Publisher sales are on when nothing is stored; a new install stores them off (handleInstall). Mobile giveaways
// default off (games for a phone); each also needs Epic on and its site access granted.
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
