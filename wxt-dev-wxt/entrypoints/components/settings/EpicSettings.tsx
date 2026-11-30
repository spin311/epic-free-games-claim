import Checkbox from "@/entrypoints/components/Checkbox.tsx";
import LoginStatus from "@/entrypoints/components/LoginStatus.tsx";
import HealthStatus from "@/entrypoints/components/HealthStatus.tsx";
import { useStorage, useStorageValue } from "@/entrypoints/hooks/useStorage.ts";
import { useOptionalAccess } from "@/entrypoints/hooks/useOptionalAccess.ts";
import { LOGIN_STATE_KEYS, LoginState } from "@/entrypoints/utils/loginState.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { accessHosts } from "@/entrypoints/utils/optionalAccess.ts";
import { t } from "@/entrypoints/utils/i18n.ts";

// Confirmed live: the plain login page sends an already signed-in user to
// their account page, where no content script runs. Redirected to the store,
// epic.content.ts sees the session and records it (which also lifts the
// background's "signed out" pause on claiming).
const EPIC_LOGIN_URL = "https://www.epicgames.com/id/login?redirectUrl=https%3A%2F%2Fstore.epicgames.com%2Fen-US%2F";

function EpicSettings() {
    const [epicCheck, setEpicCheck] = useStorage<boolean>("epicCheck", true);
    // Defaults as in resolveEpicExtras. Chrome grants the sales search's host
    // through epic.content.ts, so there it shows on from the start; Firefox
    // shows it off until a click on it grants store.epicgames.com. Chrome
    // can't be asked for that host (it isn't declared optional there), so a
    // user who withheld the extension's site access gets the message below.
    const [epicSalesCheck, setEpicSalesCheck] = useStorage<boolean>("epicSalesCheck", true);
    // One switch per platform: most people own only one kind of phone.
    const [epicAndroidCheck, setEpicAndroidCheck] = useStorage<boolean>("epicAndroidCheck", false);
    const [epicIosCheck, setEpicIosCheck] = useStorage<boolean>("epicIosCheck", false);
    // Live and read-only: a store visit can record it while the popup is open.
    const epicLoggedIn = useStorageValue<LoginState>(LOGIN_STATE_KEYS[Platforms.Epic]);
    // Each checkbox shows its flag AND its host access.
    const access = useOptionalAccess();
    const isSalesOn = access.isOn("epicSalesCheck", epicSalesCheck);
    const isAndroidOn = access.isOn("epicAndroidCheck", epicAndroidCheck);
    const isIosOn = access.isOn("epicIosCheck", epicIosCheck);

    return (
        <div className="platform-group">
            <Checkbox name="Epic Games" checked={epicCheck} onChange={e => setEpicCheck(e.target.checked)}
                      trailing={epicCheck && <><HealthStatus platform={Platforms.Epic}/><LoginStatus state={epicLoggedIn} loginUrl={EPIC_LOGIN_URL} platform={Platforms.Epic}/></>}/>
            {epicCheck && (
                <div className="sub-options">
                    <Checkbox name={t("epicSales")} id="epic-sales" checked={isSalesOn}
                              onChange={e => access.setWithAccess("epicSalesCheck", e.target.checked, setEpicSalesCheck)}/>
                    <Checkbox name={t("epicAndroid")} id="epic-android" checked={isAndroidOn}
                              onChange={e => access.setWithAccess("epicAndroidCheck", e.target.checked, setEpicAndroidCheck)}/>
                    <Checkbox name={t("epicIos")} id="epic-ios" checked={isIosOn}
                              onChange={e => access.setWithAccess("epicIosCheck", e.target.checked, setEpicIosCheck)}/>
                    {access.failedToggle && (
                        <p className="hint hint-warn" role="alert">
                            {t("accessRequestFailed", accessHosts(access.failedToggle).join(", "))}
                        </p>
                    )}
                </div>
            )}
        </div>
    );
}

export default EpicSettings;
