import {useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {EPIC_CLAIMED_KEY, EPIC_UNAVAILABLE_KEY, withEpicClaimStatus} from "@/entrypoints/utils/epicGames.ts";
import {withoutEnded} from "@/entrypoints/utils/gameDates.ts";

// Every store's listed games that are free now or soon, with Epic's claim
// marks. Read-only and live: the background writes the lists (the install
// listing may still be running while the popup opens), and useStorage would
// write what it read back over a newer list.
export function useCurrentGames(): FreeGame[] {
    const steamGames = useStorageValue<FreeGame[]>("steamGames") ?? [];
    const listedEpicGames = useStorageValue<FreeGame[]>("epicGames") ?? [];
    const epicClaimed = useStorageValue<string[]>(EPIC_CLAIMED_KEY);
    const epicUnavailable = useStorageValue<string[]>(EPIC_UNAVAILABLE_KEY);
    const epicGames = withEpicClaimStatus(listedEpicGames, epicClaimed ?? [], epicUnavailable ?? []);
    const gogGames = useStorageValue<FreeGame[]>("gogGames") ?? [];
    // The background marks IndieGala's claimed freebies in the list itself
    // (see withIndieGalaClaimStatus).
    const indieGalaGames = useStorageValue<FreeGame[]>("indieGalaGames") ?? [];
    const primeGamingGames = useStorageValue<FreeGame[]>("primeGamingGames") ?? [];
    // A stored list can still hold giveaways that have ended (see withoutEnded).
    return withoutEnded([...epicGames, ...primeGamingGames, ...steamGames, ...gogGames, ...indieGalaGames]);
}
