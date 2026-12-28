import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { LUNA_REGIONAL_HOSTS } from "@/entrypoints/utils/optionalAccess.ts";
import type { RedeemPlatform } from "@/entrypoints/utils/pendingRedemptions.ts";

const EXTENSION_PROTOCOLS: ReadonlySet<string> = new Set([
  "chrome-extension:",
  "moz-extension:",
  "safari-web-extension:",
]);

const PRIME_GAMING_HOSTS: ReadonlySet<string> = new Set([
  "gaming.amazon.com",
  "luna.amazon.com",
  ...LUNA_REGIONAL_HOSTS,
]);

export const STORE_HOSTS_BY_PLATFORM: Readonly<Record<Platforms, ReadonlySet<string>>> = {
  [Platforms.Epic]: new Set(["store.epicgames.com"]),
  [Platforms.Steam]: new Set(["store.steampowered.com"]),
  [Platforms.Fab]: new Set(["www.fab.com"]),
  [Platforms.GOG]: new Set(["www.gog.com"]),
  [Platforms.IndieGala]: new Set(["freebies.indiegala.com", "www.indiegala.com"]),
  [Platforms.PrimeGaming]: PRIME_GAMING_HOSTS,
};

const EXTRA_REDEEM_HOSTS: ReadonlySet<string> = new Set([
  "account.microsoft.com",
  "www.microsoft.com",
  "promo.legacygames.com",
  "legacygames.com",
]);

const ALL_ALLOWED_HOSTS: ReadonlySet<string> = new Set([
  ...Object.values(STORE_HOSTS_BY_PLATFORM).flatMap((hosts) => [...hosts]),
  ...EXTRA_REDEEM_HOSTS,
]);

export const REDEEM_HOSTS_BY_PLATFORM: Readonly<Record<RedeemPlatform, ReadonlySet<string>>> = {
  GOG: new Set(["www.gog.com", ...PRIME_GAMING_HOSTS]),
  Windows: new Set(["account.microsoft.com", ...PRIME_GAMING_HOSTS]),
  Legacy: new Set(["promo.legacygames.com", "legacygames.com", ...PRIME_GAMING_HOSTS]),
  Steam: new Set(["store.steampowered.com"]),
  IndieGala: new Set(["www.indiegala.com", "freebies.indiegala.com"]),
};

export function safeHttpsUrl(url: unknown): string | null {
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" ? trimmed : null;
  } catch {
    return null;
  }
}

export function isExtensionPageUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return EXTENSION_PROTOCOLS.has(new URL(url).protocol);
  } catch {
    return false;
  }
}

export function hostOfHttpsUrl(url: unknown): string | null {
  const safe = safeHttpsUrl(url);
  if (!safe) return null;
  try {
    return new URL(safe).host.toLowerCase();
  } catch {
    return null;
  }
}

export function isAllowedStoreUrl(url: unknown, platform?: Platforms): boolean {
  const host = hostOfHttpsUrl(url);
  if (!host) return false;
  const allowed = platform ? STORE_HOSTS_BY_PLATFORM[platform] : ALL_ALLOWED_HOSTS;
  return allowed.has(host);
}

export function isAllowedRedeemUrl(url: unknown, platform: RedeemPlatform): boolean {
  const host = hostOfHttpsUrl(url);
  if (!host) return false;
  return REDEEM_HOSTS_BY_PLATFORM[platform].has(host);
}

export function isAllowedGameImage(img: unknown): boolean {
  if (typeof img !== "string") return false;
  if (img === "") return true;
  if (img.startsWith("/icon/") && !img.includes("..")) return true;
  return safeHttpsUrl(img) !== null;
}

export function storePlatformForUrl(url: string | undefined): Platforms | null {
  const host = hostOfHttpsUrl(url);
  if (!host) return null;
  for (const [platform, hosts] of Object.entries(STORE_HOSTS_BY_PLATFORM) as [Platforms, ReadonlySet<string>][]) {
    if (hosts.has(host)) return platform;
  }
  return null;
}
