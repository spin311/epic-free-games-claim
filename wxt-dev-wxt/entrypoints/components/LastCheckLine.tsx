import {useEffect, useState} from "react";
import {useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {LAST_CHECK_AT_KEY} from "@/entrypoints/utils/newGames.ts";
import {useNextCheck} from "@/entrypoints/hooks/useNextCheck.ts";
import {checkTimesLabel, lastCheckLabel} from "@/entrypoints/utils/popupText.ts";

// Often enough for "just now" to turn into a time while the popup stays open.
const CLOCK_TICK_MS = 30_000;

interface LastCheckLineProps {
    newCount: number;
    className?: string;
    showNext?: boolean;
}

// The only place a list-only run's result shows; a status, so a screen reader announces changes.
function LastCheckLine({newCount, className, showNext}: LastCheckLineProps) {
    const lastCheckAt = useStorageValue<string>(LAST_CHECK_AT_KEY);
    const [now, setNow] = useState(() => new Date());

    useEffect(() => {
        const timer = setInterval(() => setNow(new Date()), CLOCK_TICK_MS);
        return () => clearInterval(timer);
    }, []);

    const next = useNextCheck(now);
    const label = showNext ? checkTimesLabel(lastCheckAt, next, now) : lastCheckLabel(lastCheckAt, newCount, now);
    return label ? <p className={`last-check${className ? ` ${className}` : ""}`} role="status">{label}</p> : null;
}

export default LastCheckLine;
