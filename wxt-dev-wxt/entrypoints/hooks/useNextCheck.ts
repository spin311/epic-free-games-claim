import {useEffect, useState} from "react";
import {browser} from "wxt/browser";
import {ClaimFrequency} from "@/entrypoints/enums/claimFrequency.ts";
import {useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {FIRST_CLAIM_AT_KEY, NextCheck, nextCheck, readClaimHour} from "@/entrypoints/utils/scheduling.ts";

const ALARM_REWRITE_WAIT_MS = 1000;

type Alarms = Awaited<ReturnType<typeof browser.alarms.getAll>>;

// Live, read-only. The alarms are read on every change and clock tick, and once more a second
// later: the background re-creates its alarm a moment after the popup changes the schedule.
export function useNextCheck(now: Date): NextCheck | null {
    const active = useStorageValue<boolean>("active");
    const frequency = useStorageValue<ClaimFrequency>("claimFrequency") ?? ClaimFrequency.DAILY;
    const claimHour = readClaimHour(useStorageValue<number>("claimHour"));
    const lastOpened = useStorageValue<string>("lastOpened");
    const firstClaimAt = useStorageValue<string>(FIRST_CLAIM_AT_KEY);
    const [alarms, setAlarms] = useState<Alarms>([]);

    const nowMs = now.getTime();
    useEffect(() => {
        let isCurrent = true;
        const read = () => browser.alarms.getAll().then(
            (found) => { if (isCurrent) setAlarms(found); },
            () => { if (isCurrent) setAlarms([]); },
        );
        read();
        const again = setTimeout(read, ALARM_REWRITE_WAIT_MS);
        return () => {
            isCurrent = false;
            clearTimeout(again);
        };
    }, [active, frequency, claimHour, lastOpened, firstClaimAt, nowMs]);

    return nextCheck({active, frequency, claimHour, lastOpened, firstClaimAt, alarms, now});
}
