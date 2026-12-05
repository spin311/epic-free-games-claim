import {
    markWhatsNewSeen,
    WHATS_NEW_URL,
    whatsNewLines,
    whatsNewTitle,
} from "@/entrypoints/utils/whatsNew.ts";
import {t} from "@/entrypoints/utils/i18n.ts";
import {withSiteLanguage} from "@/entrypoints/utils/siteLanguage.ts";

interface Props {
    onAnswered: () => void;
}

// Rendered only when usePromptChoice picked 'whatsNew': once per release, for
// users who updated (a fresh install starts with it seen). Says what changed;
// it changes no setting itself.
function WhatsNewCard({onAnswered}: Props) {
    const dismiss = () => {
        onAnswered();
        markWhatsNewSeen().catch((error) => console.error("Could not store What's new as seen", error));
    };

    return <section className="prompt-card whats-new-card" aria-labelledby="whats-new-title">
        <h2 id="whats-new-title">{whatsNewTitle()}</h2>
        <ul className="whats-new-list">
            {whatsNewLines({isFirefox: import.meta.env.FIREFOX === true}).map((line) => <li key={line}>{line}</li>)}
        </ul>
        <div className="prompt-actions">
            <button type="button" className="btn btn-primary" onClick={dismiss}>{t("whatsNewGotIt")}</button>
            <a href={withSiteLanguage(WHATS_NEW_URL)} className="prompt-link" target="_blank" rel="noopener noreferrer">
                {t("whatsNewReadMore")}
            </a>
        </div>
    </section>;
}

export default WhatsNewCard;
