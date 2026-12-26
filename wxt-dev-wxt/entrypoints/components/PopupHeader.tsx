import {useEffect, useState} from "react";
import {useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {claimedCountLabel, epicWaitLabel, runStatusLabel} from "@/entrypoints/utils/popupText.ts";
import Icon from "@/entrypoints/components/Icon.tsx";
import InfoTip from "@/entrypoints/components/InfoTip.tsx";
import {t} from "@/entrypoints/utils/i18n.ts";
import {withSiteLanguage} from "@/entrypoints/utils/siteLanguage.ts";
import {isListOnly, LIST_ONLY_KEY} from "@/entrypoints/utils/listOnly.ts";
import {CLAIM_PROGRESS_KEY, EPIC_NEXT_CLAIM_AT_KEY, readClaimProgress} from "@/entrypoints/utils/claimProgress.ts";

// ?src tells the donate page which place the visitor came from.
const DONATE_URL = "https://svitspindler.com/donate?src=epic-free-games-claim-popup#how-to-donate";

const WAIT_TICK_MS = 1000;

// Re-renders every second, and only while a wait shows, so an idle popup sets no timer.
function useSecondTick(isRunning: boolean): void {
    const [, setTick] = useState(0);
    useEffect(() => {
        if (!isRunning) return;
        const timer = setInterval(() => setTick((tick) => tick + 1), WAIT_TICK_MS);
        return () => clearInterval(timer);
    }, [isRunning]);
}

interface PopupHeaderProps {
    // False until the first storage read is back, so the popup doesn't open on "0 games claimed".
    isReady: boolean;
    // Off while a review or donation card shows: one ask at a time.
    showSponsor: boolean;
    onOpenClaimed: () => void;
}

function PopupHeader({isReady, showSponsor, onOpenClaimed}: PopupHeaderProps) {
    // Live: claim tabs count up while the popup is open.
    const counter = useStorageValue<number>("counter") ?? 0;
    // Shared with background.ts: also true during an alarm-triggered run.
    const isClaiming = useStorageValue<boolean>("isClaiming") === true;
    // A list-only run claims nothing: "Checking…", as its button says.
    const listOnly = isListOnly(useStorageValue<boolean>(LIST_ONLY_KEY));
    const progress = readClaimProgress(useStorageValue<unknown>(CLAIM_PROGRESS_KEY));
    const epicNextClaimAt = useStorageValue<unknown>(EPIC_NEXT_CLAIM_AT_KEY);
    // A card's pick waits outside a run too, so this does not depend on isClaiming.
    const epicWait = epicWaitLabel(epicNextClaimAt, new Date());
    useSecondTick(epicWait !== null);

    return (
        <header className="app-header">
            <img className="app-logo" src="/icon/48.png" alt=""/>
            <div className="app-title">
                <h1>Free Game Claimer</h1>
                <p>
                    {isReady && (
                        <button type="button" className="header-claimed" onClick={onOpenClaimed}>{claimedCountLabel(counter)}</button>
                    )}
                    {epicWait ? (
                        <span className="app-claiming">{epicWait} <InfoTip text={t("headerNextEpicGameTip")}/></span>
                    ) : isClaiming && <span className="app-claiming">{runStatusLabel(listOnly, progress)}</span>}
                </p>
            </div>
            {showSponsor && (
                <a href={withSiteLanguage(DONATE_URL)} className="sponsor-button" target="_blank" rel="noopener noreferrer"
                   title={t("sponsorPillTooltip")}>
                    <Icon name="heart"/> {t("sponsorPill")}
                </a>
            )}
        </header>
    );
}

export default PopupHeader;
