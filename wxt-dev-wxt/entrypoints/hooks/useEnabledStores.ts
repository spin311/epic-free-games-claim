import { useStorageValue } from "@/entrypoints/hooks/useStorage.ts";
import { useOptionalAccess } from "@/entrypoints/hooks/useOptionalAccess.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { enabledStores } from "@/entrypoints/utils/platformToggles.ts";

// Live: the switches and site access can change while the popup is open.
export function useEnabledStores(): Platforms[] {
    const steamCheck = useStorageValue<boolean>("steamCheck");
    const epicCheck = useStorageValue<boolean>("epicCheck");
    const gogCheck = useStorageValue<boolean>("gogCheck");
    const indieGalaCheck = useStorageValue<boolean>("indieGalaCheck");
    const primeGamingCheck = useStorageValue<boolean>("primeGamingCheck");
    const {granted} = useOptionalAccess();
    return enabledStores({steamCheck, epicCheck, gogCheck, indieGalaCheck, primeGamingCheck}, granted);
}
