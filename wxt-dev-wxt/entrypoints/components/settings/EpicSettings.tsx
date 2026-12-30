import Checkbox from "@/entrypoints/components/Checkbox.tsx";
import LoginStatus from "@/entrypoints/components/LoginStatus.tsx";
import HealthStatus from "@/entrypoints/components/HealthStatus.tsx";
import { useStorage, useStorageValue } from "@/entrypoints/hooks/useStorage.ts";
import { useOptionalAccess } from "@/entrypoints/hooks/useOptionalAccess.ts";
import { LOGIN_STATE_KEYS, LoginState } from "@/entrypoints/utils/loginState.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { accessHosts } from "@/entrypoints/utils/optionalAccess.ts";
import { t } from "@/entrypoints/utils/i18n.ts";
import { EPIC_LOGIN_URL } from "@/entrypoints/utils/loginUrls.ts";
import InfoTip from "@/entrypoints/components/InfoTip.tsx";
import { EPIC_ACCOUNT_SELECT_KEY } from "@/entrypoints/utils/epicAccountSelect.ts";
import { FAB_LOGIN_URL } from "@/entrypoints/utils/fabGiveaway.ts";
import { FAB_LICENSE_KEY, FabLicenseSlug, readFabLicense } from "@/entrypoints/utils/fabLicense.ts";

function EpicSettings() {
    const [epicCheck, setEpicCheck] = useStorage<boolean>("epicCheck", true);
    // Defaults match resolveEpicExtras. Chrome grants this host through epic.content.ts
    // and can't be asked for it; Firefox shows it off until a click grants it.
    const [epicSalesCheck, setEpicSalesCheck] = useStorage<boolean>("epicSalesCheck", true);
    // One switch per platform: most people own only one kind of phone.
    const [epicAndroidCheck, setEpicAndroidCheck] = useStorage<boolean>("epicAndroidCheck", false);
    const [epicIosCheck, setEpicIosCheck] = useStorage<boolean>("epicIosCheck", false);
    const [accountSelect, setAccountSelect] = useStorage<boolean>(EPIC_ACCOUNT_SELECT_KEY, false);
    const [fabCheck, setFabCheck] = useStorage<boolean>("fabCheck", false);
    const [fabLicense, setFabLicense] = useStorage<FabLicenseSlug>(FAB_LICENSE_KEY, "professional");
    const fabLoggedIn = useStorageValue<LoginState>(LOGIN_STATE_KEYS[Platforms.Fab]);
    // Live and read-only: a store visit can record it while the popup is open.
    const epicLoggedIn = useStorageValue<LoginState>(LOGIN_STATE_KEYS[Platforms.Epic]);
    // Each checkbox shows its flag AND its host access.
    const access = useOptionalAccess();
    const isSalesOn = access.isOn("epicSalesCheck", epicSalesCheck);
    const isAndroidOn = access.isOn("epicAndroidCheck", epicAndroidCheck);
    const isIosOn = access.isOn("epicIosCheck", epicIosCheck);
    const isFabOn = access.isOn("fabCheck", fabCheck);

    return (
        <div className="platform-group">
            <Checkbox isName name="Epic Games" checked={epicCheck} onChange={e => setEpicCheck(e.target.checked)}
                      trailing={epicCheck && <><HealthStatus platform={Platforms.Epic}/><LoginStatus state={epicLoggedIn} loginUrl={EPIC_LOGIN_URL} platform={Platforms.Epic}/></>}/>
            {epicCheck && (
                <div className="sub-options">
                    <Checkbox name={t("epicAccountSelect")} id="epic-account-select" checked={access.isOn(EPIC_ACCOUNT_SELECT_KEY, accountSelect)}
                              onChange={e => access.setWithAccess(EPIC_ACCOUNT_SELECT_KEY, e.target.checked, setAccountSelect)}
                              trailing={<InfoTip text={t("epicAccountSelectTip")}/>}/>
                    <Checkbox name={t("epicSales")} id="epic-sales" checked={isSalesOn}
                              onChange={e => access.setWithAccess("epicSalesCheck", e.target.checked, setEpicSalesCheck)}
                              trailing={<InfoTip text={t("epicSalesTip")}/>}/>
                    <Checkbox name={t("epicAndroid")} id="epic-android" checked={isAndroidOn}
                              onChange={e => access.setWithAccess("epicAndroidCheck", e.target.checked, setEpicAndroidCheck)}/>
                    <Checkbox name={t("epicIos")} id="epic-ios" checked={isIosOn}
                              onChange={e => access.setWithAccess("epicIosCheck", e.target.checked, setEpicIosCheck)}/>
                    <Checkbox name={t("fabAssets")} id="fab-assets" checked={isFabOn}
                              onChange={e => access.setWithAccess("fabCheck", e.target.checked, setFabCheck)}
                              trailing={isFabOn && <><HealthStatus platform={Platforms.Fab}/><LoginStatus state={fabLoggedIn} loginUrl={FAB_LOGIN_URL} platform={Platforms.Fab}/></>}/>
                    {isFabOn && (
                        <div className="sub-row">
                            <label htmlFor="fab-license">{t("fabLicense")}</label>
                            <select id="fab-license" value={readFabLicense(fabLicense)}
                                    onChange={e => setFabLicense(readFabLicense(e.target.value))}>
                                <option value="professional">{t("fabLicenseProfessional")}</option>
                                <option value="personal">{t("fabLicensePersonal")}</option>
                            </select>
                        </div>
                    )}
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
