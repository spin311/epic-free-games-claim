import {ReactNode} from "react";
import InfoTip from "@/entrypoints/components/InfoTip.tsx";
import Icon from "@/entrypoints/components/Icon.tsx";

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
                <h2 className="section-heading">
                    <button type="button" className="section-toggle" aria-expanded={isOpen} onClick={onToggle}>
                        <Icon name="chevron" className="fold-icon"/>
                        {title}
                    </button>
                </h2>
                {tip && <InfoTip text={tip}/>}
            </span>
            {isOpen && <List className="game-list">{children}</List>}
        </section>
    );
}

export default FoldedSection;
