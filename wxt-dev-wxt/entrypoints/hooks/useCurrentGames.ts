import {useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {useEnabledStores} from "@/entrypoints/hooks/useEnabledStores.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {EPIC_CLAIMED_KEY, EPIC_UNAVAILABLE_KEY, withEpicClaimStatus, withoutRegionBlocked} from "@/entrypoints/utils/epicGames.ts";
import {withoutEnded} from "@/entrypoints/utils/gameDates.ts";
import {FAB_GAMES_KEY} from "@/entrypoints/utils/fabGiveaway.ts";
import {isFromStores} from "@/entrypoints/utils/platformFilter.ts";

// Read-only and live: the background writes these lists, and the install listing may still
// be running as the popup opens. Only stores that are on: the background still lists Epic and
// Steam while they're off.
export function useCurrentGames(): FreeGame[] {
    const enabled = useEnabledStores();
    const steamGames = useStorageValue<FreeGame[]>("steamGames") ?? [];
    const listedEpicGames = useStorageValue<FreeGame[]>("epicGames") ?? [];
    const epicClaimed = useStorageValue<string[]>(EPIC_CLAIMED_KEY);
    const epicUnavailable = useStorageValue<string[]>(EPIC_UNAVAILABLE_KEY);
    const epicGames = withoutRegionBlocked(withEpicClaimStatus(listedEpicGames, epicClaimed ?? [], epicUnavailable ?? []));
    const fabGames = useStorageValue<FreeGame[]>(FAB_GAMES_KEY) ?? [];
    const gogGames = useStorageValue<FreeGame[]>("gogGames") ?? [];
    // The background marks IndieGala's claimed freebies in the list itself.
    const indieGalaGames = useStorageValue<FreeGame[]>("indieGalaGames") ?? [];
    const metaGames = useStorageValue<FreeGame[]>("metaGames") ?? [];
    const primeGamingGames = useStorageValue<FreeGame[]>("primeGamingGames") ?? [];
    // A stored list can still hold giveaways that have ended.
    return withoutEnded([...epicGames, ...fabGames, ...primeGamingGames, ...steamGames, ...gogGames, ...indieGalaGames, ...metaGames])
        .filter((game) => isFromStores(game, enabled));
}

export function useUpcomingGames(): FreeGame[] {
    const enabled = useEnabledStores();
    return withoutEnded(useStorageValue<FreeGame[]>("futureGames") ?? []).filter((game) => isFromStores(game, enabled));
}
