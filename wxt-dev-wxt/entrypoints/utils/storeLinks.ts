import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { LUNA_REGIONAL_HOSTS } from "@/entrypoints/utils/optionalAccess.ts";

// The sites a store page's own listing may link to. Fab is listed by the background only.
const LISTING_HOSTS: Readonly<Partial<Record<Platforms, readonly string[]>>> = {
    [Platforms.Epic]: ["store.epicgames.com"],
    [Platforms.Steam]: ["store.steampowered.com"],
    [Platforms.GOG]: ["www.gog.com"],
    [Platforms.Meta]: ["www.meta.com"],
    [Platforms.IndieGala]: ["freebies.indiegala.com", "www.indiegala.com"],
    [Platforms.PrimeGaming]: ["gaming.amazon.com", "luna.amazon.com", ...LUNA_REGIONAL_HOSTS],
};

export function isHttpsUrl(value: unknown): value is string {
    if (typeof value !== "string") return false;
    try {
        return new URL(value).protocol === "https:";
    } catch {
        return false;
    }
}

export function isStoreListingLink(platform: Platforms, link: unknown): boolean {
    return isHttpsUrl(link) && LISTING_HOSTS[platform]?.includes(new URL(link).host) === true;
}
