import {useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {useOptionalAccess} from "@/entrypoints/hooks/useOptionalAccess.ts";
import {hasAccessFor} from "@/entrypoints/utils/optionalAccess.ts";
import {MIN_RATING_KEY, readSkipRules, SKIP_AI_KEY, SKIP_MATURE_KEY, SKIP_TAGS_KEY, SkipRules} from "@/entrypoints/utils/skipRules.ts";
import {HIDDEN_GAMES_KEY} from "@/entrypoints/utils/hiddenGames.ts";

// Live, read as the background reads them, so a card's tag matches what runs claim.
export function useSkipRules(): SkipRules {
    const aiDisclosed = useStorageValue<boolean>(SKIP_AI_KEY);
    const mature = useStorageValue<boolean>(SKIP_MATURE_KEY);
    const tags = useStorageValue<unknown>(SKIP_TAGS_KEY);
    const minRating = useStorageValue<number>(MIN_RATING_KEY);
    const hidden = useStorageValue<unknown>(HIDDEN_GAMES_KEY);
    const {granted} = useOptionalAccess();
    return readSkipRules(
        {[SKIP_AI_KEY]: aiDisclosed, [SKIP_MATURE_KEY]: mature, [SKIP_TAGS_KEY]: tags, [MIN_RATING_KEY]: minRating, [HIDDEN_GAMES_KEY]: hidden},
        hasAccessFor(SKIP_AI_KEY, granted),
    );
}
