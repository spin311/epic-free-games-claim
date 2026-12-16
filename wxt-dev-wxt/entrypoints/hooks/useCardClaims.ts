import {useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {useOptionalAccess} from "@/entrypoints/hooks/useOptionalAccess.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {canClaimFromCard, pickablePlatforms} from "@/entrypoints/utils/listOnly.ts";

// Live: the switches and site access can change while the popup is open.
export function useCardClaims(): (game: FreeGame) => boolean {
    const steamCheck = useStorageValue<boolean>("steamCheck");
    const epicCheck = useStorageValue<boolean>("epicCheck");
    const fabCheck = useStorageValue<boolean>("fabCheck");
    const gogCheck = useStorageValue<boolean>("gogCheck");
    const indieGalaCheck = useStorageValue<boolean>("indieGalaCheck");
    const {granted} = useOptionalAccess();
    const platforms = pickablePlatforms({steamCheck, epicCheck, fabCheck, gogCheck, indieGalaCheck}, granted);
    return (game) => canClaimFromCard(game, platforms);
}
