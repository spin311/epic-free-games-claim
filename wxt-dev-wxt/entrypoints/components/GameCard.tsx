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
}

function GameCard({game}: GameCardProps) {
    const isFallbackImage = !game.img || game.img === FALLBACK_IMAGE;

    return (
        <a className={`game-card${game.future ? " future" : ""}${game.claimed ? " claimed" : ""}`}
           href={game.link} target="_blank" rel="noopener noreferrer">
            <img className={isFallbackImage ? "is-fallback" : undefined} src={game.img || FALLBACK_IMAGE}
                 alt="" loading="lazy"/>
            <div className="game-body">
                <p className="game-title">{game.title}</p>
                <p className="game-meta">
                    {gameMetaLine(game)}
                    {game.claimed && <> · <span className="game-claimed">{claimedLabel(game)}</span></>}
                </p>
                {game.description && <p className="game-description">{game.description}</p>}
            </div>
        </a>
    );
}

export default GameCard;
