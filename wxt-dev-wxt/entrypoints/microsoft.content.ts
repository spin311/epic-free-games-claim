import {reportClaimConfirmed} from "@/entrypoints/utils/claimReport.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {oncePerPageRun} from "@/entrypoints/utils/oncePerPageRun.ts";
import {closeCurrentTab} from "@/entrypoints/utils/contentMessaging.ts";
import {getStorageItem, setStorageItem} from "@/entrypoints/hooks/useStorage.ts";
import {
    findButtonByAnyText,
    findInputByHint,
    setControlledInputValue,
    submitRedeemCode,
} from "@/entrypoints/utils/redeemCode.ts";
import {readRedeemCode} from "@/entrypoints/utils/redeemHandoff.ts";
import {recordRedeemFallback, removePendingRedemption} from "@/entrypoints/utils/pendingRedemptions.ts";
import {realClick, wait, waitForMatch, waitForPageLoad} from "@/entrypoints/utils/helpers.ts";
import {runtimeContentScriptOptions} from "@/entrypoints/utils/runtimeContentScripts.ts";
import {isFreshRedeemStash, isMicrosoftRedeemFrame} from "@/entrypoints/utils/microsoftRedeem.ts";

const PENDING_CODE_STORAGE_KEY = "pendingMicrosoftRedeemCode";

interface StashedRedeemCode {
    code: string;
    title: string;
    // The top frame's URL, which the cross-origin iframe can't read: reopening it is the fallback's
    // "try again" link.
    redeemUrl: string;
    // When the top frame saved it (see isFreshRedeemStash); 4.2.0 saved none.
    stashedAt: number;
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
            void stashHandedOverCode();
        } else if (isMicrosoftRedeemFrame(location.pathname)) {
            void redeemStashedCode();
        }

        async function stashHandedOverCode() {
            const redeemUrl = location.href;
            const handedOver = await readRedeemCode("Windows", redeemUrl);
            if (!handedOver) return;
            const { code, title } = handedOver;
            const earlier = await getStorageItem<StashedRedeemCode>(PENDING_CODE_STORAGE_KEY);
            if (earlier?.code && earlier.code !== code) await keepForUser(earlier);
            const stashed: StashedRedeemCode = { code, title, redeemUrl, stashedAt: Date.now() };
            await setStorageItem(PENDING_CODE_STORAGE_KEY, stashed);
        }

        // A code no redeem form read is the user's only copy: it goes to the popup's pending list, never
        // into a form it wasn't saved for.
        async function keepForUser(stashed: StashedRedeemCode) {
            await recordRedeemFallback(stashed.code, "Windows", stashed.title ?? "Windows game", stashed.redeemUrl ?? "");
        }

        // The frames load independently, so the iframe can look before the top frame has stashed the code.
        async function waitForStashedCode(timeoutMs = 10000, pollIntervalMs = 250): Promise<StashedRedeemCode | null> {
            const deadline = Date.now() + timeoutMs;
            while (Date.now() < deadline) {
                const stashed = await getStorageItem<StashedRedeemCode>(PENDING_CODE_STORAGE_KEY);
                if (isFreshRedeemStash(stashed, Date.now())) return stashed;
                await wait(pollIntervalMs);
            }
            return null;
        }

        async function redeemStashedCode() {
            const stashed = await waitForStashedCode();
            if (!stashed) {
                const left = await getStorageItem<StashedRedeemCode>(PENDING_CODE_STORAGE_KEY);
                if (left?.code) {
                    await setStorageItem(PENDING_CODE_STORAGE_KEY, null);
                    await keepForUser(left);
                }
                return;
            }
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
                    // First, so the badge the claim updates doesn't count a waiting code.
                    await removePendingRedemption(code);
                    await reportClaimConfirmed({platform: Platforms.PrimeGaming, title, store: "Microsoft Store"});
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
