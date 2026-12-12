import { useStorageValue } from "@/entrypoints/hooks/useStorage.ts";
import { useSignedOutStores } from "@/entrypoints/hooks/useSignedOutStores.ts";
import { PRIME_REGIONAL_HOST_KEY } from "@/entrypoints/utils/primeGamingApi.ts";
import { storeLoginUrl } from "@/entrypoints/utils/loginUrls.ts";
import Icon from "@/entrypoints/components/Icon.tsx";
import { t } from "@/entrypoints/utils/i18n.ts";

// Above the tabs, so it shows on whichever tab the popup opens: the toolbar's
// "!" after a run often means a store that's switched on is signed out.
function SignInNotice() {
    const stores = useSignedOutStores();
    const primeRegionalHost = useStorageValue<string>(PRIME_REGIONAL_HOST_KEY);
    if (stores.length === 0) return null;

    return (
        <ul className="sign-in-notice">
            {stores.map((platform) => (
                <li key={platform}>
                    <Icon name="warning" className="sign-in-notice__icon"/>
                    <span>
                        {t("signedOutNotice", platform)}{" "}
                        <a href={storeLoginUrl(platform, primeRegionalHost)} target="_blank" rel="noopener noreferrer">
                            {t("loginLogIn")}
                        </a>
                    </span>
                </li>
            ))}
        </ul>
    );
}

export default SignInNotice;
