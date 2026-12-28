import { browser } from "wxt/browser";
import {reportClaimConfirmed} from "@/entrypoints/utils/claimReport.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {oncePerPageRun} from "@/entrypoints/utils/oncePerPageRun.ts";
import {closeCurrentTab} from "@/entrypoints/utils/contentMessaging.ts";
import {getStorageItem} from "@/entrypoints/hooks/useStorage.ts";
import {addPendingRedemption, recordRedeemFallback, removePendingRedemption} from "@/entrypoints/utils/pendingRedemptions.ts";
import {
    fillLegacyRedeemForm,
    findLegacyRedeemForm,
    LEGACY_EMAIL_STORAGE_KEY,
    LegacySubmission,
    matchLegacySubmission,
    normalizeEmail,
    readLegacyRedeemResult,
} from "@/entrypoints/utils/legacyGamesRedeem.ts";
import {runtimeContentScriptOptions} from "@/entrypoints/utils/runtimeContentScripts.ts";
import {waitForPageLoad} from "@/entrypoints/utils/helpers.ts";

const { matches, runAt, allFrames, registration } = runtimeContentScriptOptions('legacygames');

interface RedeemTask {
    code: string;
    title: string;
    redeemUrl: string;
}

// The promo page is a plain POST form, so the outcome is read from storage where it lands
// (a per-game legacygames.com page, or the promo page on error).
export default defineContentScript({
    matches, runAt, allFrames, registration,
    main(_: any) {
        if (!oncePerPageRun('_myLegacyGamesContentScriptInjected' as keyof Window)) {
            return;
        }

        void start();

        async function start() {
            if (location.hostname === 'promo.legacygames.com') {
                const task = await takeRedeemTask();
                if (task) {
                    await redeemCode(task);
                    return;
                }
            }
            await resolveSubmission();
        }

        async function takeRedeemTask(): Promise<RedeemTask | null> {
            try {
                const task = await browser.runtime.sendMessage({
                    target: "background",
                    action: "takeRedeemTask",
                    data: { platform: "Legacy" },
                }) as Partial<RedeemTask> | null;
                if (!task || typeof task.code !== "string" || typeof task.title !== "string" || typeof task.redeemUrl !== "string") {
                    return null;
                }
                return { code: task.code, title: task.title, redeemUrl: task.redeemUrl };
            } catch {
                return null;
            }
        }

        async function mutateSubmissions(change: { op: "add"; submission: LegacySubmission } | { op: "remove"; code: string } | { op: "prune" }): Promise<LegacySubmission[]> {
            try {
                const result = await browser.runtime.sendMessage({
                    target: "background",
                    action: "legacySubmission",
                    data: change,
                });
                return Array.isArray(result) ? result : [];
            } catch {
                return [];
            }
        }

        async function redeemCode({ code, title, redeemUrl }: RedeemTask) {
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
                await mutateSubmissions({ op: "add", submission: { code, title, redeemUrl, submittedAt } });
                fields.form.requestSubmit();
            } catch (error: unknown) {
                console.error("[legacygames] redeem attempt failed:", error);
                await recordRedeemFallback(code, "Legacy", title, redeemUrl);
            }
        }

        async function resolveSubmission() {
            // Stale entries are dropped atomically in background so one can't match an unrelated later visit.
            const fresh = await mutateSubmissions({ op: "prune" });
            if (fresh.length === 0) return;
            const submission = matchLegacySubmission(fresh, location.href);
            if (!submission) return;

            try {
                await waitForPageLoad();
                const outcome = readLegacyRedeemResult(location.href, document);
                if (outcome.result === "unconfirmed") {
                    // Left for its real landing page or expiry: the code is already pending, and the
                    // tab stays open so the user can see where it went.
                    console.warn("[legacygames] couldn't confirm the redeem; keeping the code pending");
                    return;
                }
                await mutateSubmissions({ op: "remove", code: submission.code });
                if (outcome.result === "redeemed") {
                    await reportClaimConfirmed({platform: Platforms.PrimeGaming, title: submission.title, store: "Legacy Games"});
                    await removePendingRedemption(submission.code);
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
