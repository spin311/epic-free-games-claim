import {useId, useState} from "react";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import type {SkipReason} from "@/entrypoints/utils/skipRules.ts";
import {cardDescription, gameDateLabel, platformLabel, skipLabel} from "@/entrypoints/utils/popupText.ts";
import {t} from "@/entrypoints/utils/i18n.ts";
import CardImage from "@/entrypoints/components/CardImage.tsx";

// Prime Gaming's mark is Amazon's "collected" (a code may still need
// redeeming); everywhere else it means the game is on the account.
function claimedLabel(game: FreeGame): string {
    return t(game.platform === Platforms.PrimeGaming ? "gameClaimedPrime" : "gameInLibrary");
}

interface GameCardProps {
    game: FreeGame;
    // Not shown in the popup before.
    isNew?: boolean;
    // canOpen: set in list-only mode only.
    canOpen?: boolean;
    canClaim?: boolean;
    // A rule keeps runs from claiming it.
    skipped?: SkipReason | null;
    // A run is going, which the background's claim waits out.
    isRunning?: boolean;
    onHide?: () => void;
    onUnhide?: () => void;
}

// The link and the right column sit side by side: a button inside the link would be invalid
// markup, and its click would open the page too. The column holds the game's state or its
// buttons, so "In library" is at the same place on every card.
function GameCard({game, isNew = false, canOpen = false, canClaim = false, skipped = null, isRunning = false, onHide, onUnhide}: GameCardProps) {
    const titleId = useId();
    const description = cardDescription(game);
    const dateLabel = gameDateLabel(game);
    const reason = skipped ? skipLabel(skipped) : null;
    // The background claims in its own tab and never answers when done, so the
    // click only shows as started; a message that never arrived frees the button.
    const [isStarted, setIsStarted] = useState(false);
    const hasSide = game.claimed === true || canOpen || canClaim || onHide !== undefined || onUnhide !== undefined;

    function claim() {
        setIsStarted(true);
        browser.runtime.sendMessage({target: "background", action: "claimListedGame", data: {platform: game.platform, link: game.link}})
            .catch((e: unknown) => {
                console.error("Asking to claim a game failed:", e);
                setIsStarted(false);
            });
    }

    return (
        <div className={`game-card${game.future ? " future" : ""}${game.claimed ? " claimed" : ""}`}>
            <a className="game-link" href={game.link} target="_blank" rel="noopener noreferrer">
                <CardImage key={game.img} img={game.img}/>
                <div className="game-body">
                    <p className="game-title" id={titleId}>
                        {/* Names stay as the store wrote them: the browser's page translation renamed games (#167). */}
                        <span translate="no" dir="auto">{game.title}</span>
                        {isNew && <> <span className="game-new">{t("gameNewTag")}</span></>}
                    </p>
                    <p className="game-meta">
                        <span className="game-store" translate="no">{platformLabel(game)}</span>
                        {dateLabel && <span>{dateLabel}</span>}
                    </p>
                    {reason && <p className={`game-reason${skipped ? " game-skipped" : ""}`}>{reason}</p>}
                    {description && <p className="game-description" dir="auto">{description}</p>}
                </div>
            </a>
            {hasSide && (
                <div className="game-side">
                    {game.claimed && <span className="game-claimed">{claimedLabel(game)}</span>}
                    {canOpen && (
                        <a className="btn btn-secondary game-action" href={game.link} target="_blank" rel="noopener noreferrer"
                           aria-describedby={titleId}>
                            {t("gameOpenButton")}
                        </a>
                    )}
                    {canClaim && (
                        <button type="button" className="btn btn-secondary game-action" onClick={claim}
                                disabled={isStarted || isRunning} aria-describedby={titleId}>
                            {t(isStarted ? "gameClaimStarted" : "gameClaimButton")}
                        </button>
                    )}
                    {onUnhide && (
                        <button type="button" className="btn btn-secondary game-action" onClick={onUnhide} aria-describedby={titleId}>
                            {t("gameUnhideButton")}
                        </button>
                    )}
                    {onHide && (
                        <button type="button" className="link-button game-hide" onClick={onHide} aria-describedby={titleId}>
                            {t("gameHideButton")}
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}

export default GameCard;
