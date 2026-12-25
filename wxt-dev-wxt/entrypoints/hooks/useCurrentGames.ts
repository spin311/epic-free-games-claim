import {useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {useEnabledStores} from "@/entrypoints/hooks/useEnabledStores.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {EPIC_CLAIMED_KEY, EPIC_UNAVAILABLE_KEY, withEpicClaimStatus} from "@/entrypoints/utils/epicGames.ts";
import {withoutEnded} from "@/entrypoints/utils/gameDates.ts";

// Read-only and live: the background writes these lists, and the install listing may still
// be running as the popup opens. Only stores that are on: the background also lists some that
// are off.
export function useCurrentGames(): FreeGame[] {
    // Before the lists, so a store that's off doesn't show for a moment as the popup opens.
    const enabled = useEnabledStores();
    const steamGames = useStorageValue<FreeGame[]>("steamGames") ?? [];
    const listedEpicGames = useStorageValue<FreeGame[]>("epicGames") ?? [];
    const epicClaimed = useStorageValue<string[]>(EPIC_CLAIMED_KEY);
    const epicUnavailable = useStorageValue<string[]>(EPIC_UNAVAILABLE_KEY);
    const epicGames = withEpicClaimStatus(listedEpicGames, epicClaimed ?? [], epicUnavailable ?? []);
    const gogGames = useStorageValue<FreeGame[]>("gogGames") ?? [];
    // The background marks IndieGala's claimed freebies in the list itself.
    const indieGalaGames = useStorageValue<FreeGame[]>("indieGalaGames") ?? [];
    const primeGamingGames = useStorageValue<FreeGame[]>("primeGamingGames") ?? [];
    // A stored list can still hold giveaways that have ended.
    return withoutEnded([...epicGames, ...primeGamingGames, ...steamGames, ...gogGames, ...indieGalaGames])
        .filter((game) => enabled.includes(game.platform));
}
