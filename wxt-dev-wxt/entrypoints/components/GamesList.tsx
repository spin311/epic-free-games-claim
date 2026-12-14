import {ReactNode, useState} from "react";
import GameCard from "@/entrypoints/components/GameCard.tsx";
import {ManualClaimBtn} from "@/entrypoints/components/ManualClaimBtn.tsx";
import PendingRedemptions from "@/entrypoints/components/PendingRedemptions.tsx";
import InfoTip from "@/entrypoints/components/InfoTip.tsx";
import {useStorage, useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import PlatformFilter from "@/entrypoints/components/PlatformFilter.tsx";
import {ALL_PLATFORMS, isShownByFilter, platformsWithGames, withClaimedLast} from "@/entrypoints/utils/platformFilter.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {useCardClaims} from "@/entrypoints/hooks/useCardClaims.ts";
import {NewGames} from "@/entrypoints/hooks/useNewGames.ts";
import LastCheckLine from "@/entrypoints/components/LastCheckLine.tsx";
import {withoutEnded} from "@/entrypoints/utils/gameDates.ts";
import {t} from "@/entrypoints/utils/i18n.ts";
import {canOpenFromCard, isListOnly, LIST_ONLY_KEY} from "@/entrypoints/utils/listOnly.ts";
import {useSkipRules} from "@/entrypoints/hooks/useSkipRules.ts";
import {skipReason} from "@/entrypoints/utils/skipRules.ts";
import {shownSkipReason} from "@/entrypoints/utils/popupText.ts";
import {isHiddenGame} from "@/entrypoints/utils/hiddenGames.ts";
import {useHiddenGames} from "@/entrypoints/hooks/useHiddenGames.ts";

interface GamesListProps {
    // From useCurrentGames, which the popup reads once for both tabs.
    freeGames: FreeGame[];
    newGames: NewGames;
}

const cardKey = (game: FreeGame) => `${game.platform}|${game.store ?? ''}|${game.link}|${game.title}`;

function GamesList({freeGames, newGames}: GamesListProps) {
    const futureGames = withoutEnded(useStorageValue<FreeGame[]>("futureGames") ?? []);
    const [showFutureGames, setShowFutureGames] = useStorage<boolean>("showFutureGames", true);
    const [visiblePlatforms, setVisiblePlatforms] = useStorage<Platforms[]>("visiblePlatforms", ALL_PLATFORMS);
    // The background reads the same list: a hidden game is never claimed.
    const {hidden, hide, unhide} = useHiddenGames();
    const [showHidden, setShowHidden] = useState(false);
    const chipPlatforms = platformsWithGames([...freeGames, ...futureGames]);
    const isVisible = (game: FreeGame) => isShownByFilter(game, chipPlatforms, visiblePlatforms);
    const isHidden = (game: FreeGame) => isHiddenGame(game, hidden);
    const shownGames = withClaimedLast(freeGames.filter((game) => isVisible(game) && !isHidden(game)));
    const shownFutureGames = futureGames.filter((game) => isVisible(game) && !isHidden(game));
    const hiddenGames = [...freeGames, ...futureGames].filter((game) => isVisible(game) && isHidden(game));
    const skipRules = useSkipRules();
    const canClaim = useCardClaims();
    const listOnly = isListOnly(useStorageValue<boolean>(LIST_ONLY_KEY));
    // A card's Claim waits while a run is going: the background ignores it then.
    const isClaiming = useStorageValue<boolean>("isClaiming") === true;

    const renderCard = (game: FreeGame) => (
        <GameCard key={cardKey(game)} game={game} isNew={newGames.isNew(game)} canOpen={canOpenFromCard(game, listOnly)}
                  canClaim={canClaim(game)} skipped={shownSkipReason(skipReason(game, skipRules))} isRunning={isClaiming}
                  onHide={game.claimed === true ? undefined : () => hide(game)}/>
    );
    const renderHiddenCard = (game: FreeGame) => (
        <GameCard key={cardKey(game)} game={game} onUnhide={() => unhide(game)}/>
    );

    return (
        <div className="tab-content">
            <LastCheckLine newCount={newGames.count}/>
            <PendingRedemptions/>

            {freeGames.length === 0 && futureGames.length === 0 ? (
                <div className="empty-state">
                    <p>{t("gamesEmpty")}</p>
                    <ManualClaimBtn/>
                </div>
            ) : (
                <>
                    {chipPlatforms.length > 1 && (
                        <div className="filter-bar">
                            <PlatformFilter platforms={chipPlatforms} visiblePlatforms={visiblePlatforms} onChange={setVisiblePlatforms}/>
                        </div>
                    )}
                    {shownGames.length === 0 && shownFutureGames.length === 0 && hiddenGames.length === 0 && (
                        <p className="empty-state">{t("gamesFilterEmpty")}</p>
                    )}
                    {shownGames.length > 0 && <div className="game-list">{shownGames.map(renderCard)}</div>}
                    {shownFutureGames.length > 0 && (
                        <FoldedSection title={t("comingNextTitle", String(shownFutureGames.length))}
                                       isOpen={showFutureGames} onToggle={() => setShowFutureGames(!showFutureGames)}>
                            {shownFutureGames.map(renderCard)}
                        </FoldedSection>
                    )}
                    {hiddenGames.length > 0 && (
                        <FoldedSection title={t("hiddenTitle", String(hiddenGames.length))} tip={t("hiddenTip")}
                                       isOpen={showHidden} onToggle={() => setShowHidden(!showHidden)}>
                            {hiddenGames.map(renderHiddenCard)}
                        </FoldedSection>
                    )}
                </>
            )}
        </div>
    );
}

interface FoldedSectionProps {
    title: string;
    tip?: string;
    isOpen: boolean;
    onToggle: () => void;
    children: ReactNode;
}

// A heading with its show/hide toggle on one row, the cards below at full width.
function FoldedSection({title, tip, isOpen, onToggle, children}: FoldedSectionProps) {
    return (
        <section className="folded-section">
            <span className="section-title">
                <h2 className="section-heading">{title}</h2>
                {tip && <InfoTip text={tip}/>}
            </span>
            <button type="button" className="link-button" aria-expanded={isOpen} onClick={onToggle}>
                {t(isOpen ? "comingNextHide" : "comingNextShow")}
            </button>
            {isOpen && <div className="game-list">{children}</div>}
        </section>
    );
}

export default GamesList;
