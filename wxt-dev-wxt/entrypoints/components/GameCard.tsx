import {useEffect, useId, useRef, useState} from "react";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {gameMetaLine} from "@/entrypoints/utils/popupText.ts";
import {t} from "@/entrypoints/utils/i18n.ts";
import {cardImageUrl} from "@/entrypoints/utils/cardImage.ts";

const FALLBACK_IMAGE = "/icon/128.png";

// Prime Gaming's mark is Amazon's "collected" (a code may still need
// redeeming); everywhere else it means the game is on the account.
function claimedLabel(game: FreeGame): string {
    return t(game.platform === Platforms.PrimeGaming ? "gameClaimedPrime" : "gameInLibrary");
}

// The card-sized image first, then the store's own in case that is refused,
// then the extension's icon. Pulses while it loads.
function CardImage({img}: {img: string}) {
    const sources = img && img !== FALLBACK_IMAGE ? [...new Set([cardImageUrl(img), img]), FALLBACK_IMAGE] : [FALLBACK_IMAGE];
    const [attempt, setAttempt] = useState(0);
    const [isLoaded, setIsLoaded] = useState(false);
    const imageRef = useRef<HTMLImageElement>(null);
    const src = sources[Math.min(attempt, sources.length - 1)];
    const isFallback = src === FALLBACK_IMAGE;

    // A cached image can finish before its load listener is attached.
    useEffect(() => {
        const image = imageRef.current;
        if (image?.complete && image.naturalWidth > 0) setIsLoaded(true);
    }, [src]);

    const classes = [isFallback && "is-fallback", !isLoaded && "is-loading"].filter(Boolean).join(" ");
    return (
        <img ref={imageRef} className={classes || undefined} src={src} alt="" decoding="async"
             onLoad={() => setIsLoaded(true)}
             onError={() => {
                 if (!isFallback) setAttempt(attempt + 1);
             }}/>
    );
}

interface GameCardProps {
    game: FreeGame;
    // Not shown in the popup before (see useNewGames).
    isNew?: boolean;
    // List-only mode: an "Open" link to the store's page (see canOpenFromCard)
    // and a "Claim" button for this game (see canClaimFromCard).
    canOpen?: boolean;
    canClaim?: boolean;
    // A run is going, which the background's claim waits out.
    isRunning?: boolean;
}

// The link and the Open and Claim buttons sit side by side: a button inside
// the link would be invalid markup, and its click would open the page too.
function GameCard({game, isNew = false, canOpen = false, canClaim = false, isRunning = false}: GameCardProps) {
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
                <CardImage key={game.img} img={game.img}/>
                <div className="game-body">
                    <p className="game-title" id={titleId}>
                        {game.title}
                        {isNew && <> <span className="game-new">{t("gameNewTag")}</span></>}
                    </p>
                    <p className="game-meta">
                        {gameMetaLine(game)}
                        {game.claimed && <> · <span className="game-claimed">{claimedLabel(game)}</span></>}
                        {game.unavailable && !game.claimed && <> · {t("gameUnavailableRegion")}</>}
                    </p>
                    {game.description && <p className="game-description">{game.description}</p>}
                </div>
            </a>
            {(canOpen || canClaim) && (
                <div className="game-actions">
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
                </div>
            )}
        </div>
    );
}

export default GameCard;
