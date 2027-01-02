import { useStorageValue } from "@/entrypoints/hooks/useStorage.ts";
import { useOptionalAccess } from "@/entrypoints/hooks/useOptionalAccess.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { enabledStores } from "@/entrypoints/utils/platformToggles.ts";

// Live, and the background's own rule: switched on, with its site access granted.
export function useEnabledStores(): Platforms[] {
    const steamCheck = useStorageValue<boolean>("steamCheck");
    const epicCheck = useStorageValue<boolean>("epicCheck");
    const fabCheck = useStorageValue<boolean>("fabCheck");
    const gogCheck = useStorageValue<boolean>("gogCheck");
    const metaCheck = useStorageValue<boolean>("metaCheck");
    const indieGalaCheck = useStorageValue<boolean>("indieGalaCheck");
    const primeGamingCheck = useStorageValue<boolean>("primeGamingCheck");
    const {granted} = useOptionalAccess();
    return enabledStores({steamCheck, epicCheck, fabCheck, gogCheck, indieGalaCheck, primeGamingCheck, metaCheck}, granted);
}
