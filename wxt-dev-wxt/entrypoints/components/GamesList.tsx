import GameCard from "@/entrypoints/components/GameCard.tsx";
import {ManualClaimBtn} from "@/entrypoints/components/ManualClaimBtn.tsx";
import PendingRedemptions from "@/entrypoints/components/PendingRedemptions.tsx";
import {useStorage, useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import PlatformFilter, {ALL_PLATFORMS} from "@/entrypoints/components/PlatformFilter.tsx";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {EPIC_CLAIMED_KEY, withEpicClaimStatus} from "@/entrypoints/utils/epicGames.ts";
import {withoutEnded} from "@/entrypoints/utils/gameDates.ts";
import {t} from "@/entrypoints/utils/i18n.ts";

function GamesList() {
    const [steamGames] = useStorage<FreeGame[]>("steamGames", []);
    const [listedEpicGames] = useStorage<FreeGame[]>("epicGames", []);
    // Read-only and live: a claim tab records its game after the list was
    // written, and useStorage's write-back could clobber that record.
    const epicClaimed = useStorageValue<string[]>(EPIC_CLAIMED_KEY);
    const epicGames = withEpicClaimStatus(listedEpicGames, epicClaimed ?? []);
    const [gogGames] = useStorage<FreeGame[]>("gogGames", []);
    const [indieGalaGames] = useStorage<FreeGame[]>("indieGalaGames", []);
    const [primeGamingGames] = useStorage<FreeGame[]>("primeGamingGames", []);
    // Only what is free now or soon: a stored list can still hold giveaways
    // that have ended (see withoutEnded).
    const freeGames = withoutEnded([...epicGames, ...primeGamingGames, ...steamGames, ...gogGames, ...indieGalaGames]);
    const [storedFutureGames] = useStorage<FreeGame[]>("futureGames", []);
    const futureGames = withoutEnded(storedFutureGames);
    const [showFutureGames, setShowFutureGames] = useStorage<boolean>("showFutureGames", true);
    // Defaults to every platform so existing users see no change until they
    // actually touch the filter.
    const [visiblePlatforms, setVisiblePlatforms] = useStorage<Platforms[]>("visiblePlatforms", ALL_PLATFORMS);
    const isVisible = (game: FreeGame) => visiblePlatforms.includes(game.platform);
    const filteredGames = freeGames.filter(isVisible);
    const filteredFutureGames = futureGames.filter(isVisible);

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
                    {filteredGames.length > 0 && <GameList games={filteredGames}/>}
                    {filteredFutureGames.length > 0 && (
                        <section className="upcoming-section">
                            <h2 className="section-heading">{t("comingNextTitle", String(filteredFutureGames.length))}</h2>
                            <button type="button" className="link-button" aria-expanded={showFutureGames}
                                    onClick={() => setShowFutureGames(!showFutureGames)}>
                                {t(showFutureGames ? "comingNextHide" : "comingNextShow")}
                            </button>
                            {showFutureGames && <GameList games={filteredFutureGames}/>}
                        </section>
                    )}
                </>
            )}
        </div>
    );
}

function GameList({games}: { games: FreeGame[] }) {
    return (
        <div className="game-list">
            {games.map((game) => (
                <GameCard game={game} key={`${game.platform}|${game.store ?? ''}|${game.link}|${game.title}`}/>
            ))}
        </div>
    );
}

export default GamesList;
