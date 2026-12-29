import { ACCESS_GROUP_ORIGINS } from "@/entrypoints/utils/optionalAccess.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";

// A call, not a constant, so tests can stand in for the build.
export function isSafari(): boolean {
    return import.meta.env.SAFARI === true;
}

export type InstallStore = Platforms.Epic | Platforms.Steam;

// Safari grants no site at install, not even a required one, so the popup asks for the sites the other
// browsers grant then. Each is in the Safari manifest's host_permissions (wxt.config.ts).
export const INSTALL_STORE_ORIGINS: Readonly<Record<InstallStore, readonly string[]>> = {
    [Platforms.Epic]: [
        ...ACCESS_GROUP_ORIGINS.epicStore,
        "https://www.epicgames.com/*",
        "https://store-site-backend-static-ipv4.ak.epicgames.com/*",
    ],
    [Platforms.Steam]: ["https://store.steampowered.com/*"],
};

type ContainsApi = { contains(permissions: { origins: string[] }): Promise<boolean> };

export async function storesWithoutAccess(stores: readonly InstallStore[], permissions: ContainsApi): Promise<InstallStore[]> {
    const granted = await Promise.all(stores.map((store) => permissions.contains({ origins: [...INSTALL_STORE_ORIGINS[store]] })));
    return stores.filter((_, index) => !granted[index]);
}
