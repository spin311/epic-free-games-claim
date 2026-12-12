import { useEffect, useState } from "react";
import { browser } from "wxt/browser";
import {
    ACCESS_GROUP_ORIGINS,
    AccessGroup,
    AccessToggle,
    hasAccessFor,
    AccessRequestOutcome,
    PENDING_ACCESS_REQUEST_KEY,
    readGrantedAccessGroups,
    toggleWithAccess,
} from "@/entrypoints/utils/optionalAccess.ts";
import { setStorageItem } from "@/entrypoints/hooks/useStorage.ts";

// The optional host groups granted right now, kept live while the popup is
// open: a grant can land after the prompt closes, and a revoke can come from
// the browser's own extension settings. Until the first read resolves nothing
// counts as granted, so a feature never shows on before its access is known,
// and nothing is requested either (see toggleWithAccess).
const NOTHING_GRANTED: ReadonlySet<AccessGroup> = new Set();

export function useOptionalAccess() {
    // Null until the first read answers.
    const [grantedRead, setGranted] = useState<ReadonlySet<AccessGroup> | null>(null);
    const granted = grantedRead ?? NOTHING_GRANTED;
    // The toggle whose last request the browser refused to make at all (see
    // AccessRequestOutcome), for the panel to say so.
    const [failedToggle, setFailedToggle] = useState<AccessToggle | null>(null);

    useEffect(() => {
        let isSubscribed = true;
        const refresh = () => {
            readGrantedAccessGroups(browser.permissions)
                .then((groups) => { if (isSubscribed) setGranted(groups); })
                .catch((e) => console.error("Reading optional host access failed:", e));
        };
        refresh();
        browser.permissions.onAdded.addListener(refresh);
        browser.permissions.onRemoved.addListener(refresh);
        return () => {
            isSubscribed = false;
            browser.permissions.onAdded.removeListener(refresh);
            browser.permissions.onRemoved.removeListener(refresh);
        };
    }, []);

    return {
        // The groups granted (none until the first read answers).
        granted,
        // What a checkbox shows: its flag AND its hosts granted.
        isOn: (toggle: AccessToggle, flag: boolean) => flag && hasAccessFor(toggle, granted),
        hasGroup: (group: AccessGroup) => granted.has(group),
        // For a group no toggle needs (a regional Luna site). Call first thing
        // in the click handler: Firefox only prompts inside the user gesture.
        requestGroup: (group: AccessGroup) => {
            browser.permissions.request({ origins: [...ACCESS_GROUP_ORIGINS[group]] })
                .catch((e) => console.error(`Requesting ${group} access failed:`, e));
        },
        failedToggle,
        // Call first thing in the change handler — see toggleWithAccess.
        setWithAccess: (toggle: AccessToggle, checked: boolean, setFlag: (value: boolean) => void) => {
            const outcome: Promise<AccessRequestOutcome> = toggleWithAccess(toggle, checked, setFlag, browser.permissions,
                (request) => void setStorageItem(PENDING_ACCESS_REQUEST_KEY, request), grantedRead);
            setFailedToggle(null);
            void outcome.then((result) => setFailedToggle(result === "failed" ? toggle : null));
        },
    };
}
