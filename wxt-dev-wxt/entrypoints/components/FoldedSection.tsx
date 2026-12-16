import {ReactNode} from "react";
import InfoTip from "@/entrypoints/components/InfoTip.tsx";
import {t} from "@/entrypoints/utils/i18n.ts";

interface FoldedSectionProps {
    title: string;
    tip?: string;
    isOpen: boolean;
    onToggle: () => void;
    // "ul" when the children are list items.
    as?: "div" | "ul";
    children: ReactNode;
}

function FoldedSection({title, tip, isOpen, onToggle, as: List = "div", children}: FoldedSectionProps) {
    return (
        <section className="folded-section">
            <span className="section-title">
                <h2 className="section-heading">{title}</h2>
                {tip && <InfoTip text={tip}/>}
            </span>
            <button type="button" className="link-button" aria-expanded={isOpen} onClick={onToggle}>
                {t(isOpen ? "comingNextHide" : "comingNextShow")}
            </button>
            {isOpen && <List className="game-list">{children}</List>}
        </section>
    );
}

export default FoldedSection;
