import { browser } from "wxt/browser";
import {reportClaimConfirmed} from "@/entrypoints/utils/claimReport.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {oncePerPageRun} from "@/entrypoints/utils/oncePerPageRun.ts";
import {closeCurrentTab} from "@/entrypoints/utils/contentMessaging.ts";
import {
    findButtonByAnyText,
    findInputByHint,
    setControlledInputValue,
    submitRedeemCode,
} from "@/entrypoints/utils/redeemCode.ts";
import {recordRedeemFallback, removePendingRedemption} from "@/entrypoints/utils/pendingRedemptions.ts";
import {realClick, wait, waitForMatch, waitForPageLoad} from "@/entrypoints/utils/helpers.ts";
import {runtimeContentScriptOptions} from "@/entrypoints/utils/runtimeContentScripts.ts";
import {isMicrosoftRedeemFrame} from "@/entrypoints/utils/microsoftRedeem.ts";

const { matches, runAt, allFrames, registration } = runtimeContentScriptOptions('microsoft');

// The redeem form runs inside a cross-origin www.microsoft.com iframe on account.microsoft.com;
// the background dispenses the pending code only to the originating tab's redeem frame.
export default defineContentScript({
    matches, runAt, allFrames, registration,
    main(_: any) {
        if (!oncePerPageRun('_myMicrosoftContentScriptInjected' as keyof Window)) {
            return;
        }

        if (isMicrosoftRedeemFrame(location.pathname)) {
            void redeemTaskCode();
        }

        async function takeRedeemTask(): Promise<{ code: string; title: string; redeemUrl: string } | null> {
            try {
                const task = await browser.runtime.sendMessage({
                    target: "background",
                    action: "takeRedeemTask",
                    data: { platform: "Windows" },
                }) as { code?: unknown; title?: unknown; redeemUrl?: unknown } | null;
                if (!task || typeof task.code !== "string" || typeof task.title !== "string" || typeof task.redeemUrl !== "string") {
                    return null;
                }
                return { code: task.code, title: task.title, redeemUrl: task.redeemUrl };
            } catch {
                return null;
            }
        }

        async function redeemTaskCode() {
            const task = await takeRedeemTask();
            if (!task) return;
            const { code, title, redeemUrl } = task;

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
