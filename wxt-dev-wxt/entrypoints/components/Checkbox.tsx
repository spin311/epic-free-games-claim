import { ChangeEvent, ReactNode } from "react";
import InfoTip from "@/entrypoints/components/InfoTip.tsx";

interface CheckboxProps {
    checked: boolean;
    onChange: (e: ChangeEvent<HTMLInputElement>) => void;
    name: string;
    // Needed when another checkbox in the popup has the same name (Prime
    // Gaming's "GOG" next to the GOG store): ids must be unique for the label.
    id?: string;
    // Explains the option, right after its name.
    tip?: string;
    trailing?: ReactNode;
    // A store's name: the browser's page translation would rename it ("Vapor", #167).
    isName?: boolean;
}

function Checkbox({ checked, onChange, name, id, tip, trailing, isName = false }: CheckboxProps) {
    const inputId = id ?? `${name}-checkbox`;
    return <span className="check-row">
        <input type="checkbox" id={inputId} checked={checked} onChange={onChange}/>
        <label htmlFor={inputId} className={tip ? "has-tip" : undefined} translate={isName ? "no" : undefined}>{name}</label>
        {tip && <InfoTip text={tip}/>}
        {trailing}
    </span>;
}

export default Checkbox;
