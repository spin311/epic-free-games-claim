import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {gameMetaLine} from "@/entrypoints/utils/popupText.ts";
import {t} from "@/entrypoints/utils/i18n.ts";
import {skipKey} from "@/entrypoints/utils/skippedGames.ts";

const FALLBACK_IMAGE = "/icon/128.png";

// Prime Gaming's mark is Amazon's "collected" (a code may still need
// redeeming); everywhere else it means the game is on the account.
function claimedLabel(game: FreeGame): string {
    return t(game.platform === Platforms.PrimeGaming ? "gameClaimedPrime" : "gameInLibrary");
}

interface GameCardProps {
    game: FreeGame;
    // Whether the user pressed "Skip" on it (see skippedGames.ts).
    isSkipped?: boolean;
    // Toggles it; absent where the card can't be skipped. Epic's hub fallback
    // link names no single game, so skipping it would skip them all.
    onToggleSkip?: (game: FreeGame) => void;
}

function GameCard({game, isSkipped = false, onToggleSkip}: GameCardProps) {
    const isFallbackImage = !game.img || game.img === FALLBACK_IMAGE;
    // Skipping is the user's own choice, so it is offered only where a claim
    // could still open a tab: an owned game has nothing left to skip, an
    // upcoming one is not claimable yet, and a game with no stable identity
    // (Epic's free-games hub fallback) has no key to record.
    const canSkip = onToggleSkip !== undefined && !game.claimed && !game.future && skipKey(game) !== null;

    return (
        <div className={`game-card${game.future ? " future" : ""}${game.claimed ? " claimed" : ""}${isSkipped ? " skipped" : ""}`}>
            {/* The link is the card's body only: a card that is one <a> can't
                hold a button inside it, and the button must not navigate. */}
            <a className="game-card__link" href={game.link} target="_blank" rel="noopener noreferrer">
                <img className={isFallbackImage ? "is-fallback" : undefined} src={game.img || FALLBACK_IMAGE}
                     alt="" loading="lazy"/>
                <div className="game-body">
                    <p className="game-title">{game.title}</p>
                    <p className="game-meta">
                        {gameMetaLine(game)}
                        {game.claimed && <> · <span className="game-claimed">{claimedLabel(game)}</span></>}
                        {isSkipped && <> · <span className="game-skipped">{t("gameSkipped")}</span></>}
                    </p>
                    {game.description && <p className="game-description">{game.description}</p>}
                </div>
            </a>
            {canSkip && (
                <button type="button" className="game-skip" aria-pressed={isSkipped}
                        title={t(isSkipped ? "gameUnskipHint" : "gameSkipHint")}
                        onClick={() => onToggleSkip!(game)}>
                    {t(isSkipped ? "gameUnskip" : "gameSkip")}
                </button>
            )}
        </div>
    );
}

export default GameCard;
