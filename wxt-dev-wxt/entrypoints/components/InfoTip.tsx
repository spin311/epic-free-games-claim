import Icon from "@/entrypoints/components/Icon.tsx";

interface InfoTipProps {
    text: string;
}

// Shown on hover, and on tap or keyboard focus too: Firefox for Android has no hover.
function InfoTip({text}: InfoTipProps) {
    return (
        <span className="info-tip">
            <button type="button" className="info-tip__button" aria-label={text}>
                <Icon name="info"/>
            </button>
            <span className="info-tip__text" aria-hidden="true">{text}</span>
        </span>
    );
}

export default InfoTip;
