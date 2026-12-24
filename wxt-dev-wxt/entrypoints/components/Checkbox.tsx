import { ChangeEvent, ReactNode } from "react";
import InfoTip from "@/entrypoints/components/InfoTip.tsx";

interface CheckboxProps {
    checked: boolean;
    onChange: (e: ChangeEvent<HTMLInputElement>) => void;
    name: string;
    // Needed when another checkbox in the popup has the same name (Prime
    // Gaming's "GOG" next to the GOG store): ids must be unique for the label.
    id?: string;
    trailing?: ReactNode;
    tip?: string;
    // A store's name: the browser's page translation would rename it ("Vapor", #167).
    isName?: boolean;
}

function Checkbox({ checked, onChange, name, id, trailing, tip, isName = false }: CheckboxProps) {
    const inputId = id ?? `${name}-checkbox`;
    return <span className={tip ? "check-row has-tip" : "check-row"}>
        <input type="checkbox" id={inputId} checked={checked} onChange={onChange}/>
        <label htmlFor={inputId} translate={isName ? "no" : undefined}>{name}</label>
        {tip && <InfoTip text={tip}/>}
        {trailing}
    </span>;
}

export default Checkbox;
