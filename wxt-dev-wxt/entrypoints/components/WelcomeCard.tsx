import {useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {MessageRequest} from "@/entrypoints/types/messageRequest.ts";
import {t} from "@/entrypoints/utils/i18n.ts";
import {firstClaimLabel} from "@/entrypoints/utils/popupText.ts";
import {FIRST_CLAIM_AT_KEY, isActive} from "@/entrypoints/utils/scheduling.ts";
import {markWelcomeDone, SETUP_URL} from "@/entrypoints/utils/welcome.ts";
import {withSiteLanguage} from "@/entrypoints/utils/siteLanguage.ts";

interface Props {
    onAnswered: () => void;
}

// Rendered only when usePromptChoice picked 'welcome': a fresh install, until
// the user answers or the first claiming run has been. Explains that claiming
// uses the stores' sessions already signed in here, and when the first claim runs.
function WelcomeCard({onAnswered}: Props) {
    // Live: the run can start, or auto-claim be switched, while the popup is open.
    const isClaiming = useStorageValue<boolean>("isClaiming") === true;
    const active = isActive(useStorageValue<boolean>("active"));
    const firstClaimAt = useStorageValue<string>(FIRST_CLAIM_AT_KEY);

    const status = isClaiming
        ? t("welcomeFirstClaimRunning")
        : !active
            ? t("welcomeAutoClaimOff")
            : firstClaimLabel(firstClaimAt, new Date());

    const finish = () => {
        onAnswered();
        markWelcomeDone().catch((error) => console.error("Could not store the welcome card as answered", error));
    };

    const claimNow = () => {
        const request: MessageRequest = {action: "claim", target: "background"};
        browser.runtime.sendMessage(request);
        finish();
    };

    return <section className="prompt-card welcome-card" aria-labelledby="welcome-title">
        <h2 id="welcome-title">{t("welcomeTitle")}</h2>
        <p>{t("welcomeText")}</p>
        {status && <p className="welcome-status">{status}</p>}
        <div className="prompt-actions">
            <button type="button" className="btn btn-primary" onClick={claimNow} disabled={isClaiming}>
                {t("claimNowButton")}
            </button>
            <button type="button" className="btn btn-secondary" onClick={finish}>{t("welcomeGotIt")}</button>
            <a href={withSiteLanguage(SETUP_URL)} className="prompt-link" target="_blank" rel="noopener noreferrer">
                {t("welcomeHowItWorks")}
            </a>
        </div>
    </section>;
}

export default WelcomeCard;
