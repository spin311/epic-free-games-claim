import {reportClaimConfirmed} from "@/entrypoints/utils/claimReport.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {oncePerPageRun} from "@/entrypoints/utils/oncePerPageRun.ts";
import {closeCurrentTab} from "@/entrypoints/utils/contentMessaging.ts";
import {getStorageItem, setStorageItem} from "@/entrypoints/hooks/useStorage.ts";
import {
    extractRedeemCodeParam,
    extractRedeemTitleParam,
    findButtonByAnyText,
    findInputByHint,
    setControlledInputValue,
    submitRedeemCode,
} from "@/entrypoints/utils/redeemCode.ts";
import {recordRedeemFallback, removePendingRedemption} from "@/entrypoints/utils/pendingRedemptions.ts";
import {realClick, wait, waitForMatch, waitForPageLoad} from "@/entrypoints/utils/helpers.ts";
import {runtimeContentScriptOptions} from "@/entrypoints/utils/runtimeContentScripts.ts";

const PENDING_CODE_STORAGE_KEY = "pendingMicrosoftRedeemCode";

interface StashedRedeemCode {
    code: string;
    title: string;
    // The top frame's URL, which the cross-origin iframe can't read: reopening it is the fallback's
    // "try again" link.
    redeemUrl: string;
}

const { matches, runAt, allFrames, registration } = runtimeContentScriptOptions('microsoft');

// The code arrives on account.microsoft.com, but the redeem form is in a cross-origin
// www.microsoft.com iframe: the top frame stashes the code in extension storage, the iframe redeems it.
export default defineContentScript({
    matches, runAt, allFrames, registration,
    main(_: any) {
        if (!oncePerPageRun('_myMicrosoftContentScriptInjected' as keyof Window)) {
            return;
        }

        if (location.hostname === 'account.microsoft.com') {
            void stashCodeFromUrl();
        } else {
            void redeemStashedCode();
        }

        async function stashCodeFromUrl() {
            const code = extractRedeemCodeParam(location.search);
            if (!code) return;
            const title = extractRedeemTitleParam(location.search) ?? "Windows game";
            const stashed: StashedRedeemCode = { code, title, redeemUrl: location.href };
            await setStorageItem(PENDING_CODE_STORAGE_KEY, stashed);
        }

        // The frames load independently, so the iframe can look before the top frame has stashed the code.
        async function waitForStashedCode(timeoutMs = 10000, pollIntervalMs = 250): Promise<StashedRedeemCode | null> {
            const deadline = Date.now() + timeoutMs;
            while (Date.now() < deadline) {
                const stashed = await getStorageItem<StashedRedeemCode>(PENDING_CODE_STORAGE_KEY);
                if (stashed) return stashed;
                await wait(pollIntervalMs);
            }
            return null;
        }

        async function redeemStashedCode() {
            const stashed = await waitForStashedCode();
            if (!stashed) return;
            const { code, title, redeemUrl } = stashed;
            // Consumed at once so a later visit to this checkout frame never picks up a stale code.
            await setStorageItem(PENDING_CODE_STORAGE_KEY, null);

            try {
                await waitForPageLoad();
                const input = await waitForMatch(() => findInputByHint(document, /code/i));
                if (!input) {
                    // Signed out, a slow load or changed markup all look alike here; the code must not be lost.
                    await recordRedeemFallback(code, "Windows", title, redeemUrl);
                    return;
                }

                const outcome = await submitRedeemCode(
                    code,
                    input,
                    () => findButtonByAnyText(document, ['Next', 'Redeem', 'Confirm', 'Submit', 'Continue']),
                    setControlledInputValue,
                    realClick,
                    wait,
                );

                if (outcome === "redeemed") {
                    await reportClaimConfirmed({platform: Platforms.PrimeGaming, title, store: "Microsoft Store"});
                    // Clears an earlier failed attempt's entry for this code.
                    await removePendingRedemption(code);
                    await closeCurrentTab();
                    return;
                }

                // The tab stays open so the user can finish it.
                await recordRedeemFallback(code, "Windows", title, redeemUrl);
            } catch (error: unknown) {
                console.error("[microsoft] redeem attempt failed:", error);
                await recordRedeemFallback(code, "Windows", title, redeemUrl);
            }
        }
    },
});
