import {useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {useOptionalAccess} from "@/entrypoints/hooks/useOptionalAccess.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {canClaimFromCard, isListOnly, LIST_ONLY_KEY, pickablePlatforms} from "@/entrypoints/utils/listOnly.ts";
import {SkipReason} from "@/entrypoints/utils/skipRules.ts";

// Live: the switches and site access can change while the popup is open.
export function useCardClaims(): (game: FreeGame, skipped: SkipReason | null) => boolean {
    const listOnly = isListOnly(useStorageValue<boolean>(LIST_ONLY_KEY));
    const steamCheck = useStorageValue<boolean>("steamCheck");
    const epicCheck = useStorageValue<boolean>("epicCheck");
    const gogCheck = useStorageValue<boolean>("gogCheck");
    const indieGalaCheck = useStorageValue<boolean>("indieGalaCheck");
    const {granted} = useOptionalAccess();
    const platforms = pickablePlatforms({steamCheck, epicCheck, gogCheck, indieGalaCheck}, granted);
    return (game, skipped) => canClaimFromCard(game, listOnly, platforms, skipped !== null);
}
