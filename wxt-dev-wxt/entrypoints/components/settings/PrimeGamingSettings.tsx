import Checkbox from "@/entrypoints/components/Checkbox.tsx";
import LoginStatus from "@/entrypoints/components/LoginStatus.tsx";
import HealthStatus from "@/entrypoints/components/HealthStatus.tsx";
import { useStorage, useStorageValue } from "@/entrypoints/hooks/useStorage.ts";
import { useOptionalAccess } from "@/entrypoints/hooks/useOptionalAccess.ts";
import { LOGIN_STATE_KEYS, LoginState, PRIME_MEMBERSHIP_KEY } from "@/entrypoints/utils/loginState.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { EXTERNAL_PLATFORM_DEFAULTS, EXTERNAL_PLATFORM_STORAGE_KEYS } from "@/entrypoints/utils/primeGamingGiveaway.ts";
import { PRIME_REGIONAL_HOST_KEY } from "@/entrypoints/utils/primeGamingApi.ts";
import { isLunaRegionalHost } from "@/entrypoints/utils/optionalAccess.ts";
import { LEGACY_EMAIL_STORAGE_KEY, normalizeEmail } from "@/entrypoints/utils/legacyGamesRedeem.ts";
import { SLOT, splitAtSlot, t } from "@/entrypoints/utils/i18n.ts";
import { primeGamingLoginUrl } from "@/entrypoints/utils/loginUrls.ts";
import InfoTip from "@/entrypoints/components/InfoTip.tsx";
import { togglesEnabledWith } from "@/entrypoints/utils/platformToggles.ts";
import { AccessToggle } from "@/entrypoints/utils/optionalAccess.ts";

function PrimeGamingSettings() {
    const [primeGamingCheck, setPrimeGamingCheck] = useStorage<boolean>("primeGamingCheck", false);
    const [claimEpic, setClaimEpic] = useStorage<boolean>(EXTERNAL_PLATFORM_STORAGE_KEYS.Epic, EXTERNAL_PLATFORM_DEFAULTS.Epic);
    const [claimGog, setClaimGog] = useStorage<boolean>(EXTERNAL_PLATFORM_STORAGE_KEYS.GOG, EXTERNAL_PLATFORM_DEFAULTS.GOG);
    const [claimWindows, setClaimWindows] = useStorage<boolean>(EXTERNAL_PLATFORM_STORAGE_KEYS.Windows, EXTERNAL_PLATFORM_DEFAULTS.Windows);
    const [claimAmazonGames, setClaimAmazonGames] = useStorage<boolean>(EXTERNAL_PLATFORM_STORAGE_KEYS.AmazonGames, EXTERNAL_PLATFORM_DEFAULTS.AmazonGames);
    const [claimLegacy, setClaimLegacy] = useStorage<boolean>(EXTERNAL_PLATFORM_STORAGE_KEYS.Legacy, EXTERNAL_PLATFORM_DEFAULTS.Legacy);
    // Each checkbox shows its flag and its hosts: a store-linked offer also needs
    // that store's hosts, where our script redeems its code.
    const access = useOptionalAccess();
    const isPrimeOn = access.isOn("primeGamingCheck", primeGamingCheck);
    const isEpicOn = access.isOn(EXTERNAL_PLATFORM_STORAGE_KEYS.Epic, claimEpic);
    const isGogOn = access.isOn(EXTERNAL_PLATFORM_STORAGE_KEYS.GOG, claimGog);
    const isWindowsOn = access.isOn(EXTERNAL_PLATFORM_STORAGE_KEYS.Windows, claimWindows);
    const isAmazonGamesOn = access.isOn(EXTERNAL_PLATFORM_STORAGE_KEYS.AmazonGames, claimAmazonGames);
    const isLegacyOn = access.isOn(EXTERNAL_PLATFORM_STORAGE_KEYS.Legacy, claimLegacy);
    const isNothingPicked = !(isEpicOn || isGogOn || isWindowsOn || isAmazonGamesOn || isLegacyOn);
    // Stored as typed; legacygames.content.ts only submits it once it parses
    // as an email, and otherwise fills in the code alone.
    const [legacyEmail, setLegacyEmail] = useStorage<string>(LEGACY_EMAIL_STORAGE_KEY, "");
    const isLegacyEmailInvalid = legacyEmail.trim() !== "" && normalizeEmail(legacyEmail) === null;
    // Live and read-only: a store visit can record it while the popup is open.
    const primeGamingLoggedIn = useStorageValue<LoginState>(LOGIN_STATE_KEYS[Platforms.PrimeGaming]);
    const [hasPrime] = useStorage<boolean | null>(PRIME_MEMBERSHIP_KEY, null);
    const epicCheck = useStorageValue<boolean>("epicCheck");
    const gogCheck = useStorageValue<boolean>("gogCheck");
    const offerSetters: Partial<Record<AccessToggle, (value: boolean) => void>> = {
        [EXTERNAL_PLATFORM_STORAGE_KEYS.Epic]: setClaimEpic,
        [EXTERNAL_PLATFORM_STORAGE_KEYS.GOG]: setClaimGog,
    };

    // Turning Prime Gaming on picks its Epic and GOG offers for those stores when they are on; the
    // background does the same when it finishes a request the popup closed on.
    function handlePrimeCheckChange(checked: boolean) {
        access.setWithAccess("primeGamingCheck", checked, (isOn) => {
            setPrimeGamingCheck(isOn);
            if (!isOn) return;
            for (const toggle of togglesEnabledWith("primeGamingCheck", {epicCheck, gogCheck}, access.granted)) {
                offerSetters[toggle]?.(true);
            }
        });
    }
    // The country's Luna site Amazon redirects this user to (e.g. luna.amazon.fr): asked for until granted.
    const storedRegionalHost = useStorageValue<string>(PRIME_REGIONAL_HOST_KEY);
    const regionalHost = isLunaRegionalHost(storedRegionalHost) && !access.hasGroup(storedRegionalHost)
        ? storedRegionalHost
        : null;
    const primeLoginUrl = primeGamingLoginUrl(storedRegionalHost);
    const primeWarning = hasPrime === false
        ? { label: t("primeNoMembership"), title: t("primeNoMembershipTooltip") }
        : null;
    // The button sits wherever the translation puts it.
    const [regionalBefore, regionalAfter] = regionalHost
        ? splitAtSlot(t("primeRegionalAccess", [regionalHost, SLOT]))
        : ["", ""];

    return (
        <div className="platform-group">
            <Checkbox isName name="Prime Gaming" checked={isPrimeOn} onChange={e => handlePrimeCheckChange(e.target.checked)}
                      trailing={isPrimeOn && <><HealthStatus platform={Platforms.PrimeGaming}/><LoginStatus state={primeGamingLoggedIn} loginUrl={primeLoginUrl} platform={Platforms.PrimeGaming}
                                                   accountWarning={primeWarning}/></>}/>
            {isPrimeOn && regionalHost && (
                <p className="hint regional-access">
                    {regionalBefore}
                    <button type="button" className="link-button" onClick={() => access.requestGroup(regionalHost)}>
                        {t("primeRegionalAccessButton")}
                    </button>
                    {regionalAfter}
                </p>
            )}
            {isPrimeOn && (
                <div className="sub-options">
                    <p className="hint">{t("primeClaimOffersFor")}</p>
                    <div className="option-grid">
                        <Checkbox isName name="Amazon Games" id="prime-amazon-games" checked={isAmazonGamesOn}
                                  onChange={e => access.setWithAccess(EXTERNAL_PLATFORM_STORAGE_KEYS.AmazonGames, e.target.checked, setClaimAmazonGames)}/>
                        <Checkbox isName name="Epic" id="prime-epic" checked={isEpicOn}
                                  onChange={e => access.setWithAccess(EXTERNAL_PLATFORM_STORAGE_KEYS.Epic, e.target.checked, setClaimEpic)}/>
                        <Checkbox isName name="GOG" id="prime-gog" checked={isGogOn}
                                  onChange={e => access.setWithAccess(EXTERNAL_PLATFORM_STORAGE_KEYS.GOG, e.target.checked, setClaimGog)}/>
                        <Checkbox isName name="Microsoft Store" id="prime-microsoft" checked={isWindowsOn}
                                  onChange={e => access.setWithAccess(EXTERNAL_PLATFORM_STORAGE_KEYS.Windows, e.target.checked, setClaimWindows)}/>
                        <Checkbox isName name="Legacy Games" id="prime-legacy" checked={isLegacyOn}
                                  onChange={e => access.setWithAccess(EXTERNAL_PLATFORM_STORAGE_KEYS.Legacy, e.target.checked, setClaimLegacy)}/>
                    </div>
                    {isNothingPicked && (
                        <p className="hint hint-warn">{t("primePickAtLeastOne")}</p>
                    )}
                    {isLegacyOn && (
                        <div className="legacy-email">
                            <span className="legacy-email-label">
                                <label htmlFor="legacy-games-email">{t("legacyEmailLabel")}</label>
                                <InfoTip text={t("legacyEmailHint")}/>
                            </span>
                            <input
                                id="legacy-games-email"
                                type="email"
                                autoComplete="email"
                                placeholder={t("legacyEmailPlaceholder")}
                                value={legacyEmail}
                                aria-invalid={isLegacyEmailInvalid}
                                onChange={e => setLegacyEmail(e.target.value)}
                            />
                            {isLegacyEmailInvalid && <p className="hint">{t("legacyEmailInvalid")}</p>}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

export default PrimeGamingSettings;
