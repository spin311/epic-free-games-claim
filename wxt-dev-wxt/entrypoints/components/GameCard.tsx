import {useId, useState} from "react";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import type {SkipReason} from "@/entrypoints/utils/skipRules.ts";
import {gameDateLabel, platformLabel, skipLabel} from "@/entrypoints/utils/popupText.ts";
import {t} from "@/entrypoints/utils/i18n.ts";
import HideButton from "@/entrypoints/components/HideButton.tsx";
import CardImage from "@/entrypoints/components/CardImage.tsx";
import {safeHttpsUrl} from "@/entrypoints/utils/safeUrl.ts";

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

// The title's link covers the whole card and the buttons sit above it: a button inside the link would be
// invalid markup. Hide is always top right, the game's state or its buttons bottom right.
function GameCard({game, isNew = false, canOpen = false, canClaim = false, skipped = null, isRunning = false, onHide, onUnhide}: GameCardProps) {
    const titleId = useId();
    const dateLabel = gameDateLabel(game);
    const safeLink = safeHttpsUrl(game.link);
    // The background claims in its own tab and never answers when done, so the
    // click only shows as started; a message that never arrived frees the button.
    const [isStarted, setIsStarted] = useState(false);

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
            <CardImage key={game.img} img={game.img}/>
            <div className="game-body">
                <div className="game-row">
                    <p className="game-title" id={titleId}>
                        {/* Names stay as the store wrote them: the browser's page translation renamed games (#167). */}
                        {safeLink
                            ? <a className="game-link" href={safeLink} target="_blank" rel="noopener noreferrer"
                                 translate="no" dir="auto">{game.title}</a>
                            : <span className="game-link" translate="no" dir="auto">{game.title}</span>}
                    </p>
                    {onHide && <HideButton isHidden={false} onClick={onHide} titleId={titleId}/>}
                    {onUnhide && <HideButton isHidden onClick={onUnhide} titleId={titleId}/>}
                </div>
                <div className="game-row game-foot">
                    <div className="game-meta">
                        <p>
                            {isNew && <span className="game-new">{t("gameNewTag")}</span>}
                            <span className="game-store" translate="no">{platformLabel(game)}</span>
                        </p>
                        {dateLabel && <p>{dateLabel}</p>}
                    </div>
                    <div className="game-state">
                        {game.claimed && <span className="game-claimed">{claimedLabel(game)}</span>}
                        {canOpen && safeLink && (
                            <a className="btn btn-secondary game-action" href={safeLink} target="_blank" rel="noopener noreferrer"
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
                    </div>
                </div>
                {skipped && <p className="game-skipped">{skipLabel(skipped)}</p>}
            </div>
        </div>
    );
}

export default GameCard;
