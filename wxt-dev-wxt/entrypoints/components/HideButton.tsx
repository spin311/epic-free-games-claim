import Icon from "@/entrypoints/components/Icon.tsx";
import {t} from "@/entrypoints/utils/i18n.ts";

interface HideButtonProps {
    isHidden: boolean;
    onClick: () => void;
    // The id of the game's title, so a screen reader says which game.
    titleId: string;
}

function HideButton({isHidden, onClick, titleId}: HideButtonProps) {
    const label = t(isHidden ? "gameUnhideButton" : "gameHideButton");
    return (
        <button type="button" className="game-hide" onClick={onClick} aria-label={label} title={label} aria-describedby={titleId}>
            <Icon name={isHidden ? "show" : "hide"}/>
        </button>
    );
}

export default HideButton;
