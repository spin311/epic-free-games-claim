import {browser} from '#imports';
import {saveSponsorAnswer, sponsorAndOpen} from "@/entrypoints/utils/sponsorPrompt.ts";
import Icon from "@/entrypoints/components/Icon.tsx";
import {SLOT, splitAtSlot, t, tPlural} from "@/entrypoints/utils/i18n.ts";

interface Props {
    claimedCount: number;
    onAnswered: () => void;
}

// Rendered only when usePromptChoice picked 'sponsor'. A plain card with
// the Sponsor pink on its count and button, so the milestone reads as a
// thank-you rather than another settings box.
function SponsorMilestonePrompt({claimedCount, onAnswered}: Props) {
    const sponsor = () => {
        onAnswered();
        void sponsorAndOpen((url) => browser.tabs.create({url}));
    };

    const dismiss = () => {
        onAnswered();
        void saveSponsorAnswer('dismissed');
    };

    // The count is bold wherever the translation puts it.
    const [titleBefore, titleAfter] = splitAtSlot(tPlural("sponsorCardTitle", claimedCount, [SLOT]));

    return <section className="prompt-card sponsor-card" aria-labelledby="sponsor-prompt-title">
        <h2 id="sponsor-prompt-title">
            {titleBefore}<strong className="prompt-count">{claimedCount}</strong>{titleAfter}
        </h2>
        <p>{t("sponsorCardBody")}</p>
        <div className="prompt-actions">
            <button type="button" className="btn btn-sponsor" onClick={sponsor} title={t("sponsorCardButtonTooltip")}>
                <Icon name="heart"/> {t("sponsorCardButton")}
            </button>
            <button type="button" className="btn btn-quiet" onClick={dismiss}>{t("promptNotNow")}</button>
        </div>
    </section>;
}

export default SponsorMilestonePrompt;
