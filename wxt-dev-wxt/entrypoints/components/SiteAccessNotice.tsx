import { useEffect, useState } from "react";
import { browser } from "wxt/browser";
import { useStorageValue } from "@/entrypoints/hooks/useStorage.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { resolvePlatformToggles } from "@/entrypoints/utils/platformToggles.ts";
import { INSTALL_STORE_ORIGINS, type InstallStore, storesWithoutAccess } from "@/entrypoints/utils/safari.ts";
import { t } from "@/entrypoints/utils/i18n.ts";

// Safari only: until the user allows these sites, no check reaches them and no claim runs.
function SiteAccessNotice() {
    const { claimEpic, claimSteam } = resolvePlatformToggles({
        epicCheck: useStorageValue<boolean>("epicCheck"),
        steamCheck: useStorageValue<boolean>("steamCheck"),
    });
    const [missing, setMissing] = useState<InstallStore[]>([]);

    useEffect(() => {
        let isSubscribed = true;
        const stores: InstallStore[] = [
            ...(claimEpic ? [Platforms.Epic] as const : []),
            ...(claimSteam ? [Platforms.Steam] as const : []),
        ];
        const refresh = () => {
            storesWithoutAccess(stores, browser.permissions)
                .then((without) => { if (isSubscribed) setMissing(without); })
                .catch((e: unknown) => console.error("Reading site access failed:", e));
        };
        refresh();
        browser.permissions.onAdded.addListener(refresh);
        browser.permissions.onRemoved.addListener(refresh);
        return () => {
            isSubscribed = false;
            browser.permissions.onAdded.removeListener(refresh);
            browser.permissions.onRemoved.removeListener(refresh);
        };
    }, [claimEpic, claimSteam]);

    if (missing.length === 0) return null;

    // First thing in the click: Safari prompts only inside the gesture.
    const request = () => {
        browser.permissions.request({ origins: missing.flatMap((store) => [...INSTALL_STORE_ORIGINS[store]]) })
            .catch((e: unknown) => console.error("Requesting site access failed:", e));
    };

    return (
        <section className="prompt-card">
            <p>{t("siteAccessNotice", missing.join(", "))}</p>
            <div className="prompt-actions">
                <button type="button" className="btn btn-primary" onClick={request}>{t("primeRegionalAccessButton")}</button>
            </div>
        </section>
    );
}

export default SiteAccessNotice;
