import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { ALL_PLATFORMS } from "@/entrypoints/utils/platformFilter.ts";

// The stores the app has a page script and a login page for. A new store of the extension is added here once it does.
const SUPPORTED = [Platforms.Epic, Platforms.PrimeGaming, Platforms.Steam, Platforms.GOG, Platforms.IndieGala] as const;
export type AppPlatform = typeof SUPPORTED[number];

export const APP_PLATFORMS: readonly AppPlatform[] =
    ALL_PLATFORMS.filter((platform): platform is AppPlatform => (SUPPORTED as readonly Platforms[]).includes(platform));
