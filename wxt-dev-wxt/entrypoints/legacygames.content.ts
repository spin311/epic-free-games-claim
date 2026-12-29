import {reportClaimConfirmed} from "@/entrypoints/utils/claimReport.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {oncePerPageRun} from "@/entrypoints/utils/oncePerPageRun.ts";
import {closeCurrentTab} from "@/entrypoints/utils/contentMessaging.ts";
import {getStorageItem, setStorageItem} from "@/entrypoints/hooks/useStorage.ts";
import {readRedeemCode} from "@/entrypoints/utils/redeemHandoff.ts";
import {addPendingRedemption, recordRedeemFallback, removePendingRedemption} from "@/entrypoints/utils/pendingRedemptions.ts";
import {
    fillLegacyRedeemForm,
    findLegacyRedeemForm,
    isFreshLegacySubmission,
    LEGACY_EMAIL_STORAGE_KEY,
    LEGACY_SUBMISSION_STORAGE_KEY,
    LegacySubmission,
    matchLegacySubmission,
    normalizeEmail,
    readLegacyRedeemResult,
} from "@/entrypoints/utils/legacyGamesRedeem.ts";
import {runtimeContentScriptOptions} from "@/entrypoints/utils/runtimeContentScripts.ts";
import {waitForPageLoad} from "@/entrypoints/utils/helpers.ts";

const { matches, runAt, allFrames, registration } = runtimeContentScriptOptions('legacygames');

// The promo page is a plain POST form and its address doesn't survive the POST, so the
// outcome is read from storage where it lands (a per-game legacygames.com page, or the promo page on error).
export default defineContentScript({
    matches, runAt, allFrames, registration,
    main(_: any) {
        if (!oncePerPageRun('_myLegacyGamesContentScriptInjected' as keyof Window)) {
            return;
        }

        // Only the promo page has the form.
        void start();

        async function start() {
            // Reopening this URL reruns the whole flow, so it is the pending entry's "try again" link.
            const redeemUrl = location.href;
            const handedOver = location.hostname === 'promo.legacygames.com' ? await readRedeemCode("Legacy", redeemUrl) : null;
            await (handedOver ? redeemCode(handedOver.code, handedOver.title, redeemUrl) : resolveSubmission());
        }

        async function redeemCode(code: string, title: string, redeemUrl: string) {

            try {
                await waitForPageLoad();
                const fields = findLegacyRedeemForm(document);
                if (!fields) {
                    await recordRedeemFallback(code, "Legacy", title, redeemUrl);
                    return;
                }

                const email = normalizeEmail(await getStorageItem<string>(LEGACY_EMAIL_STORAGE_KEY));
                fillLegacyRedeemForm(fields, code, email);
                // With no email, or one the page rejects (requestSubmit would silently do nothing),
                // the code stays filled in and the tab open for the user.
                if (!email || !fields.form.checkValidity()) {
                    await recordRedeemFallback(code, "Legacy", title, redeemUrl);
                    return;
                }

                // Pending until Legacy Games confirms it: the POST may land on a page this script
                // doesn't recognize or run on, and the code must not be lost.
                const submittedAt = new Date().toISOString();
                await addPendingRedemption({code, platform: "Legacy", title, redeemUrl, addedAt: submittedAt});
                const submission: LegacySubmission = {code, title, redeemUrl, submittedAt};
                const others = (await readSubmissions()).filter((pending) => pending.code !== code);
                await setStorageItem(LEGACY_SUBMISSION_STORAGE_KEY, [...others, submission]);
                fields.form.requestSubmit();
            } catch (error: unknown) {
                console.error("[legacygames] redeem attempt failed:", error);
                await recordRedeemFallback(code, "Legacy", title, redeemUrl);
            }
        }

        async function readSubmissions(): Promise<LegacySubmission[]> {
            const stored = await getStorageItem<LegacySubmission[]>(LEGACY_SUBMISSION_STORAGE_KEY);
            return Array.isArray(stored) ? stored : [];
        }

        async function resolveSubmission() {
            const stored = await readSubmissions();
            if (stored.length === 0) return;
            // Stale entries are dropped so one can't match an unrelated later visit.
            const fresh = stored.filter((pending) => isFreshLegacySubmission(pending, new Date()));
            const submission = matchLegacySubmission(fresh, location.href);
            if (!submission) {
                if (fresh.length !== stored.length) await setStorageItem(LEGACY_SUBMISSION_STORAGE_KEY, fresh);
                return;
            }

            try {
                await waitForPageLoad();
                const outcome = readLegacyRedeemResult(location.href, document);
                if (outcome.result === "unconfirmed") {
                    // Left for its real landing page or expiry: the code is already pending, and the
                    // tab stays open so the user can see where it went.
                    console.warn("[legacygames] couldn't confirm the redeem; keeping the code pending");
                    return;
                }
                const remaining = (await readSubmissions()).filter((pending) => pending.code !== submission.code);
                await setStorageItem(LEGACY_SUBMISSION_STORAGE_KEY, remaining);
                if (outcome.result === "redeemed") {
                    // First, so the badge the claim updates doesn't count a waiting code.
                    await removePendingRedemption(submission.code);
                    await reportClaimConfirmed({platform: Platforms.PrimeGaming, title: submission.title, store: "Legacy Games"});
                    await closeCurrentTab();
                    return;
                }
                console.warn(`[legacygames] code rejected: ${outcome.message}`);
                // Copies the code too; the tab stays open on the error.
                await recordRedeemFallback(submission.code, "Legacy", submission.title, submission.redeemUrl);
            } catch (error: unknown) {
                console.error("[legacygames] reading the redeem outcome failed:", error);
            }
        }
    },
});
