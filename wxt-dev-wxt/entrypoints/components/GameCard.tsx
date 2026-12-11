import {useId, useState} from "react";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {gameMetaLine} from "@/entrypoints/utils/popupText.ts";
import {t} from "@/entrypoints/utils/i18n.ts";

const FALLBACK_IMAGE = "/icon/128.png";

// Prime Gaming's mark is Amazon's "collected" (a code may still need
// redeeming); everywhere else it means the game is on the account.
function claimedLabel(game: FreeGame): string {
    return t(game.platform === Platforms.PrimeGaming ? "gameClaimedPrime" : "gameInLibrary");
}

interface GameCardProps {
    game: FreeGame;
    // List-only mode: a "Claim" button for this game (see canClaimFromCard).
    canClaim?: boolean;
    // A run is going, which the background's claim waits out.
    isRunning?: boolean;
}

// The link and the Claim button sit side by side: a button inside the link
// would be invalid markup, and its click would open the page too.
function GameCard({game, canClaim = false, isRunning = false}: GameCardProps) {
    const isFallbackImage = !game.img || game.img === FALLBACK_IMAGE;
    const titleId = useId();
    // The background claims in a tab of its own and never answers when it's
    // done, so the click is only shown as started. The card says "In
    // library" once the store's record does (the button goes then). A
    // message that never reached the background frees the button again.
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
            <a className="game-link" href={game.link} target="_blank" rel="noopener noreferrer">
                <img className={isFallbackImage ? "is-fallback" : undefined} src={game.img || FALLBACK_IMAGE}
                     alt="" loading="lazy"/>
                <div className="game-body">
                    <p className="game-title" id={titleId}>{game.title}</p>
                    <p className="game-meta">
                        {gameMetaLine(game)}
                        {game.claimed && <> · <span className="game-claimed">{claimedLabel(game)}</span></>}
                        {game.unavailable && !game.claimed && <> · {t("gameUnavailableRegion")}</>}
                    </p>
                    {game.description && <p className="game-description">{game.description}</p>}
                </div>
            </a>
            {canClaim && (
                <button type="button" className="btn btn-secondary game-claim" onClick={claim}
                        disabled={isStarted || isRunning} aria-describedby={titleId}>
                    {t(isStarted ? "gameClaimStarted" : "gameClaimButton")}
                </button>
            )}
        </div>
    );
}

export default GameCard;
