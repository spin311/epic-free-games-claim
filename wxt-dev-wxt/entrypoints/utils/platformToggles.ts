import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {AccessGroup, AccessToggle, hasAccessFor} from "@/entrypoints/utils/optionalAccess.ts";
import type {EpicMobilePlatform} from "@/entrypoints/utils/epicMobileGiveaways.ts";

export const PLATFORM_ACCESS_TOGGLES: Partial<Record<Platforms, AccessToggle>> = {
  [Platforms.GOG]: "gogCheck",
  [Platforms.IndieGala]: "indieGalaCheck",
  [Platforms.PrimeGaming]: "primeGamingCheck",
};

// Steam and Epic default ON; GOG, IndieGala and Prime Gaming default OFF (they need optional host
// access, and GOG on meant granting gog.com for Prime offers also switched on GOG claiming). The
// popup never writes its defaults, and getStorageItems returns raw storage, so an unset value
// resolves opposite ways for the two groups. A raw `null` would not trigger a default parameter
// (only `undefined` does), so the first run would silently skip Steam and Epic.
export function resolvePlatformToggles(flags: {
  steamCheck?: boolean | null;
  epicCheck?: boolean | null;
  gogCheck?: boolean | null;
  indieGalaCheck?: boolean | null;
  primeGamingCheck?: boolean | null;
}): {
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

const EPIC_MOBILE_TOGGLES = {
  android: "epicAndroidCheck",
  ios: "epicIosCheck",
} as const satisfies Record<EpicMobilePlatform, AccessToggle>;

type EpicExtraFlags = { epicSalesCheck?: boolean | null } &
    Partial<Record<typeof EPIC_MOBILE_TOGGLES[EpicMobilePlatform], boolean | null>>;

// Publisher sales default ON (claimed like the curated games), mobile giveaways OFF. Each is
// effective only while Epic is on, its flag is on and its site access is granted.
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
