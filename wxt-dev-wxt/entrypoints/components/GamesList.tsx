import GameCard from "@/entrypoints/components/GameCard.tsx";
import {ManualClaimBtn} from "@/entrypoints/components/ManualClaimBtn.tsx";
import PendingRedemptions from "@/entrypoints/components/PendingRedemptions.tsx";
import {useStorage, useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import PlatformFilter from "@/entrypoints/components/PlatformFilter.tsx";
import {ALL_PLATFORMS, isShownByFilter, platformsWithGames} from "@/entrypoints/utils/platformFilter.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {useCardClaims} from "@/entrypoints/hooks/useCardClaims.ts";
import {NewGames} from "@/entrypoints/hooks/useNewGames.ts";
import LastCheckLine from "@/entrypoints/components/LastCheckLine.tsx";
import {withoutEnded} from "@/entrypoints/utils/gameDates.ts";
import {t} from "@/entrypoints/utils/i18n.ts";
import {canOpenFromCard, isListOnly, LIST_ONLY_KEY} from "@/entrypoints/utils/listOnly.ts";
import {useSkipRules} from "@/entrypoints/hooks/useSkipRules.ts";
import {skipReason, SkipReason} from "@/entrypoints/utils/skipRules.ts";

interface GamesListProps {
    // From useCurrentGames, which the popup reads once for both tabs.
    freeGames: FreeGame[];
    newGames: NewGames;
}

function GamesList({freeGames, newGames}: GamesListProps) {
    const futureGames = withoutEnded(useStorageValue<FreeGame[]>("futureGames") ?? []);
    const [showFutureGames, setShowFutureGames] = useStorage<boolean>("showFutureGames", true);
    const [visiblePlatforms, setVisiblePlatforms] = useStorage<Platforms[]>("visiblePlatforms", ALL_PLATFORMS);
    const chipPlatforms = platformsWithGames([...freeGames, ...futureGames]);
    const isVisible = (game: FreeGame) => isShownByFilter(game, chipPlatforms, visiblePlatforms);
    const filteredGames = freeGames.filter(isVisible);
    const filteredFutureGames = futureGames.filter(isVisible);
    const skipRules = useSkipRules();
    const skipOf = (game: FreeGame) => skipReason(game, skipRules);
    const canClaim = useCardClaims();
    const listOnly = isListOnly(useStorageValue<boolean>(LIST_ONLY_KEY));
    const canOpen = (game: FreeGame) => canOpenFromCard(game, listOnly);
    // A card's Claim waits while a run is going: the background ignores it then.
    const isClaiming = useStorageValue<boolean>("isClaiming") === true;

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
                    {filteredGames.length === 0 && filteredFutureGames.length === 0 && (
                        <p className="empty-state">{t("gamesFilterEmpty")}</p>
                    )}
                    {filteredGames.length > 0 && <GameList games={filteredGames} isNew={newGames.isNew} canOpen={canOpen} canClaim={canClaim} skipOf={skipOf} isRunning={isClaiming}/>}
                    {filteredFutureGames.length > 0 && (
                        <section className="upcoming-section">
                            <h2 className="section-heading">{t("comingNextTitle", String(filteredFutureGames.length))}</h2>
                            <button type="button" className="link-button" aria-expanded={showFutureGames}
                                    onClick={() => setShowFutureGames(!showFutureGames)}>
                                {t(showFutureGames ? "comingNextHide" : "comingNextShow")}
                            </button>
                            {showFutureGames && <GameList games={filteredFutureGames} isNew={newGames.isNew} canOpen={canOpen} canClaim={canClaim} skipOf={skipOf} isRunning={isClaiming}/>}
                        </section>
                    )}
                </>
            )}
        </div>
    );
}

interface GameListProps {
    games: FreeGame[];
    isNew: (game: FreeGame) => boolean;
    canOpen: (game: FreeGame) => boolean;
    canClaim: (game: FreeGame, skipped: SkipReason | null) => boolean;
    skipOf: (game: FreeGame) => SkipReason | null;
    isRunning: boolean;
}

function GameList({games, isNew, canOpen, canClaim, skipOf, isRunning}: GameListProps) {
    return (
        <div className="game-list">
            {games.map((game) => {
                const skipped = skipOf(game);
                return (
                    <GameCard game={game} isNew={isNew(game)} canOpen={canOpen(game)} canClaim={canClaim(game, skipped)}
                              skipped={skipped} isRunning={isRunning}
                              key={`${game.platform}|${game.store ?? ''}|${game.link}|${game.title}`}/>
                );
            })}
        </div>
    );
}

export default GamesList;
