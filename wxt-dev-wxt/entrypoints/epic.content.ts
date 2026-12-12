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
    startCheckoutTrace,
} from "@/entrypoints/utils/epicCheckoutTrace.ts";
import {describeError} from "@/entrypoints/utils/diagnosticText.ts";
import {EpicPacingOutcome} from "@/entrypoints/utils/claimPacing.ts";
import {describeEpicRateLimit, isEpicRateLimited, isEpicRateLimitedInRoots} from "@/entrypoints/utils/epicRateLimit.ts";
import {finishEpicClaim} from "@/entrypoints/utils/epicClaimEnd.ts";
import {checkoutDeadlineAfterClick, readEpicPurchaseDone} from "@/entrypoints/utils/epicPurchaseDone.ts";
import {t} from "@/entrypoints/utils/i18n.ts";
import {
    getRndInteger,
    wait,
    waitForPageLoad,
    incrementCounter,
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
// A page still saying so ("Loading", a gate's spinner) gets longer: a
// signed-in page loads what the account owns before it shows "Get".
const LOADING_TIMEOUT_MS = 45_000;
// How long the checkout gets after "Get" before the claim counts as
// unfinished; each click on its buttons adds time (see epicPurchaseDone.ts).
// Its frame has taken up to 40 s to show "Add to library".
const CHECKOUT_TIMEOUT_MS = 60_000;
// How long a captcha, age gate or security check left for the user is
// watched before the script gives up on finishing the order itself.
const CAPTCHA_WAIT_MS = 10 * 60_000;

export default defineContentScript({
    // Must cover both hosts Epic uses for product pages: the store homepage/scrape
    // path (store.epicgames.com) AND the canonical product links that the API-based
    // claim opens (www.epicgames.com/store/...). Missing the www host meant the
    // content script was never injected on claim pages → "Receiving end does not exist".
    matches: ['https://store.epicgames.com/*', 'https://www.epicgames.com/store/*'],
    main(_: any) {
        if (!oncePerPageRun('_myEpicContentScriptInjected')) {
            return;
        }
        // On every Epic page, not just the extension's own tabs: signing in on
        // the store is what lifts the background's "signed out" pause on
        // claiming. Never awaited here, so it can't delay (or fail) a claim.
        void detectAndRecordLoginState(Platforms.Epic);
        // No getFreeGames here: the background lists Epic's games from its
        // API, and the store-page scrape it once fell back to lost its
        // selectors in Epic's 2026 redesign.
        // One claim per page: a claim message arriving while a resumed claim
        // runs must not click "Get" a second time. Declared before anything
        // can start a claim.
        let isClaimStarted = false;
        // When Cloudflare's check was first handed to the user, if this page
        // is that check reloading (see claimResume.ts).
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

        // What the claim did after clicking "Get" (see epicCheckoutTrace.ts),
        // reported with its outcome; and whether that outcome is in, so the
        // tab closing doesn't read as the page being left mid-checkout.
        let checkoutTrace: CheckoutTrace | null = null;
        let isClaimOver = false;
        // How many buy buttons said "In Library" before "Get" (an owned
        // add-on's): only one more than that means this game was claimed.
        let ownedAtGet = 0;
        let rateLimitedDuringCheckout = false;

        async function reportPacingOutcome(outcome: EpicPacingOutcome) {
            try {
                await browser.runtime.sendMessage({ target: 'background', action: 'epicPacingOutcome', data: { outcome } });
            } catch (error: unknown) {
                console.warn('[claimer] Could not report pacing outcome:', error);
            }
        }

        async function handleRateLimit() {
            console.warn('[claimer] Epic rate limit detected; stopping and entering cooldown');
            isClaimOver = true;
            await reportPacingOutcome('rateLimited');
            await reportHealth('unfinished', 'healthEpicCheckoutUnfinished', describeEpicRateLimit(document));
            await closeCurrentTab();
        }

        function traceStep(step: string) {
            if (checkoutTrace) checkoutTrace = addCheckoutStep(checkoutTrace, step, Date.now());
        }

        // A checkout that navigates the tab away (to a sign-in page, say) ends
        // this script with nothing reported. Sent as the page goes; best effort.
        // Not while a captcha waits: its warning is the one that offers "Try
        // again", and the user may just have closed the tab.
        window.addEventListener('pagehide', () => {
            if (!checkoutTrace || isClaimOver || isCaptchaPending) return;
            traceStep('page left');
            void reportHealth('unfinished', 'healthEpicCheckoutUnfinished', describeCheckoutSteps(checkoutTrace));
        });

        // A script error mid-claim is reported, and the tab still closes:
        // left open, nothing in it would finish the claim.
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
            if (isEpicRateLimited(document)) {
                await handleRateLimit();
                return;
            }
            const page = await waitForClaimablePage(
                { read: () => readEpicPage(document), wait, now: Date.now, waitForUser },
                { pageMs: BUY_BUTTON_TIMEOUT_MS, loadingMs: LOADING_TIMEOUT_MS },
            );
            if (page.kind === 'signedOut') {
                // "Get" would only lead to Epic's sign-in page, which ends this
                // script (see epicPageState.ts). Not marked claimed: the
                // background claims it once Epic shows the session again.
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
            if (page.kind === 'owned') {
                console.log('[claimer] Already in library');
                await markClaimed();
                await reportHealth();
                await closeCurrentTab();
                return;
            }
            if (page.kind !== 'get') {
                if (isEpicRateLimited(document)) {
                    await handleRateLimit();
                    return;
                }
                // Not marked claimed, so the background retries it tomorrow.
                await reportNoGetButton(page);
                await closeCurrentTab();
                return;
            }
            ownedAtGet = countEpicOwnedButtons(document);
            realClick(page.button);
            checkoutTrace = addCheckoutStep(startCheckoutTrace(Date.now()), 'Get', Date.now());
            console.log('[claimer] Clicked "Get"; completing claim');

            // Whatever happens below, the captcha banner and title mark go:
            // once the script stops, nothing would finish the claim "by itself".
            let claimed: boolean;
            try {
                claimed = await completePurchase(CHECKOUT_TIMEOUT_MS);
                if (!claimed && isCaptchaUp()) {
                    // Only the user can pass this (see announceCaptcha), so the tab
                    // waits for them, as GOG's redeem page does, and the order is
                    // still completed and counted once they have.
                    claimed = await completePurchase(CAPTCHA_WAIT_MS);
                }
            } finally {
                hideCaptchaNotice();
            }
            // The tab closes whatever the outcome (see epicClaimEnd.ts).
            if (rateLimitedDuringCheckout) {
                await handleRateLimit();
                return;
            }
            isClaimOver = true;
            await finishEpicClaim(claimed, isCaptchaUp(), {
                recordClaimed: async () => {
                    await incrementCounter();
                    await markClaimed();
                    await reportPacingOutcome('claimed');
                    await reportHealth(undefined, undefined, describeCheckout());
                    console.log('[claimer] Claim completed');
                },
                reportUnfinished: async () => {
                    console.warn('[claimer] Could not complete claim within timeout');
                    logClaimDiagnostics();
                    const seen = describeCheckout();
                    await reportHealth('unfinished', 'healthEpicCheckoutUnfinished', `${seen}; showing: ${describeCheckoutScreen(document)}`);
                },
                closeTab: closeCurrentTab,
            });
        }

        // The checkout's steps, and how long it took in all.
        function describeCheckout(): string {
            if (!checkoutTrace) return 'no steps';
            const seconds = Math.round((Date.now() - checkoutTrace.start) / 1000);
            return `${describeCheckoutSteps(checkoutTrace)}; ${seconds}s in all`;
        }

        // See isEpicIosGiveaway. Never throws: unreadable storage just means
        // the usual report.
        async function isIosGiveawayPage(): Promise<boolean> {
            try {
                return isEpicIosGiveaway(location.href, (await getStorageItem<FreeGame[]>('epicGames')) ?? []);
            } catch (e) {
                console.warn('[claimer] Could not read the listed Epic games:', e);
                return false;
            }
        }

        // An Epic gate (their date of birth, an age check) or Cloudflare's
        // check: only the user can pass it. It's brought to them as a captcha
        // is, and the claim goes on once "Get" (or "In Library") shows. Gives
        // up after CAPTCHA_WAIT_MS; the "action" warning then offers "Try
        // again". Cloudflare's reloads the page once passed, hence the mark.
        async function waitForUser(check: EpicUserCheck): Promise<EpicPageState> {
            const seen = describeEpicPage(check, document);
            console.warn(`[claimer] Epic wants the user first: ${seen}`);
            // Cloudflare's check again after a reload: it was announced, and its
            // wait runs on from then, so a check reloading itself can't hold
            // the tab (and keep pulling it forward) for good.
            const isRepeat = check.kind === 'securityCheck' && securityCheckSince !== null;
            const since = isRepeat ? securityCheckSince! : Date.now();
            if (check.kind === 'securityCheck' && sessionStore) markClaimResume(sessionStore, location.href, since);
            const notice = showNotice(t('epicActionNotice'), `⚠ ${t('healthAction')} · `);
            if (!isRepeat) {
                await reportHealth('action', check.kind === 'gate' ? 'healthEpicGate' : 'healthEpicSecurityCheck', seen);
                await requestTabToFront();
            }
            try {
                const deadline = since + CAPTCHA_WAIT_MS;
                let state: EpicPageState = check;
                while (Date.now() < deadline) {
                    await wait(1000);
                    state = readEpicPage(document);
                    // Signed out or the region gate too: then nothing on this
                    // page is the user's to pass.
                    if (state.kind === 'get' || state.kind === 'owned' || state.kind === 'signedOut' || state.kind === 'unavailable') return state;
                }
                return state;
            } finally {
                notice?.remove();
            }
        }

        // Anything but "Get" or "In Library" in the end. A check the user left
        // was reported when it showed, and an iOS giveaway is expected to have
        // no "Get" outside the EU; anything else is reported with what the
        // page showed, for a problem report to tell why.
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

        // For the popup's health status (see health.ts); no problem means the
        // claim worked. The explanation goes as a message key, translated when
        // the popup shows it, and a note on what the page showed goes with it
        // for problem reports. Never throws: the tab must still close after it.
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

        // See the background's epicClaimSignedOut. Never throws: the tab must
        // still close after it.
        async function reportSignedOut() {
            try {
                await browser.runtime.sendMessage({ target: 'background', action: 'epicClaimSignedOut' });
            } catch (error: unknown) {
                console.error('[claimer] Could not report the signed-out store:', error);
            }
        }

        // See the background's epicClaimUnavailable. Never throws: the tab
        // must still close after it.
        async function reportUnavailable() {
            try {
                await browser.runtime.sendMessage({ target: 'background', action: 'epicClaimUnavailable' });
            } catch (error: unknown) {
                console.error('[claimer] Could not report the region gate:', error);
            }
        }

        // Selects this tab and flags its window (see the background's
        // bringTabToFront). Never throws: the claim carries on either way.
        async function requestTabToFront() {
            try {
                await browser.runtime.sendMessage({ target: 'background', action: 'bringTabToFront' });
            } catch (error: unknown) {
                console.error('[claimer] Could not bring the tab forward:', error);
            }
        }

        // The banner and tab-title mark (see captchaNotice.ts). Never throws.
        function showNotice(message: string, titlePrefix: string): CaptchaNotice | null {
            try {
                return showCaptchaNotice(document, message, titlePrefix);
            } catch (error: unknown) {
                console.error('[claimer] Could not show the notice:', error);
                return null;
            }
        }

        // The page's per-tab storage, which a page can block.
        function pageSessionStorage(): Storage | null {
            try {
                return window.sessionStorage;
            } catch {
                return null;
            }
        }

        // Tells the background to stop retrying this game (see
        // EPIC_CLAIMED_KEY), which records it from this tab's address. A lost
        // message only costs a retry, whose tab then finds the game "In Library".
        // Never throws: the tab must still close after it.
        async function markClaimed() {
            try {
                await browser.runtime.sendMessage({ target: 'background', action: 'epicClaimed' });
            } catch (error: unknown) {
                console.error('[claimer] Could not record the claim:', error);
            }
        }

        // The purchase flow renders partly in the top document and partly in
        // a same-origin checkout iframe (confirmed live, Oct 2026: inside a
        // dialog, no longer under #webPurchaseContainer), so search them all.
        function getSearchRoots(): Document[] {
            return [...sameOriginFrameDocuments(document), document];
        }

        // Set while a captcha waits for the user, across completePurchase
        // calls, so each one is announced once.
        let isCaptchaPending = false;
        // The banner and tab-title mark shown meanwhile (see captchaNotice.ts).
        let captchaNotice: CaptchaNotice | null = null;

        function hideCaptchaNotice() {
            captchaNotice?.remove();
            captchaNotice = null;
        }

        // Only the user can pass a captcha: select its tab and flag the
        // browser window (see the background's bringTabToFront), and say so in
        // the popup. Never throws: the claim carries on either way.
        async function announceCaptcha() {
            console.warn('[claimer] Epic wants a captcha solved; waiting for the user');
            traceStep('captcha');
            captchaNotice = showNotice(t('captchaNotice'), `⚠ ${t('captchaTabTitle')} · `);
            await reportPacingOutcome('captcha');
            await reportHealth('captcha', 'healthEpicCaptcha');
            await requestTabToFront();
        }

        function isCaptchaUp(): boolean {
            return getSearchRoots().some((root) => isCaptchaShown(root));
        }

        // Drive the free-game claim to completion after "Get" is clicked by
        // resolving whatever modal is in front of us each pass, until Epic
        // shows the order is done (see epicPurchaseDone.ts). Epic shows a
        // variable chain of blocking dialogs; the flow is NOT done just
        // because we clicked the confirmation button:
        //  - "Device not supported": platform-restriction modal → "Continue"
        //  - "Add to library" / "Place Order": the free-purchase confirmation
        //  - "I accept": the EU "Right of Withdrawal" consent shown AFTER the
        //    confirmation for accounts in the EU (e.g. AT/DE). Without it the
        //    order never completes and the flow hangs.
        // All matched by text since Epic's hashed classes churn; locale is
        // forced to en-US upstream so these English labels always apply.
        async function completePurchase(timeoutMs: number): Promise<boolean> {
            // Checked in priority order so a newly-shown blocking consent
            // ("I accept") wins over re-clicking an already-handled button.
            const CONFIRM_LABELS = ['i accept', 'add to library', 'place order'];
            let deadline = Date.now() + timeoutMs;
            // Each confirmation/consent label is clicked at most once: Epic keeps
            // the button in the DOM through the modal transition, so re-clicking
            // it mid-transition cancels the purchase and wedges the flow. One
            // click + a generous wait is what actually advances it.
            const clickedLabels = new Set<string>();

            while (Date.now() < deadline) {
                const roots = getSearchRoots();

                // Done once Epic shows so, in any reachable frame.
                const done = readEpicPurchaseDone(document, roots, ownedAtGet);
                if (done) {
                    traceStep(done);
                    return true;
                }

                if (isEpicRateLimitedInRoots(roots)) {
                    traceStep('rate limited');
                    rateLimitedDuringCheckout = true;
                    return false;
                }

                // A captcha blocks whatever is under it, so click nothing while
                // it's up, and bring it to the user as soon as it shows. Once
                // it's gone, Epic may move on by itself or want the interrupted
                // step again: give it a moment, then let the confirmation
                // labels be clicked once more.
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

                // Device-not-supported takes precedence; safe to re-dismiss since
                // its Continue button vanishes once clicked.
                const dismiss = findDeviceNotSupported(roots);
                if (dismiss) {
                    console.log('[claimer] Dismissing "Device not supported" modal');
                    traceStep('Device not supported');
                    await wait(getRndInteger(200, 400)); // let the modal settle before clicking
                    realClick(dismiss);
                    await wait(getRndInteger(300, 600));
                    continue;
                }

                // Confirmation/consent: only try labels we haven't already clicked.
                const pending = CONFIRM_LABELS.filter((label) => !clickedLabels.has(label));
                const confirm = findConfirmButton(roots, pending);
                if (confirm) {
                    const label = (confirm.textContent ?? '').trim().toLowerCase();
                    clickedLabels.add(label);
                    console.log(`[claimer] Clicking: "${confirm.textContent?.trim()}"`);
                    traceStep(confirm.textContent?.trim() || label);
                    await wait(getRndInteger(200, 400)); // let the modal settle before clicking
                    realClick(confirm);
                    deadline = checkoutDeadlineAfterClick(deadline, Date.now());
                    await wait(getRndInteger(800, 1200)); // let the modal transition finish before re-scanning
                    continue;
                }

                await wait(250);
            }
            return false;
        }

        function findDeviceNotSupported(roots: Document[]): HTMLButtonElement | null {
            for (const root of roots) {
                const button = findDeviceNotSupportedContinue(root);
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

        // Diagnostic: dump the frame/iframe/modal picture so we can see WHERE the
        // modal actually lives when the watcher can't reach it (e.g. a cross-origin
        // purchase iframe our content script can't read or inject into).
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
                iframes.push({ id: f.id, src: f.src, access, innerDialogs, innerHasText });
            });
            console.log('[claimer][diag]', JSON.stringify({
                isTopFrame: window.top === window,
                href: location.href,
                dialogsInThisDoc: document.querySelectorAll('[role="dialog"]').length,
                thisDocHasNotSupportedText: /device not supported|not compatible/i.test(document.body?.innerText ?? ''),
                iframes,
            }, null, 2));
        }
    },
});