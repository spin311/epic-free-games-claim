import {ReactNode} from "react";
import GameCard from "@/entrypoints/components/GameCard.tsx";
import {ManualClaimBtn} from "@/entrypoints/components/ManualClaimBtn.tsx";
import PendingRedemptions from "@/entrypoints/components/PendingRedemptions.tsx";
import {useEnabledStores} from "@/entrypoints/hooks/useEnabledStores.ts";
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

interface GamesListProps {
    // From useCurrentGames, which the popup reads once for both tabs.
    freeGames: FreeGame[];
    newGames: NewGames;
}

const cardKey = (game: FreeGame) => `${game.platform}|${game.store ?? ''}|${game.link}|${game.title}`;

function GamesList({freeGames, newGames}: GamesListProps) {
    const enabledStores = useEnabledStores();
    const futureGames = withoutEnded(useStorageValue<FreeGame[]>("futureGames") ?? [])
        .filter((game) => enabledStores.includes(game.platform));
    const [showFutureGames, setShowFutureGames] = useStorage<boolean>("showFutureGames", true);
    const [visiblePlatforms, setVisiblePlatforms] = useStorage<Platforms[]>("visiblePlatforms", ALL_PLATFORMS);
    const chipPlatforms = platformsWithGames([...freeGames, ...futureGames]);
    const isVisible = (game: FreeGame) => isShownByFilter(game, chipPlatforms, visiblePlatforms);
    const shownGames = withClaimedLast(freeGames.filter(isVisible));
    const shownFutureGames = futureGames.filter(isVisible);
    const skipRules = useSkipRules();
    const canClaim = useCardClaims();
    const listOnly = isListOnly(useStorageValue<boolean>(LIST_ONLY_KEY));
    // A card's Claim waits while a run is going: the background ignores it then.
    const isClaiming = useStorageValue<boolean>("isClaiming") === true;

    const renderCard = (game: FreeGame) => (
        <GameCard key={cardKey(game)} game={game} isNew={newGames.isNew(game)} canOpen={canOpenFromCard(game, listOnly)}
                  canClaim={canClaim(game)} skipped={skipReason(game, skipRules)} isRunning={isClaiming}/>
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
                    {shownGames.length === 0 && shownFutureGames.length === 0 && (
                        <p className="empty-state">{t("gamesFilterEmpty")}</p>
                    )}
                    {shownGames.length > 0 && <div className="game-list">{shownGames.map(renderCard)}</div>}
                    {shownFutureGames.length > 0 && (
                        <FoldedSection title={t("comingNextTitle", String(shownFutureGames.length))}
                                       isOpen={showFutureGames} onToggle={() => setShowFutureGames(!showFutureGames)}>
                            {shownFutureGames.map(renderCard)}
                        </FoldedSection>
                    )}
                </>
            )}
        </div>
    );
}

interface FoldedSectionProps {
    title: string;
    isOpen: boolean;
    onToggle: () => void;
    children: ReactNode;
}

function FoldedSection({title, isOpen, onToggle, children}: FoldedSectionProps) {
    return (
        <section className="folded-section">
            <h2 className="section-heading">{title}</h2>
            <button type="button" className="link-button" aria-expanded={isOpen} onClick={onToggle}>
                {t(isOpen ? "comingNextHide" : "comingNextShow")}
            </button>
            {isOpen && <div className="game-list">{children}</div>}
        </section>
    );
}

export default GamesList;
