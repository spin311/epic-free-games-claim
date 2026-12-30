import { useStorage, useStorageValue } from "@/entrypoints/hooks/useStorage.ts";
import { useSignedOutStores } from "@/entrypoints/hooks/useSignedOutStores.ts";
import { PRIME_REGIONAL_HOST_KEY } from "@/entrypoints/utils/primeGamingApi.ts";
import { storeLoginUrl } from "@/entrypoints/utils/loginUrls.ts";
import { markLoginLinkOpened } from "@/entrypoints/utils/loginState.ts";
import Icon from "@/entrypoints/components/Icon.tsx";
import { t } from "@/entrypoints/utils/i18n.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { EPIC_ACCOUNT_SELECT_KEY } from "@/entrypoints/utils/epicAccountSelect.ts";
import { useOptionalAccess } from "@/entrypoints/hooks/useOptionalAccess.ts";
import { accessHosts } from "@/entrypoints/utils/optionalAccess.ts";
import { EPIC_SIGN_IN_FAQ_URL, EPIC_SIGN_OUTS_KEY, keepsSigningOut } from "@/entrypoints/utils/epicSignOuts.ts";
import { withSiteLanguage } from "@/entrypoints/utils/siteLanguage.ts";
import { CARD_CLAIM_AT_KEY, isListOnly, isSignOutShown, LIST_ONLY_KEY } from "@/entrypoints/utils/listOnly.ts";

function EpicSignOutHint() {
    const [accountSelect, setAccountSelect] = useStorage<boolean>(EPIC_ACCOUNT_SELECT_KEY, false);
    const access = useOptionalAccess();
    const isOn = access.isOn(EPIC_ACCOUNT_SELECT_KEY, accountSelect);
    return (
        <span className="sign-in-notice__hint" role="status">
            {isOn ? t("epicAccountSelectOn") : <>
                {t("epicSignOutHint")}{" "}
                <button type="button" className="link-button"
                        onClick={() => access.setWithAccess(EPIC_ACCOUNT_SELECT_KEY, true, setAccountSelect)}>
                    {t("epicAccountSelect")}
                </button>
            </>}{" "}
            <a href={withSiteLanguage(EPIC_SIGN_IN_FAQ_URL)} target="_blank" rel="noopener noreferrer">
                {t("epicSignOutHintLink")}
            </a>
            {access.failedToggle && <span role="alert"> {t("accessRequestFailed", accessHosts(access.failedToggle).join(", "))}</span>}
        </span>
    );
}

// Above the tabs, so it shows on whichever tab the popup opens: the toolbar's
// "!" after a run often means a store that's switched on is signed out. List-only
// mode lists without signing in: there it names only a store whose card was claimed lately.
function SignInNotice() {
    const listOnly = isListOnly(useStorageValue<boolean>(LIST_ONLY_KEY));
    const cardClaimAt = useStorageValue<unknown>(CARD_CLAIM_AT_KEY);
    const now = new Date();
    const stores = useSignedOutStores().filter((platform) => isSignOutShown(listOnly, cardClaimAt, platform, now));
    const primeRegionalHost = useStorageValue<string>(PRIME_REGIONAL_HOST_KEY);
    const epicSignOuts = useStorageValue<unknown>(EPIC_SIGN_OUTS_KEY);
    if (stores.length === 0) return null;
    const isEpicSessionShort = keepsSigningOut(epicSignOuts, new Date());

    return (
        <ul className="sign-in-notice">
            {stores.map((platform) => (
                <li key={platform}>
                    <Icon name="warning" className="sign-in-notice__icon"/>
                    <span>
                        {t("signedOutNotice", platform)}{" "}
                        <a href={storeLoginUrl(platform, primeRegionalHost)} target="_blank" rel="noopener noreferrer"
                           onClick={() => markLoginLinkOpened(platform)}>
                            {t("loginLogIn")}
                        </a>
                        {platform === Platforms.Epic && isEpicSessionShort && (
                            <EpicSignOutHint/>
                        )}
                    </span>
                </li>
            ))}
        </ul>
    );
}

export default SignInNotice;
