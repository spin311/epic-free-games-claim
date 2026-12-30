import Checkbox from "@/entrypoints/components/Checkbox.tsx";
import SkipRulesSettings from "@/entrypoints/components/settings/SkipRulesSettings.tsx";
import InfoTip from "@/entrypoints/components/InfoTip.tsx";
import LoginStatus from "@/entrypoints/components/LoginStatus.tsx";
import HealthStatus from "@/entrypoints/components/HealthStatus.tsx";
import { useStorage, useStorageValue } from "@/entrypoints/hooks/useStorage.ts";
import { LOGIN_STATE_KEYS, LoginState } from "@/entrypoints/utils/loginState.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { t } from "@/entrypoints/utils/i18n.ts";
import { STEAM_LOGIN_URL } from "@/entrypoints/utils/loginUrls.ts";

function SteamSettings() {
    const [steamCheck, setSteamCheck] = useStorage<boolean>("steamCheck", true);
    // Live and read-only: a store visit can record it while the popup is open.
    const steamLoggedIn = useStorageValue<LoginState>(LOGIN_STATE_KEYS[Platforms.Steam]);

    return (
        <div className="platform-group">
            <Checkbox isName name="Steam" checked={steamCheck} onChange={e => setSteamCheck(e.target.checked)}
                      trailing={steamCheck && <><InfoTip text={t("steamTip")}/><HealthStatus platform={Platforms.Steam}/><LoginStatus state={steamLoggedIn} loginUrl={STEAM_LOGIN_URL} platform={Platforms.Steam}/></>}/>
            {steamCheck && <div className="sub-options"><SkipRulesSettings/></div>}
        </div>
    );
}

export default SteamSettings;
