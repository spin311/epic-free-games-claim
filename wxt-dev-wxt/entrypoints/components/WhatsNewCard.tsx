import type {MouseEvent} from "react";
import {browser} from '#imports';
import {sponsorAndOpen, WHATS_NEW_DONATE_URL, whatsNewHasDonate} from "@/entrypoints/utils/sponsorPrompt.ts";
import {
    markWhatsNewSeen,
    WHATS_NEW_URL,
    whatsNewLines,
    whatsNewTitle,
} from "@/entrypoints/utils/whatsNew.ts";
import {t} from "@/entrypoints/utils/i18n.ts";
import {withSiteLanguage} from "@/entrypoints/utils/siteLanguage.ts";

interface Props {
    claimedCount: number;
    onAnswered: () => void;
}

// Shown once per release, only to users who updated: a fresh install starts with it seen.
function WhatsNewCard({claimedCount, onAnswered}: Props) {
    const dismiss = () => {
        onAnswered();
        markWhatsNewSeen().catch((error) => console.error("Could not store What's new as seen", error));
    };

    const donate = (event: MouseEvent) => {
        event.preventDefault();
        void sponsorAndOpen(claimedCount, (url) => browser.tabs.create({url}), WHATS_NEW_DONATE_URL);
    };

    return <section className="prompt-card whats-new-card" aria-labelledby="whats-new-title">
        <h2 id="whats-new-title">{whatsNewTitle()}</h2>
        <ul className="whats-new-list">
            {whatsNewLines().map((line) => <li key={line}>{line}</li>)}
        </ul>
        <div className="prompt-actions">
            <button type="button" className="btn btn-primary" onClick={dismiss}>{t("whatsNewGotIt")}</button>
            <a href={withSiteLanguage(WHATS_NEW_URL)} className="prompt-link" target="_blank" rel="noopener noreferrer">
                {t("whatsNewReadMore")}
            </a>
            {whatsNewHasDonate(claimedCount) && (
                <a href={withSiteLanguage(WHATS_NEW_DONATE_URL)} className="prompt-link" target="_blank" rel="noopener noreferrer" onClick={donate}>
                    {t("sponsorPill")}
                </a>
            )}
        </div>
    </section>;
}

export default WhatsNewCard;
