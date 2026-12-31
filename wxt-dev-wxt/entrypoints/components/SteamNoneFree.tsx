import InfoTip from "@/entrypoints/components/InfoTip.tsx";
import {useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {useEnabledStores} from "@/entrypoints/hooks/useEnabledStores.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {healthKey, PlatformHealth, unresolvedProblem} from "@/entrypoints/utils/health.ts";
import {t} from "@/entrypoints/utils/i18n.ts";

interface SteamNoneFreeProps {
    hasSteamGame: boolean;
    isSteamShown: boolean;
}

// Steam often has no giveaway for days, and users took its missing games for a broken extension (#456, #531).
// Only after a good check: a failed one says nothing about what is free.
function SteamNoneFree({hasSteamGame, isSteamShown}: SteamNoneFreeProps) {
    const isOn = useEnabledStores().includes(Platforms.Steam);
    const check = useStorageValue<PlatformHealth>(healthKey(Platforms.Steam));
    if (hasSteamGame || !isSteamShown || !isOn || !check?.lastOkAt || unresolvedProblem(check)) return null;

    return (
        <p className="steam-none">
            {t("steamNoneFree")}
            <InfoTip text={t("steamTip")}/>
        </p>
    );
}

export default SteamNoneFree;
