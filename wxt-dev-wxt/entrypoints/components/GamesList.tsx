import GameCard from "@/entrypoints/components/GameCard.tsx";
import {ManualClaimBtn} from "@/entrypoints/components/ManualClaimBtn.tsx";
import PendingRedemptions from "@/entrypoints/components/PendingRedemptions.tsx";
import {useStorage, useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {MessageRequest} from "@/entrypoints/types/messageRequest.ts";
import PlatformFilter, {ALL_PLATFORMS} from "@/entrypoints/components/PlatformFilter.tsx";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {EPIC_CLAIMED_KEY, withEpicClaimStatus} from "@/entrypoints/utils/epicGames.ts";
import {withoutEnded} from "@/entrypoints/utils/gameDates.ts";
import {readSkippedGames, skipKey, SKIPPED_GAMES_KEY} from "@/entrypoints/utils/skippedGames.ts";
import {t} from "@/entrypoints/utils/i18n.ts";
import {browser} from "wxt/browser";

function GamesList() {
    // The game lists are read-only and live: the background writes them (the
    // install listing may still be running while the popup opens), and
    // useStorage would write what it read back over a newer list.
    const steamGames = useStorageValue<FreeGame[]>("steamGames") ?? [];
    const listedEpicGames = useStorageValue<FreeGame[]>("epicGames") ?? [];
    const epicClaimed = useStorageValue<string[]>(EPIC_CLAIMED_KEY);
    const epicGames = withEpicClaimStatus(listedEpicGames, epicClaimed ?? []);
    const gogGames = useStorageValue<FreeGame[]>("gogGames") ?? [];
    const indieGalaGames = useStorageValue<FreeGame[]>("indieGalaGames") ?? [];
    const primeGamingGames = useStorageValue<FreeGame[]>("primeGamingGames") ?? [];
    // Read-only and live too: the toggle handler writes it through the
    // background, and this must show the answer without a reopen.
    const skipped = readSkippedGames(useStorageValue<unknown>(SKIPPED_GAMES_KEY));
    const hasSkippedGames = Object.keys(skipped).length > 0;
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

    // The background owns the record (it prunes it to what's still listed), so
    // the popup only asks it to add or drop one entry.
    function toggleSkip(game: FreeGame) {
        const key = skipKey(game);
        if (key === null) return;
        sendMessage({target: "background", action: "setGameSkipped", data: {key, skipped: !(key in skipped)}});
    }

    function sendMessage(request: MessageRequest) {
        browser.runtime.sendMessage(request).catch((e: unknown) =>
            console.error("Updating skipped games failed:", e));
    }

    function renderList(games: FreeGame[]) {
        return (
            <div className="game-list">
                {games.map((game) => {
                    const key = skipKey(game);
                    return (
                        <GameCard game={game} key={`${game.platform}|${game.store ?? ''}|${game.link}|${game.title}`}
                                  isSkipped={key !== null && key in skipped}
                                  onToggleSkip={toggleSkip}/>
                    );
                })}
            </div>
        );
    }

    return (
        <div className="tab-content">
            <PendingRedemptions/>

            {(freeGames.length > 0 || futureGames.length > 0 || hasSkippedGames) && (
                <div className="filter-bar">
                    {(freeGames.length > 0 || futureGames.length > 0) && (
                        <PlatformFilter visiblePlatforms={visiblePlatforms} onChange={setVisiblePlatforms}/>
                    )}
                    {hasSkippedGames && (
                        <button type="button" className="link-button"
                                onClick={() => sendMessage({target: "background", action: "clearSkippedGames"})}>
                            {t("gamesRestoreSkipped")}
                        </button>
                    )}
                </div>
            )}
            {freeGames.length === 0 && futureGames.length === 0 ? (
                <div className="empty-state">
                    <p>{t("gamesEmpty")}</p>
                    <ManualClaimBtn/>
                </div>
            ) : (
                <>
                    {filteredGames.length === 0 && filteredFutureGames.length === 0 && (
                        <p className="empty-state">{t("gamesFilterEmpty")}</p>
                    )}
                    {filteredGames.length > 0 && renderList(filteredGames)}
                    {filteredFutureGames.length > 0 && (
                        <section className="upcoming-section">
                            <h2 className="section-heading">{t("comingNextTitle", String(filteredFutureGames.length))}</h2>
                            <button type="button" className="link-button" aria-expanded={showFutureGames}
                                    onClick={() => setShowFutureGames(!showFutureGames)}>
                                {t(showFutureGames ? "comingNextHide" : "comingNextShow")}
                            </button>
                            {showFutureGames && renderList(filteredFutureGames)}
                        </section>
                    )}
                </>
            )}
        </div>
    );
}

export default GamesList;
