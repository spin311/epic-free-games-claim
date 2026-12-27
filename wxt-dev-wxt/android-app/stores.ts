import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { ALL_PLATFORMS } from "@/entrypoints/utils/platformFilter.ts";

// Fab claims from the extension's background and has no page script the app could run.
export type AppPlatform = Exclude<Platforms, Platforms.Fab>;

export const APP_PLATFORMS: readonly AppPlatform[] =
    ALL_PLATFORMS.filter((platform): platform is AppPlatform => platform !== Platforms.Fab);
