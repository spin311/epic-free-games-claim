import {useEffect, useState} from "react";
import {useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {LAST_CHECK_AT_KEY} from "@/entrypoints/utils/newGames.ts";
import {lastCheckLabel} from "@/entrypoints/utils/popupText.ts";

// Often enough for "just now" to turn into a time while the popup stays open.
const CLOCK_TICK_MS = 30_000;

interface LastCheckLineProps {
    newCount: number;
    className?: string;
}

// "Checked just now · 2 new games": a check's result, which a list-only run
// otherwise shows nowhere. A status, so a screen reader says when it changes.
function LastCheckLine({newCount, className}: LastCheckLineProps) {
    const lastCheckAt = useStorageValue<string>(LAST_CHECK_AT_KEY);
    const [now, setNow] = useState(() => new Date());

    useEffect(() => {
        const timer = setInterval(() => setNow(new Date()), CLOCK_TICK_MS);
        return () => clearInterval(timer);
    }, []);

    const label = lastCheckLabel(lastCheckAt, newCount, now);
    return label ? <p className={`last-check${className ? ` ${className}` : ""}`} role="status">{label}</p> : null;
}

export default LastCheckLine;
