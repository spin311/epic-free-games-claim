import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { epicProductKey } from "@/entrypoints/utils/epicGames.ts";
import { steamAppId } from "@/entrypoints/utils/steamOwnership.ts";

export function claimGameKey(platform: Platforms, url: string | undefined): string | undefined {
    if (!url) return undefined;
    if (platform === Platforms.Epic) return epicProductKey(url) ?? undefined;
    if (platform === Platforms.Steam) {
        const id = steamAppId(url);
        return id === null ? undefined : String(id);
    }
    return undefined;
}
