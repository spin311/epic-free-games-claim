import { browser } from "wxt/browser";
import { defineUnlistedScript } from "wxt/utils/define-unlisted-script";
import { oncePerPageRun } from "@/entrypoints/utils/oncePerPageRun.ts";
import { FAB_CHECKOUT_FLAG, FabCheckoutEnd, parseFabCheckoutTask, readCloseReason, runFabCheckout } from "@/entrypoints/utils/fabCheckout.ts";
import { BUILT_IN_EPIC_LABELS } from "@/entrypoints/utils/epicLabels.ts";
import { isCaptchaShown, realClick, sameOriginFrameDocuments, wait } from "@/entrypoints/utils/helpers.ts";
import { CaptchaNotice, showCaptchaNotice } from "@/entrypoints/utils/captchaNotice.ts";
import { CaptureReading, saveCheckoutCapture } from "@/entrypoints/utils/epicCheckoutCapture.ts";
import { describeError } from "@/entrypoints/utils/diagnosticText.ts";
import { t } from "@/entrypoints/utils/i18n.ts";

// Not a content script: the background adds it to its own fab.com claim tab only, on a listing's page, and the
// tab asks the background for its task (fabClaim.ts' checkout of a -100% sale).
export default defineUnlistedScript(() => {
    if (!oncePerPageRun(FAB_CHECKOUT_FLAG as keyof Window)) return;
    void checkOut();
});

async function checkOut(): Promise<void> {
    const task = parseFabCheckoutTask(await send("fabCheckoutTask"));
    if (!task) return;
    let closeReason: string | null = null;
    const onMessage = (event: MessageEvent) => {
        if (event.origin === location.origin) closeReason = readCloseReason(event.data) ?? closeReason;
    };
    window.addEventListener("message", onMessage);
    let notice: CaptchaNotice | null = null;
    const hideNotice = () => {
        notice?.remove();
        notice = null;
    };
    let end: FabCheckoutEnd;
    try {
        end = await runFabCheckout(task, {
            page: document,
            frames: () => sameOriginFrameDocuments(document),
            labels: BUILT_IN_EPIC_LABELS,
            now: Date.now,
            wait,
            click: realClick,
            isCaptchaShown,
            closeReason: () => closeReason,
            onBuyClicked: async () => { await send("fabCheckoutStarted"); },
            onOrderClicked: async () => { await send("epicOrderPlaced"); },
            onCaptcha: async () => {
                notice = showNotice();
                await send("fabCheckoutCaptcha");
            },
            onCaptchaPassed: async () => hideNotice(),
            onStalled: async () => { await send("showStalledCheckout"); },
            // Set, the checkout is saved where it reads free and nothing is ordered (fabCheckout.ts).
            capture: import.meta.env.MODE === "capture" ? captureInCaptureBuild : undefined,
        });
    } catch (error: unknown) {
        end = { kind: "unfinished", note: `script error: ${describeError(error)}` };
    } finally {
        window.removeEventListener("message", onMessage);
        hideNotice();
    }
    await send("fabCheckoutEnd", end);
}

// Its own call behind the build's mode, as in epic.content.ts, so the production build has none of the module.
async function captureInCaptureBuild(doc: Document, read: CaptureReading): Promise<void> {
    if (import.meta.env.MODE === "capture") await saveCheckoutCapture(doc, read);
}

function showNotice(): CaptchaNotice | null {
    try {
        return showCaptchaNotice(document, t("captchaNotice"), `⚠ ${t("captchaTabTitle")}: `);
    } catch (error: unknown) {
        console.error("[claimer] Could not show the notice:", error);
        return null;
    }
}

// Never throws: the checkout goes on whether or not the background heard.
async function send(action: string, data?: unknown): Promise<unknown> {
    try {
        return await browser.runtime.sendMessage({ target: "background", action, data });
    } catch (error: unknown) {
        console.error(`[claimer] Could not send ${action}:`, error);
        return null;
    }
}
