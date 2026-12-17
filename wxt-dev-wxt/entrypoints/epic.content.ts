import {reportClaimConfirmed} from "@/entrypoints/utils/claimReport.ts";
import { browser } from 'wxt/browser';
import {getStorageItem} from "@/entrypoints/hooks/useStorage.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import { oncePerPageRun } from "@/entrypoints/utils/oncePerPageRun";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {closeCurrentTab, onClaimMessage} from "@/entrypoints/utils/contentMessaging.ts";
import {detectAndRecordLoginState} from "@/entrypoints/utils/loginState.ts";
import {isEpicIosGiveaway} from "@/entrypoints/utils/epicGames.ts";
import {HealthDetailKey, HealthProblem} from "@/entrypoints/utils/health.ts";
import {CaptchaNotice, showCaptchaNotice} from "@/entrypoints/utils/captchaNotice.ts";
import {markClaimResume, takeClaimResume} from "@/entrypoints/utils/claimResume.ts";
import {
    describeEpicPage,
    EpicPageState,
    EpicUserCheck,
    isEpicUserCheck,
    readEpicPage,
} from "@/entrypoints/utils/epicPageState.ts";
import {waitForClaimablePage} from "@/entrypoints/utils/epicClaimStart.ts";
import {
    addCheckoutStep,
    CheckoutTrace,
    describeCheckoutScreen,
    describeCheckoutSteps,
    hostOf,
    startCheckoutTrace,
} from "@/entrypoints/utils/epicCheckoutTrace.ts";
import {describeError} from "@/entrypoints/utils/diagnosticText.ts";
import {EpicPurchaseEnd, finishEpicClaim} from "@/entrypoints/utils/epicClaimEnd.ts";
import {
    buttonLabel,
    checkoutOrderStep,
    findOrderButton,
    FREE_ORDER_LABEL,
    isStillFreeOrder,
    readOrderTotal,
} from "@/entrypoints/utils/epicOrderTotal.ts";
import {checkoutDeadlineAfterClick, readEpicPurchaseDone} from "@/entrypoints/utils/epicPurchaseDone.ts";
import {saveCheckoutCapture} from "@/entrypoints/utils/epicCheckoutCapture.ts";
import {BUILT_IN_EPIC_LABELS} from "@/entrypoints/utils/epicLabels.ts";
import {t} from "@/entrypoints/utils/i18n.ts";
import {
    getRndInteger,
    wait,
    waitForPageLoad,
    realClick,
    findButtonByText,
    countEpicOwnedButtons,
    findDeviceNotSupportedContinue,
    isCaptchaShown,
    sameOriginFrameDocuments
} from "@/entrypoints/utils/helpers.ts";
import {defineContentScript} from "wxt/utils/define-content-script";

// The store page hydrates its buy button client-side, which can take a while
// in a background tab.
const BUY_BUTTON_TIMEOUT_MS = 15_000;
// A page still showing "Loading" (or a gate's spinner) gets longer: a signed-in page loads what the
// account owns before it shows "Get".
const LOADING_TIMEOUT_MS = 45_000;
// Each click on the checkout's buttons adds time (see epicPurchaseDone.ts); its frame can take 40 s
// to show "Add to library".
const CHECKOUT_TIMEOUT_MS = 60_000;
// Also covers Epic's gates and Cloudflare's check, which are left to the user like a captcha.
const CAPTCHA_WAIT_MS = 10 * 60_000;
// How long the order button may show before its total can be read. The
// summary renders with the button, so a total still missing then is a
// checkout this script can't read, and nothing is ordered.
const TOTAL_WAIT_MS = 10_000;
// The EU's "Right of Withdrawal" consent, shown after the order button.
const CONSENT_LABEL = 'i accept';

export default defineContentScript({
    // Both hosts serve Epic's product pages; claim tabs open the API's www.epicgames.com/store/ links.
    matches: ['https://store.epicgames.com/*', 'https://www.epicgames.com/store/*'],
    main(_: any) {
        if (!oncePerPageRun('_myEpicContentScriptInjected')) {
            return;
        }
        // On every Epic page: signing in on the store lifts the background's signed-out pause.
        // Not awaited, so it can't delay or fail a claim.
        void detectAndRecordLoginState(Platforms.Epic);
        // A claim message arriving while a resumed claim runs must not click "Get" a second time.
        // Declared before anything can start a claim.
        let isClaimStarted = false;
        // When Cloudflare's check was first shown, if this page is that check reloading.
        let securityCheckSince: number | null = null;
        const sessionStore = pageSessionStorage();
        onClaimMessage({ claimGames: claimCurrentFreeGame });
        // Cloudflare's security check reloads the tab once passed: this page
        // carries on with the claim the one before it was making.
        const resumedSince = sessionStore ? takeClaimResume(sessionStore, location.href, Date.now()) : null;
        if (resumedSince !== null) {
            console.log('[claimer] Resuming the claim after the security check');
            securityCheckSince = resumedSince;
            void claimCurrentFreeGame();
        }

        // With isClaimOver set, the tab closing doesn't read as the page being left mid-checkout.
        let checkoutTrace: CheckoutTrace | null = null;
        let isClaimOver = false;
        // How many buy buttons said "In Library" before "Get" (an owned
        // add-on's): only one more than that means this game was claimed.
        let ownedAtGet = 0;

        function traceStep(step: string) {
            if (checkoutTrace) checkoutTrace = addCheckoutStep(checkoutTrace, step, Date.now());
        }

        // A checkout that navigates the tab away ends this script with nothing reported. Not while a
        // captcha waits: its warning offers "Try again", and the user may just have closed the tab.
        window.addEventListener('pagehide', () => {
            if (!checkoutTrace || isClaimOver || isCaptchaPending) return;
            traceStep('page left');
            void reportHealth('unfinished', 'healthEpicCheckoutUnfinished', describeCheckoutSteps(checkoutTrace));
        });

        // On a script error the tab still closes: left open, nothing in it would finish the claim.
        async function claimCurrentFreeGame() {
            if (isClaimStarted) return;
            isClaimStarted = true;
            try {
                await runClaim();
            } catch (error: unknown) {
                console.error('[claimer] The claim script failed:', error);
                // An outcome already reported (a claim counted, then the
                // tab failed to close) isn't contradicted.
                const wasOver = isClaimOver;
                isClaimOver = true;
                hideCaptchaNotice();
                if (!wasOver) {
                    const steps = checkoutTrace ? `${describeCheckoutSteps(checkoutTrace)}; ` : '';
                    await reportHealth('unfinished', 'healthEpicCheckoutUnfinished', `${steps}script error: ${describeError(error)}`);
                }
                await closeCurrentTab().catch(() => undefined);
            }
        }

        async function runClaim() {
            await waitForPageLoad();
            await wait(getRndInteger(100, 500));
            const page = await waitForClaimablePage(
                { read: () => readEpicPage(document, BUILT_IN_EPIC_LABELS), wait, now: Date.now, waitForUser },
                { pageMs: BUY_BUTTON_TIMEOUT_MS, loadingMs: LOADING_TIMEOUT_MS },
            );
            if (page.kind === 'signedOut') {
                // "Get" would only lead to Epic's sign-in page, which ends this script. Not marked
                // claimed: the background claims it once Epic shows the session again.
                console.warn('[claimer] Signed out of Epic; not claiming');
                await reportSignedOut();
                await closeCurrentTab();
                return;
            }
            if (page.kind === 'unavailable') {
                // Epic's region gate: no one can pass it from this account,
                // so no banner, no tab brought forward, no warning.
                console.warn('[claimer] Not available in this region or platform; not claiming');
                await reportUnavailable();
                await closeCurrentTab();
                return;
            }
            if (page.kind === 'notFound') {
                // Neither claimed nor unavailable: the background tries it again tomorrow.
                console.warn('[claimer] Epic showed no product page; not claiming');
                await reportNoProductPage();
                await closeCurrentTab();
                return;
            }
            if (page.kind === 'owned') {
                console.log('[claimer] Already in library');
                await markClaimed();
                await reportHealth();
                await closeCurrentTab();
                return;
            }
            if (page.kind === 'priced') {
                // No warning: nothing the user or the extension can do while Epic sells it.
                console.warn(`[claimer] Epic sells this game (${page.label}); not claiming`);
                await reportPriced();
                await closeCurrentTab();
                return;
            }
            if (page.kind !== 'get') {
                // Not marked claimed, so the background retries it tomorrow.
                await reportNoGetButton(page);
                await closeCurrentTab();
                return;
            }
            ownedAtGet = countEpicOwnedButtons(document, BUILT_IN_EPIC_LABELS);
            realClick(page.button);
            reportCheckoutStarted();
            checkoutTrace = addCheckoutStep(startCheckoutTrace(Date.now()), 'Get', Date.now());
            console.log('[claimer] Clicked "Get"; completing claim');

            // The captcha banner goes whatever happens: once the script stops, nothing finishes the claim.
            let purchase: EpicPurchaseEnd;
            try {
                purchase = await completePurchase(CHECKOUT_TIMEOUT_MS);
                if (purchase.kind === 'timeout' && isCaptchaUp()) {
                    // Only the user can pass a captcha, so the tab waits and still completes the order after.
                    purchase = await completePurchase(CAPTCHA_WAIT_MS);
                }
            } finally {
                hideCaptchaNotice();
            }
            isClaimOver = true;
            await finishEpicClaim(purchase, isCaptchaUp(), {
                recordClaimed: async () => {
                    await reportClaimConfirmed({platform: Platforms.Epic});
                    await markClaimed();
                    await reportHealth(undefined, undefined, describeCheckout());
                    console.log('[claimer] Claim completed');
                },
                reportUnfinished: async () => {
                    console.warn('[claimer] Could not complete claim within timeout');
                    logClaimDiagnostics();
                    const seen = describeCheckout();
                    await reportHealth('unfinished', 'healthEpicCheckoutUnfinished', `${seen}; showing: ${describeCheckoutScreen(document)}`);
                },
                reportNotFree: async (total) => {
                    console.warn(`[claimer] Epic's checkout total is ${total}; nothing ordered`);
                    await reportHealth('notFree', 'healthEpicNotFree', describeCheckout());
                    await reportNotFree();
                },
                reportRefused: async () => {
                    console.warn("[claimer] Could not check the checkout's total; nothing ordered");
                    await reportHealth('changed', 'healthEpicOrderUnchecked', `${describeCheckout()}; showing: ${describeCheckoutScreen(document)}`);
                },
                closeTab: closeCurrentTab,
            });
        }

        function describeCheckout(): string {
            if (!checkoutTrace) return 'no steps';
            const seconds = Math.round((Date.now() - checkoutTrace.start) / 1000);
            return `${describeCheckoutSteps(checkoutTrace)}; ${seconds}s in all`;
        }

        // Unreadable storage just means the usual report.
        async function isIosGiveawayPage(): Promise<boolean> {
            try {
                return isEpicIosGiveaway(location.href, (await getStorageItem<FreeGame[]>('epicGames')) ?? []);
            } catch (e) {
                console.warn('[claimer] Could not read the listed Epic games:', e);
                return false;
            }
        }

        // Only the user can pass an Epic gate or Cloudflare's check; the claim goes on once "Get" or
        // "In Library" shows. Cloudflare's check reloads the page once passed, hence the resume mark.
        async function waitForUser(check: EpicUserCheck): Promise<EpicPageState> {
            const seen = describeEpicPage(check, document);
            console.warn(`[claimer] Epic wants the user first: ${seen}`);
            // A check reloading itself keeps its first announcement and wait, so it can't hold the tab for good.
            const isRepeat = check.kind === 'securityCheck' && securityCheckSince !== null;
            const since = isRepeat ? securityCheckSince! : Date.now();
            if (check.kind === 'securityCheck' && sessionStore) markClaimResume(sessionStore, location.href, since);
            const notice = showNotice(t('epicActionNotice'), `⚠ ${t('healthAction')}: `);
            if (!isRepeat) {
                await reportHealth('action', check.kind === 'gate' ? 'healthEpicGate' : 'healthEpicSecurityCheck', seen);
                await requestTabToFront();
            }
            try {
                const deadline = since + CAPTCHA_WAIT_MS;
                let state: EpicPageState = check;
                while (Date.now() < deadline) {
                    await wait(1000);
                    state = readEpicPage(document, BUILT_IN_EPIC_LABELS);
                    // Signed out or the region gate too: then nothing on this
                    // page is the user's to pass.
                    if (state.kind === 'get' || state.kind === 'owned' || state.kind === 'signedOut' || state.kind === 'unavailable'
                        || state.kind === 'notFound') return state;
                }
                return state;
            } finally {
                notice?.remove();
            }
        }

        // A check the user left was reported when it showed, and an iOS giveaway has no "Get" outside the EU.
        async function reportNoGetButton(page: EpicPageState) {
            if (isEpicUserCheck(page)) {
                console.warn('[claimer] The user did not get past Epic\'s check; closing the tab ("Try again" in the popup reopens it)');
                return;
            }
            if (await isIosGiveawayPage()) {
                console.warn('[claimer] No "Get" on an iOS giveaway: iOS is EU-only, so likely not claimable on this account');
                return;
            }
            const seen = describeEpicPage(page, document);
            console.warn(`[claimer] No "Get" button on this page (${seen}); it may have changed`);
            logClaimDiagnostics();
            await reportHealth('changed', 'healthEpicGetButtonMissing', seen);
        }

        // No problem means the claim worked; detailKey is translated when the popup shows it.
        // Never throws: the tab must still close after it.
        async function reportHealth(problem?: HealthProblem, detailKey?: HealthDetailKey, note?: string) {
            try {
                await browser.runtime.sendMessage({
                    target: 'background',
                    action: 'reportHealth',
                    data: { platform: Platforms.Epic, problem, detailKey, note },
                });
            } catch (error: unknown) {
                console.error('[claimer] Could not report the claim outcome:', error);
            }
        }

        // Never throws: the tab must still close after it.
        async function reportSignedOut() {
            try {
                await browser.runtime.sendMessage({ target: 'background', action: 'epicClaimSignedOut' });
            } catch (error: unknown) {
                console.error('[claimer] Could not report the signed-out store:', error);
            }
        }

        // The background pauses before the next claim tab only after one that
        // got this far. Not awaited, and never throws: the checkout goes on.
        function reportCheckoutStarted() {
            browser.runtime.sendMessage({ target: 'background', action: 'epicCheckoutStarted' }).catch((error: unknown) => {
                console.error('[claimer] Could not report the checkout:', error);
            });
        }

        // For the activity log only. Never throws: the tab must still close after it.
        async function reportNoProductPage() {
            try {
                await browser.runtime.sendMessage({ target: 'background', action: 'epicClaimNoProductPage' });
            } catch (error: unknown) {
                console.error('[claimer] Could not report the missing product page:', error);
            }
        }

        // Never throws: the tab must still close after it.
        async function reportNotFree() {
            try {
                await browser.runtime.sendMessage({ target: 'background', action: 'epicClaimNotFree' });
            } catch (error: unknown) {
                console.error('[claimer] Could not report the priced order:', error);
            }
        }

        // Never throws: the tab must still close after it.
        async function reportPriced() {
            try {
                await browser.runtime.sendMessage({ target: 'background', action: 'epicClaimPriced' });
            } catch (error: unknown) {
                console.error('[claimer] Could not report the priced game:', error);
            }
        }

        // Never throws: the tab must still close after it.
        async function reportUnavailable() {
            try {
                await browser.runtime.sendMessage({ target: 'background', action: 'epicClaimUnavailable' });
            } catch (error: unknown) {
                console.error('[claimer] Could not report the region gate:', error);
            }
        }

        // Never throws: the claim carries on either way.
        async function requestTabToFront() {
            try {
                await browser.runtime.sendMessage({ target: 'background', action: 'bringTabToFront' });
            } catch (error: unknown) {
                console.error('[claimer] Could not bring the tab forward:', error);
            }
        }

        function showNotice(message: string, titlePrefix: string): CaptchaNotice | null {
            try {
                return showCaptchaNotice(document, message, titlePrefix);
            } catch (error: unknown) {
                console.error('[claimer] Could not show the notice:', error);
                return null;
            }
        }

        // Reading sessionStorage throws where the page blocks storage.
        function pageSessionStorage(): Storage | null {
            try {
                return window.sessionStorage;
            } catch {
                return null;
            }
        }

        // The background records the game from this tab's address. A lost message only costs a retry,
        // whose tab then finds the game "In Library".
        async function markClaimed() {
            try {
                await browser.runtime.sendMessage({ target: 'background', action: 'epicClaimed' });
            } catch (error: unknown) {
                console.error('[claimer] Could not record the claim:', error);
            }
        }

        // Epic's purchase flow renders partly in the top document and partly in a same-origin checkout
        // iframe inside a dialog, so search them all.
        function getSearchRoots(): Document[] {
            return [...sameOriginFrameDocuments(document), document];
        }

        // Set while a captcha waits for the user, across completePurchase
        // calls, so each one is announced once.
        let isCaptchaPending = false;
        // Set once "Add to library" was clicked on a free total: the consent after it belongs to that order.
        let isOrderFree = false;
        let captchaNotice: CaptchaNotice | null = null;

        function hideCaptchaNotice() {
            captchaNotice?.remove();
            captchaNotice = null;
        }

        // Only the user can pass a captcha, so its tab comes forward and the popup says so.
        async function announceCaptcha() {
            console.warn('[claimer] Epic wants a captcha solved; waiting for the user');
            traceStep('captcha');
            captchaNotice = showNotice(t('captchaNotice'), `⚠ ${t('captchaTabTitle')}: `);
            await reportHealth('captcha', 'healthEpicCaptcha');
            await requestTabToFront();
        }

        function isCaptchaUp(): boolean {
            return getSearchRoots().some((root) => isCaptchaShown(root));
        }

        // After "Get" Epic shows a variable chain of dialogs, matched by text (hashed classes; tabs open in
        // en-US). "Add to library" is clicked only on a free total, read again right before the click (see
        // epicOrderTotal.ts); a paid order's button ("Place Order", "Pay Now") never is, and ends the claim,
        // after "Add to library" too. EU accounts then get "I accept" (Right of Withdrawal); without it the
        // order never completes.
        async function completePurchase(timeoutMs: number): Promise<EpicPurchaseEnd> {
            let deadline = Date.now() + timeoutMs;
            // Each label is clicked at most once: Epic keeps the button in the DOM through the modal
            // transition, and a second click mid-transition cancels the purchase.
            const clickedLabels = new Set<string>();
            // When the order button first showed without a readable total.
            let unreadSince: number | null = null;

            while (Date.now() < deadline) {
                const roots = getSearchRoots();

                const done = readEpicPurchaseDone(document, roots, ownedAtGet);
                if (done) {
                    traceStep(done);
                    return { kind: 'done' };
                }

                // Click nothing under a captcha. Once it's gone Epic may move on by itself or want the
                // interrupted step again: give it a moment, then allow the labels once more.
                if (roots.some((root) => isCaptchaShown(root))) {
                    if (!isCaptchaPending) {
                        isCaptchaPending = true;
                        await announceCaptcha();
                    }
                    await wait(1000);
                    continue;
                }
                if (isCaptchaPending) {
                    isCaptchaPending = false;
                    traceStep('captcha passed');
                    hideCaptchaNotice();
                    clickedLabels.clear();
                    await wait(3000);
                    continue;
                }

                // Safe to dismiss again: its Continue button vanishes once clicked.
                const dismiss = findDeviceNotSupported(roots);
                if (dismiss) {
                    console.log('[claimer] Dismissing "Device not supported" modal');
                    traceStep('Device not supported');
                    await wait(getRndInteger(200, 400)); // let the modal settle before clicking
                    realClick(dismiss);
                    await wait(getRndInteger(300, 600));
                    continue;
                }

                // After "Add to library" its button stays through the dialog's transition, so only a
                // paid order's button counts then: one showing up still ends the claim.
                const order = findOrderButton(roots);
                const orderLabel = order ? buttonLabel(order) : '';
                if (order && !(orderLabel === FREE_ORDER_LABEL && clickedLabels.has(FREE_ORDER_LABEL))) {
                    const label = (order.textContent ?? '').trim();
                    const reading = readOrderTotal(order.ownerDocument);
                    const step = checkoutOrderStep(orderLabel, reading.total);
                    // Real checkouts for the reader's tests; the production build drops this code.
                    if (import.meta.env.MODE === 'capture' && step !== 'wait') await saveCheckoutCapture(order.ownerDocument, reading);
                    // Stops before ordering, so the production build's live claim still has the game to claim.
                    if (import.meta.env.MODE === 'capture' && step === 'click') {
                        traceStep('captured, not ordered');
                        return { kind: 'refused' };
                    }
                    if (step === 'notFree') {
                        traceStep(`total ${reading.text}`);
                        return { kind: 'notFree', total: reading.text };
                    }
                    if (step === 'refuse') {
                        traceStep(`"${label}" not clicked`);
                        return { kind: 'refused' };
                    }
                    if (step === 'wait') {
                        unreadSince ??= Date.now();
                        if (Date.now() - unreadSince >= TOTAL_WAIT_MS) {
                            traceStep('no total');
                            if (import.meta.env.MODE === 'capture') await saveCheckoutCapture(order.ownerDocument, reading);
                            return { kind: 'refused' };
                        }
                        await wait(250);
                        continue;
                    }
                    if (await clickOnce(order, FREE_ORDER_LABEL, clickedLabels, () => isStillFreeOrder(getSearchRoots(), order))) {
                        isOrderFree = true;
                        deadline = checkoutDeadlineAfterClick(deadline, Date.now());
                    }
                    continue;
                }

                const consent = isOrderFree && !clickedLabels.has(CONSENT_LABEL)
                    ? findConfirmButton(roots, [CONSENT_LABEL])
                    : null;
                if (consent) {
                    await clickOnce(consent, CONSENT_LABEL, clickedLabels);
                    deadline = checkoutDeadlineAfterClick(deadline, Date.now());
                    continue;
                }

                await wait(250);
            }
            return { kind: 'timeout' };
        }

        // isStillSafe is asked once the modal has settled, right before the click.
        async function clickOnce(button: HTMLButtonElement, label: string, clickedLabels: Set<string>,
                                 isStillSafe: () => boolean = () => true): Promise<boolean> {
            await wait(getRndInteger(200, 400)); // let the modal settle before clicking
            if (!isStillSafe()) return false;
            clickedLabels.add(label);
            console.log(`[claimer] Clicking: "${button.textContent?.trim()}"`);
            traceStep(button.textContent?.trim() || label);
            realClick(button);
            await wait(getRndInteger(800, 1200)); // let the modal transition finish before re-scanning
            return true;
        }

        function findDeviceNotSupported(roots: Document[]): HTMLButtonElement | null {
            for (const root of roots) {
                const button = findDeviceNotSupportedContinue(root, BUILT_IN_EPIC_LABELS);
                if (button && !button.disabled) return button;
            }
            return null;
        }

        function findConfirmButton(roots: Document[], labels: string[]): HTMLButtonElement | null {
            for (const root of roots) {
                for (const label of labels) {
                    const button = findButtonByText(root, label);
                    if (button && !button.disabled) return button;
                }
            }
            return null;
        }

        // Shows where a modal lives when the watcher can't reach it, such as a cross-origin purchase iframe.
        function logClaimDiagnostics() {
            const iframes: Array<Record<string, unknown>> = [];
            document.querySelectorAll('iframe').forEach((f) => {
                let access = 'null (likely cross-origin)';
                let innerDialogs = -1;
                let innerHasText = false;
                try {
                    const d = f.contentDocument || f.contentWindow?.document;
                    if (d) {
                        access = 'same-origin';
                        innerDialogs = d.querySelectorAll('[role="dialog"]').length;
                        innerHasText = /device not supported|not compatible/i.test(d.body?.innerText ?? '');
                    }
                } catch {
                    access = 'cross-origin (blocked)';
                }
                iframes.push({ id: f.id, host: hostOf(f.src), access, innerDialogs, innerHasText });
            });
            console.log('[claimer][diag]', JSON.stringify({
                isTopFrame: window.top === window,
                host: hostOf(location.href),
                dialogsInThisDoc: document.querySelectorAll('[role="dialog"]').length,
                thisDocHasNotSupportedText: /device not supported|not compatible/i.test(document.body?.innerText ?? ''),
                iframes,
            }, null, 2));
        }
    },
});