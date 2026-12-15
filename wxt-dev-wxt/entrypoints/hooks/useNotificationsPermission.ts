import {useEffect, useState} from "react";
import {browser} from "wxt/browser";
import {NOTIFICATIONS_PERMISSION} from "@/entrypoints/utils/newGameNotice.ts";

// Live: a grant can land after the prompt closes, a revoke can come from the browser's settings.
// Null until the first read.
export function useNotificationsPermission(): boolean | null {
    const [mayNotify, setMayNotify] = useState<boolean | null>(null);

    useEffect(() => {
        let isSubscribed = true;
        const refresh = () => {
            browser.permissions.contains({permissions: [NOTIFICATIONS_PERMISSION]})
                .then((granted) => { if (isSubscribed) setMayNotify(granted); })
                .catch((e) => console.error("Reading the notifications permission failed:", e));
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

    return mayNotify;
}
