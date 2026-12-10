import GameCard from "@/entrypoints/components/GameCard.tsx";
import {ManualClaimBtn} from "@/entrypoints/components/ManualClaimBtn.tsx";
import PendingRedemptions from "@/entrypoints/components/PendingRedemptions.tsx";
import {useStorage, useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import PlatformFilter, {ALL_PLATFORMS} from "@/entrypoints/components/PlatformFilter.tsx";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {EPIC_CLAIMED_KEY, withEpicClaimStatus} from "@/entrypoints/utils/epicGames.ts";
import {INDIEGALA_CLAIMED_KEY, withIndieGalaClaimStatus} from "@/entrypoints/utils/indieGalaGiveaway.ts";
import {useCardClaims} from "@/entrypoints/hooks/useCardClaims.ts";
import {withoutEnded} from "@/entrypoints/utils/gameDates.ts";
import {t} from "@/entrypoints/utils/i18n.ts";

function GamesList() {
    // The game lists are read-only and live: the background writes them (the
    // install listing may still be running while the popup opens), and
    // useStorage would write what it read back over a newer list.
    const steamGames = useStorageValue<FreeGame[]>("steamGames") ?? [];
    const listedEpicGames = useStorageValue<FreeGame[]>("epicGames") ?? [];
    const epicClaimed = useStorageValue<string[]>(EPIC_CLAIMED_KEY);
    const epicGames = withEpicClaimStatus(listedEpicGames, epicClaimed ?? []);
    const gogGames = useStorageValue<FreeGame[]>("gogGames") ?? [];
    const listedIndieGalaGames = useStorageValue<FreeGame[]>("indieGalaGames") ?? [];
    const indieGalaClaimed = useStorageValue<string[]>(INDIEGALA_CLAIMED_KEY);
    const indieGalaGames = withIndieGalaClaimStatus(listedIndieGalaGames, indieGalaClaimed ?? []);
    const primeGamingGames = useStorageValue<FreeGame[]>("primeGamingGames") ?? [];
    // Only what is free now or soon: a stored list can still hold giveaways
    // that have ended (see withoutEnded).
    const freeGames = withoutEnded([...epicGames, ...primeGamingGames, ...steamGames, ...gogGames, ...indieGalaGames]);
    const futureGames = withoutEnded(useStorageValue<FreeGame[]>("futureGames") ?? []);
    const [showFutureGames, setShowFutureGames] = useStorage<boolean>("showFutureGames", true);
    // Defaults to every platform so existing users see no change until they
    // actually touch the filter.
    const [visiblePlatforms, setVisiblePlatforms] = useStorage<Platforms[]>("visiblePlatforms", ALL_PLATFORMS);
    const isVisible = (game: FreeGame) => visiblePlatforms.includes(game.platform);
    const filteredGames = freeGames.filter(isVisible);
    const filteredFutureGames = futureGames.filter(isVisible);
    const canClaim = useCardClaims();
    // A card's Claim waits while a run is going: the background ignores it then.
    const isClaiming = useStorageValue<boolean>("isClaiming") === true;

    return (
        <div className="tab-content">
            <PendingRedemptions/>

            {freeGames.length === 0 && futureGames.length === 0 ? (
                <div className="empty-state">
                    <p>{t("gamesEmpty")}</p>
                    <ManualClaimBtn/>
                </div>
            ) : (
                <>
                    <div className="filter-bar">
                        <PlatformFilter visiblePlatforms={visiblePlatforms} onChange={setVisiblePlatforms}/>
                    </div>
                    {filteredGames.length === 0 && filteredFutureGames.length === 0 && (
                        <p className="empty-state">{t("gamesFilterEmpty")}</p>
                    )}
                    {filteredGames.length > 0 && <GameList games={filteredGames} canClaim={canClaim} isRunning={isClaiming}/>}
                    {filteredFutureGames.length > 0 && (
                        <section className="upcoming-section">
                            <h2 className="section-heading">{t("comingNextTitle", String(filteredFutureGames.length))}</h2>
                            <button type="button" className="link-button" aria-expanded={showFutureGames}
                                    onClick={() => setShowFutureGames(!showFutureGames)}>
                                {t(showFutureGames ? "comingNextHide" : "comingNextShow")}
                            </button>
                            {showFutureGames && <GameList games={filteredFutureGames} canClaim={canClaim} isRunning={isClaiming}/>}
                        </section>
                    )}
                </>
            )}
        </div>
    );
}

interface GameListProps {
    games: FreeGame[];
    canClaim: (game: FreeGame) => boolean;
    isRunning: boolean;
}

function GameList({games, canClaim, isRunning}: GameListProps) {
    return (
        <div className="game-list">
            {games.map((game) => (
                <GameCard game={game} canClaim={canClaim(game)} isRunning={isRunning}
                          key={`${game.platform}|${game.store ?? ''}|${game.link}|${game.title}`}/>
            ))}
        </div>
    );
}

export default GamesList;
