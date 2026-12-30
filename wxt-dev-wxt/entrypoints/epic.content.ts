import { isDeadEnd, saysFreeGameLimit, saysUnavailableInRegion } from "@/entrypoints/utils/epicCheckoutMessage.ts";
import {reportClaimConfirmed} from "@/entrypoints/utils/claimReport.ts";
import { browser } from 'wxt/browser';
import {getStorageItem} from "@/entrypoints/hooks/useStorage.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import { oncePerPageRun } from "@/entrypoints/utils/oncePerPageRun";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {closeCurrentTab, onClaimMessage} from "@/entrypoints/utils/contentMessaging.ts";
import {epicClaimGeneration, epicHeaderAccount} from "@/entrypoints/utils/epicClaimSession.ts";
import {detectLoginState} from "@/entrypoints/utils/loginState.ts";
import {isEpicIosGiveaway} from "@/entrypoints/utils/epicGames.ts";
import {HealthDetailKey, HealthProblem} from "@/entrypoints/utils/health.ts";
import {CaptchaNotice, showCaptchaNotice} from "@/entrypoints/utils/captchaNotice.ts";
import {markButtonReload, markClaimResume, takeButtonReload, takeClaimResume} from "@/entrypoints/utils/claimResume.ts";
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
    describeCheckoutNote,
    describeCheckoutScreen,
    describeCheckoutSteps,
    describeClaimLabels,
    firstPathSegment,
    hostOf,
    startCheckoutTrace,
    withoutPrice,
} from "@/entrypoints/utils/epicCheckoutTrace.ts";
import {describeError} from "@/entrypoints/utils/diagnosticText.ts";
import {
    EpicPurchaseEnd,
    finishEpicClaim,
    orderAfterClick,
    purchaseEndAtDeadline,
} from "@/entrypoints/utils/epicClaimEnd.ts";
import {
    checkoutDocuments,
    isCheckoutDrawn,
    isCheckoutPath,
    isStillFreeOrder,
    OrderReading,
    readOrder
} from "@/entrypoints/utils/epicOrderTotal.ts";
import {checkoutDeadlineAfterClick, readEpicPurchaseDone} from "@/entrypoints/utils/epicPurchaseDone.ts";
import {saveCheckoutCapture} from "@/entrypoints/utils/epicCheckoutCapture.ts";
import {BUILT_IN_EPIC_LABELS, EpicLabels, hasLabel} from "@/entrypoints/utils/epicLabels.ts";
import {withCheckoutLabels} from "@/entrypoints/utils/epicPageLabels.ts";
import {CHECKOUT_TURN_MAX_WAIT_MS, CHECKOUT_TURN_POLL_MAX_MS, GATE_HEARTBEAT_MS} from "@/entrypoints/utils/claimPacing.ts";
import {t} from "@/entrypoints/utils/i18n.ts";
import {
    getRndInteger,
    wait,
    waitForPageLoad,
    realClick,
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
// Each click on the checkout's buttons adds time (see epicPurchaseDone.ts). Firefox and Edge slow a background
// tab's checkout: "Add to library" took 37 and 56 s there, and some never showed in 61 s (#386).
const CHECKOUT_TIMEOUT_MS = 120_000;
// A hidden tab still without a finished claim this long after "Get" is selected in its window, which lets
// the browser run its checkout at full speed. Chrome's background tabs finish in 5 to 16 s.
const CHECKOUT_STALL_MS = 30_000;
// Also covers Epic's gates and Cloudflare's check, which are left to the user like a captcha.
const CAPTCHA_WAIT_MS = 10 * 60_000;
// One gate tab is shown at a time, so a gate's wait starts once its tab is visible, within this cap.
const GATE_MAX_WAIT_MS = 30 * 60_000;
const FREE_ORDER_STEP = 'free order';
const CONSENT_STEP = 'consent';
const RELOAD_NOTE = 'after a reload';
const RELOAD_MISSED_NOTE = 'reload did not happen';
// A reload ends this script, so one still running this long after asking for it saw no reload.
const RELOAD_TIMEOUT_MS = 30_000;

type OrderStep = 'none' | 'tried' | 'clicked' | 'refused';

export default defineContentScript({
    // Both hosts serve Epic's product pages; claim tabs open the API's www.epicgames.com/store/ links.
    matches: ['https://store.epicgames.com/*', 'https://www.epicgames.com/store/*'],
    main(_: any) {
        if (!oncePerPageRun('_myEpicContentScriptInjected')) {
            return;
        }
        // On every Epic page: signing in on the store lifts the background's signed-out pause.
        // Not awaited, so it can't delay or fail a claim.
        // Capture the generation when this document starts, not when its checkout eventually finishes.
        let pageGeneration: number | null = null;
        let claimGeneration = epicClaimGeneration().then((value) => pageGeneration = value).catch(() => null);
        void detectLoginState(Platforms.Epic).then((signedIn) => {
            if (signedIn === null) return;
            claimGeneration = claimGeneration.then(async (generation) => {
                if (generation === null) return null;
                const account = signedIn ? await epicHeaderAccount(document).catch(() => null) : null;
                const seen = await browser.runtime.sendMessage({ target: 'background', action: 'epicAccountSeen', data: { generation, signedIn, account } });
                return pageGeneration = typeof seen === 'number' ? seen : null;
            }).catch(() => null);
        }).catch((e: unknown) => console.error('[loginState] Epic detection failed:', e));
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
        // Set when the page before this one had no buy button: reloaded once, never again.
        const isReloadedForButton = sessionStore !== null && takeButtonReload(sessionStore, location.href, Date.now());
        if (resumedSince !== null) {
            console.log('[claimer] Resuming the claim after the security check');
            securityCheckSince = resumedSince;
        }
        if (isReloadedForButton) console.log('[claimer] Resuming the claim after reloading for the buy button');
        if (resumedSince !== null || isReloadedForButton) void claimCurrentFreeGame();

        // With isClaimOver set, the tab closing doesn't read as the page being left mid-checkout.
        let checkoutTrace: CheckoutTrace | null = null;
        let isClaimOver = false;
        // How many buy buttons said "In Library" before "Get" (an owned
        // add-on's): only one more than that means this game was claimed.
        let ownedAtGet = 0;
        const labels: EpicLabels = BUILT_IN_EPIC_LABELS;

        function traceStep(step: string) {
            if (checkoutTrace) checkoutTrace = addCheckoutStep(checkoutTrace, step, Date.now());
        }

        // A checkout that navigates the tab away ends this script with nothing reported. Not while a
        // captcha waits: its warning offers "Try again", and the user may just have closed the tab.
        // Only the background sees where the tab went: Epic's sign-in page means signed out.
        window.addEventListener('pagehide', () => {
            if (!checkoutTrace || isClaimOver || isCaptchaPending) return;
            traceStep('page left');
            void reportPageLeft(withReloadNote(describeCheckoutSteps(checkoutTrace)));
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
                    const steps = withReloadNote(checkoutTrace ? describeCheckoutSteps(checkoutTrace) : '');
                    await reportHealth('unfinished', 'healthEpicCheckoutUnfinished', `${steps ? `${steps}; ` : ''}script error: ${describeError(error)}`);
                }
                await closeCurrentTab().catch(() => undefined);
            }
        }

        async function runClaim() {
            await waitForPageLoad();
            await wait(getRndInteger(100, 500));
            const page = await waitForClaimablePage(
                { read: () => readEpicPage(document, labels), wait, now: Date.now, waitForUser },
                { pageMs: isReloadedForButton ? LOADING_TIMEOUT_MS : BUY_BUTTON_TIMEOUT_MS, loadingMs: LOADING_TIMEOUT_MS },
            );
            if (page.kind === 'signedOut') {
                // "Get" would only lead to Epic's sign-in page, which ends this script. Not marked
                // claimed: the background claims it once Epic shows the session again.
                console.info('[claimer] Signed out of Epic; not claiming');
                await reportSignedOut();
                await closeCurrentTab();
                return;
            }
            if (page.kind === 'unavailable') {
                // Epic's region gate: no one can pass it from this account,
                // so no banner, no tab brought forward, no warning.
                console.info('[claimer] Not available in this region or platform; not claiming');
                await reportUnavailable();
                await closeCurrentTab();
                return;
            }
            if (page.kind === 'pageError') {
                // Epic's "content unavailable" page went away within minutes (#336, #386): reloaded once,
                // then left to the game's next retry, with no warning, since no one can pass it.
                if (!isReloadedForButton && resumedSince === null) await reloadForButton();
                console.info('[claimer] Epic showed its "content unavailable" page; not claiming');
                await reportPageError(isReloadedForButton);
                await closeCurrentTab();
                return;
            }
            if (page.kind === 'notFound') {
                // Neither claimed nor unavailable: the background tries it again tomorrow.
                console.info('[claimer] Epic showed no product page; not claiming');
                await reportNoProductPage();
                await closeCurrentTab();
                return;
            }
            if (page.kind === 'owned') {
                console.log('[claimer] Already in library');
                await markClaimed();
                await reportHealth(undefined, undefined, withReloadNote('') || undefined);
                await closeCurrentTab();
                return;
            }
            if (page.kind === 'priced') {
                // No warning: nothing the user or the extension can do while Epic sells it.
                console.info(`[claimer] Epic sells this game (${page.label}); not claiming`);
                await reportPriced();
                await closeCurrentTab();
                return;
            }
            // Not after Cloudflare's check either: the button mark is used up by then, so a check between
            // reloads would loop without ever reporting.
            const reloadMissed = page.kind === 'unknown' && !isReloadedForButton && resumedSince === null
                ? await reloadForButton()
                : null;
            if (page.kind !== 'get') {
                // Not marked claimed, so the background retries it tomorrow.
                await reportNoGetButton(page, reloadMissed);
                await closeCurrentTab();
                return;
            }
            ownedAtGet = countEpicOwnedButtons(document, labels);
            getClickedAt = Date.now();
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
                    await reportHealth('unfinished', 'healthEpicCheckoutUnfinished', describeCheckout(describeCheckoutScreen(document)));
                },
                reportNotFree: async (total) => {
                    console.warn(`[claimer] Epic's checkout total is ${total}; nothing ordered`);
                    await reportHealth('notFree', 'healthEpicNotFree', describeCheckout());
                    await reportNotFree();
                },
                reportRefused: async () => {
                    console.warn("[claimer] Stopped in Epic's checkout; nothing more clicked");
                    await reportHealth('changed', 'healthEpicOrderUnchecked', describeCheckout(describeCheckoutScreen(document)));
                },
                reportUnavailable: async () => {
                    console.info("[claimer] Epic's checkout says the game isn't available in this region; nothing ordered");
                    await reportUnavailable();
                },
                reportLimit: async () => {
                    console.info('[claimer] Epic refuses this account more free games for now');
                    await reportHealth('unfinished', 'healthEpicFreeGameLimit', describeCheckout());
                },
                closeTab: closeCurrentTab,
            });
        }

        function describeCheckout(screen?: string): string {
            if (!checkoutTrace) return screen === undefined ? 'no steps' : `no steps; showing: ${screen}`;
            const labelsUsed = describeClaimLabels(orderLabelSeen, checkoutLabels.fromPage, lastCheckout?.documentElement.lang || document.documentElement.lang);
            return describeCheckoutNote(checkoutTrace, Date.now(), withReloadNote(labelsUsed), screen);
        }

        // Without it, a claim the reload let through reads like one that never needed it. Beside the steps, not
        // among them: describeCheckoutSteps drops the oldest steps first.
        function withReloadNote(text: string): string {
            return isReloadedForButton ? [text, RELOAD_NOTE].filter(Boolean).join('; ') : text;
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
        // A gate doesn't hold Epic's other claims, so a tab past one asks for its turn before "Get".
        async function waitForUser(check: EpicUserCheck): Promise<EpicPageState> {
            const state = await waitForUserToPass(check);
            if (check.kind !== 'gate' || state.kind !== 'get') return state;
            await waitForCheckoutTurn();
            return readEpicPage(document, labels);
        }

        async function waitForUserToPass(check: EpicUserCheck): Promise<EpicPageState> {
            const seen = describeEpicPage(check, document);
            console.info(`[claimer] Epic wants the user first: ${seen}`);
            // A check reloading itself keeps its first announcement and wait, so it can't hold the tab for good.
            const isRepeat = check.kind === 'securityCheck' && securityCheckSince !== null;
            const since = isRepeat ? securityCheckSince! : Date.now();
            if (check.kind === 'securityCheck' && sessionStore) markClaimResume(sessionStore, location.href, since);
            const isGate = check.kind === 'gate';
            let visibleSince = !isGate || isPageVisible() ? since : null;
            const warningNote = withReloadNote(seen);
            let wasShown = false;
            let isWarningSetAside = false;
            const reportGate = async () => {
                const answer = await reportGateWaiting({
                    hasBeenVisible: visibleSince !== null,
                    wasShown,
                    since: isWarningSetAside ? undefined : since,
                    note: warningNote,
                });
                if (answer.place === 'shown') wasShown = true;
                if (answer.isWarningSetAside === true) isWarningSetAside = true;
            };
            const notice = showNotice(t('epicActionNotice'), `⚠ ${t('healthAction')}: `);
            // Back to the store, another address or a reload: this page claims nothing more, so the next gate tab may show.
            const onPageLeft = () => void reportGateLeft();
            if (isGate) window.addEventListener('pagehide', onPageLeft);
            try {
                if (!isRepeat) {
                    await reportHealth('action', isGate ? 'healthEpicGate' : 'healthEpicSecurityCheck', warningNote);
                    // The background shows one gate tab at a time.
                    if (isGate) await reportGate();
                    else await requestTabToFront();
                }
                const giveUpAt = () => isGate
                    ? Math.min(since + GATE_MAX_WAIT_MS, (visibleSince ?? Infinity) + CAPTCHA_WAIT_MS)
                    : since + CAPTCHA_WAIT_MS;
                let nextGateReportAt = Date.now() + GATE_HEARTBEAT_MS;
                let state: EpicPageState = check;
                while (Date.now() < giveUpAt()) {
                    await wait(1000);
                    if (visibleSince === null && isPageVisible()) visibleSince = Date.now();
                    state = readEpicPage(document, labels);
                    // Signed out or the region gate too: then nothing on this
                    // page is the user's to pass.
                    if (state.kind === 'get' || state.kind === 'owned' || state.kind === 'signedOut' || state.kind === 'unavailable'
                        || state.kind === 'pageError' || state.kind === 'notFound') return state;
                    if (isGate && Date.now() >= nextGateReportAt) {
                        nextGateReportAt = Date.now() + GATE_HEARTBEAT_MS;
                        await reportGate();
                    }
                }
                return state;
            } finally {
                if (isGate) window.removeEventListener('pagehide', onPageLeft);
                notice?.remove();
            }
        }

        // Signed-in pages right after a first sign-in showed no buy button for the whole wait, and claimed
        // fine later (#209, #227). The tab stays open: the reloaded page resumes the claim from its mark.
        // Resolves only when no reload happened: with a note saying so, or null when none was tried.
        async function reloadForButton(): Promise<string | null> {
            if (!sessionStore || !markButtonReload(sessionStore, location.href, Date.now())) return null;
            console.info('[claimer] No buy button; reloading the page once');
            try {
                location.reload();
                await wait(RELOAD_TIMEOUT_MS);
            } catch (error: unknown) {
                console.error('[claimer] Could not reload the page:', error);
            }
            takeButtonReload(sessionStore, location.href, Date.now());
            console.warn('[claimer] The page did not reload; reporting it as it is');
            return RELOAD_MISSED_NOTE;
        }

        // A check the user left was reported when it showed, and an iOS giveaway has no "Get" outside the EU.
        async function reportNoGetButton(page: EpicPageState, reloadMissed: string | null) {
            if (isEpicUserCheck(page)) {
                console.info('[claimer] The user did not get past Epic\'s check; closing the tab ("Try again" in the popup reopens it)');
                return;
            }
            if (await isIosGiveawayPage()) {
                console.info('[claimer] No "Get" on an iOS giveaway: iOS is EU-only, so likely not claimable on this account');
                return;
            }
            const seen = [withReloadNote(describeEpicPage(page, document)), reloadMissed].filter(Boolean).join('; ');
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

        // Never throws: it runs as the page goes.
        async function reportPageLeft(note: string) {
            try {
                await browser.runtime.sendMessage({ target: 'background', action: 'epicClaimPageLeft', data: { note, generation: pageGeneration } });
            } catch (error: unknown) {
                console.error('[claimer] Could not report the page being left:', error);
            }
        }

        // Never throws: the tab must still close after it.
        async function reportSignedOut() {
            try {
                await browser.runtime.sendMessage({ target: 'background', action: 'epicClaimSignedOut', data: { generation: await claimGeneration } });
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

        // Once per page: the background paces Epic's orders by when each was placed. Never throws.
        function reportOrderPlaced() {
            if (isOrderReported) return;
            isOrderReported = true;
            browser.runtime.sendMessage({ target: 'background', action: 'epicOrderPlaced' }).catch((error: unknown) => {
                console.error('[claimer] Could not report the order:', error);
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

        // For the activity log only. Never throws: the tab must still close after it.
        async function reportPageError(afterReload: boolean) {
            try {
                await browser.runtime.sendMessage({ target: 'background', action: 'epicClaimPageError', data: { afterReload } });
            } catch (error: unknown) {
                console.error('[claimer] Could not report Epic\'s error page:', error);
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
                await browser.runtime.sendMessage({ target: 'background', action: 'epicClaimUnavailable', data: { generation: await claimGeneration } });
            } catch (error: unknown) {
                console.error('[claimer] Could not report the region gate:', error);
            }
        }

        // Once, and not for a tab the user can see. The background selects the tab, nothing more, and selects
        // the user's tab again when this one closes; it leaves a scheduled claim's tab while the user is in the browser.
        async function showStalledCheckout() {
            if (isStalledCheckoutShown || document.visibilityState !== 'hidden') return;
            if (Date.now() - getClickedAt < CHECKOUT_STALL_MS) return;
            isStalledCheckoutShown = true;
            // The report then says whether the page was shown: a minimized window still hides it.
            document.addEventListener('visibilitychange', () => traceStep('visible'), { once: true });
            let answer: unknown;
            try {
                answer = await browser.runtime.sendMessage({ target: 'background', action: 'showStalledCheckout' });
            } catch (error: unknown) {
                console.error('[claimer] Could not bring the stalled checkout forward:', error);
            }
            traceStep(answer === 'shown' ? 'brought forward' : 'not brought forward');
        }

        // Pacing must never cost a free game: no answer, or CHECKOUT_TURN_MAX_WAIT_MS of waiting, and "Get" is clicked.
        async function waitForCheckoutTurn() {
            const giveUpAt = Date.now() + CHECKOUT_TURN_MAX_WAIT_MS;
            let waitMs = await askCheckoutTurn();
            // The user past the gate sees "Get": a click by hand would order outside the pacing.
            const notice = waitMs > 0 ? showNotice(t('epicTurnNotice')) : null;
            try {
                while (waitMs > 0 && Date.now() < giveUpAt) {
                    await wait(Math.min(waitMs, CHECKOUT_TURN_POLL_MAX_MS, giveUpAt - Date.now()));
                    waitMs = await askCheckoutTurn();
                }
            } finally {
                notice?.remove();
            }
            if (waitMs > 0) console.warn('[claimer] No turn for the checkout in time; clicking "Get" anyway');
        }

        // 0 means go on. Never throws.
        async function askCheckoutTurn(): Promise<number> {
            try {
                const answer: unknown = await browser.runtime.sendMessage({ target: 'background', action: 'epicCheckoutTurn' });
                const waitMs = (answer as { waitMs?: unknown } | undefined)?.waitMs;
                return typeof waitMs === 'number' && Number.isFinite(waitMs) ? waitMs : 0;
            } catch (error: unknown) {
                console.error('[claimer] Could not ask for the checkout turn:', error);
                return 0;
            }
        }

        function isPageVisible(): boolean {
            return document.visibilityState === 'visible';
        }

        // Never throws: the tab waits for the user either way. A restarted background brings forward only a tab
        // never shown and never seen, and records the gate's warning again from `since` and `note` when a later
        // claim's OK cleared it. Without `since` (the user set the warning aside) it never does.
        async function reportGateWaiting(
            data: { hasBeenVisible: boolean; wasShown: boolean; since: number | undefined; note: string },
        ): Promise<{ place?: unknown; isWarningSetAside?: unknown }> {
            try {
                const answer: unknown = await browser.runtime.sendMessage({ target: 'background', action: 'epicGateWaiting', data });
                return typeof answer === 'object' && answer !== null ? answer : {};
            } catch (error: unknown) {
                console.error('[claimer] Could not report the gate:', error);
                return {};
            }
        }

        // Never throws: it runs as the page goes.
        async function reportGateLeft() {
            try {
                await browser.runtime.sendMessage({ target: 'background', action: 'epicGateLeft' });
            } catch (error: unknown) {
                console.error('[claimer] Could not report the gate page being left:', error);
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

        function showNotice(message: string, titlePrefix?: string): CaptchaNotice | null {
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
                await browser.runtime.sendMessage({ target: 'background', action: 'epicClaimed', data: { generation: await claimGeneration } });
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
        // Set once the free order's button was clicked: the consent after it belongs to that order, and a paid
        // order's button after it ends the claim.
        let isOrderFree = false;
        let isOrderReported = false;
        // The last checkout frame seen, which the capture build keeps.
        let lastCheckout: Document | null = null;
        // The built-in labels plus the ones the checkout names itself, from its latest pass.
        let checkoutLabels: EpicLabels = labels;
        // Whether the checkout drew a button: at the deadline, one that never did is unfinished, not refused.
        let hasCheckoutDrawn = false;
        let getClickedAt = 0;
        let isStalledCheckoutShown = false;
        // The latest reading before the free order's click: at the deadline it says why nothing was ordered.
        let lastOrderReading: OrderReading | null = null;
        // The last order button the checkout showed, for the claim's note.
        let orderLabelSeen: string | null = null;
        let isMovedCheckoutNoted = false;
        let captchaNotice: CaptchaNotice | null = null;

        function hideCaptchaNotice() {
            captchaNotice?.remove();
            captchaNotice = null;
        }

        // Only the user can pass a captcha, so its tab comes forward and the popup says so.
        async function announceCaptcha() {
            console.info('[claimer] Epic wants a captcha solved; waiting for the user');
            traceStep('captcha');
            captchaNotice = showNotice(t('captchaNotice'), `⚠ ${t('captchaTabTitle')}: `);
            await reportHealth('captcha', 'healthEpicCaptcha', withReloadNote('') || undefined);
            await requestTabToFront();
        }

        function isCaptchaUp(): boolean {
            return getSearchRoots().some((root) => isCaptchaShown(root));
        }

        // After "Get" Epic shows a variable chain of dialogs, matched by the label sets (epicLabels.ts). Epic shows
        // "Pay Now", and maybe a price, until its pricing call answers, so a paid reading only holds the claim to
        // the deadline; only Epic's free-order label is clicked, read again right before the click. After it a
        // paid order's button ends the claim, and EU accounts get the Right of Withdrawal consent, without which
        // the order never completes.
        async function completePurchase(timeoutMs: number): Promise<EpicPurchaseEnd> {
            let deadline = Date.now() + timeoutMs;
            // Each step is clicked at most once: Epic keeps the button in the DOM through the modal
            // transition, and a second click mid-transition cancels the purchase.
            const clickedSteps = new Set<string>();
            lastOrderReading = null;

            while (Date.now() < deadline) {
                const roots = getSearchRoots();
                const checkout = checkoutDocuments(roots, document);
                if (checkout.length > 0) {
                    lastCheckout = checkout[0];
                    checkoutLabels = withCheckoutLabels(labels, checkout);
                }
                hasCheckoutDrawn ||= isCheckoutDrawn(checkout);

                const done = readEpicPurchaseDone(document, roots, ownedAtGet, labels);
                if (done) {
                    traceStep(done);
                    reportOrderPlaced();
                    return { kind: 'done' };
                }

                // Click nothing under a captcha. Once it's gone Epic may move on by itself or want the
                // interrupted step again: give it a moment, then allow the steps once more.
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
                    clickedSteps.clear();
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

                const step = await orderStep(checkout, checkoutLabels, clickedSteps);
                if (step === 'refused') return { kind: 'refused' };
                if (step === 'clicked') {
                    reportOrderPlaced();
                    deadline = checkoutDeadlineAfterClick(deadline, Date.now());
                }
                if (step !== 'none') continue;
                if (saysFreeGameLimit(checkout)) return { kind: 'limit' };
                if (!isOrderFree && saysUnavailableInRegion(checkout, checkoutLabels)) return { kind: 'unavailable' };

                const consent = isOrderFree && !clickedSteps.has(CONSENT_STEP)
                    // The checkout's own texts count only in the checkout: a store page's button may read the same.
                    ? findConfirmButton(checkout, checkoutLabels.consent) ?? findConfirmButton(roots, labels.consent)
                    : null;
                if (consent) {
                    const isOrderUnchanged = () => orderAfterClick(checkoutDocuments(getSearchRoots(), document), checkoutLabels) === 'go on';
                    if (await clickOnce(consent, CONSENT_STEP, clickedSteps, isOrderUnchanged)) {
                        deadline = checkoutDeadlineAfterClick(deadline, Date.now());
                    }
                    continue;
                }

                await showStalledCheckout();
                await wait(250);
            }
            // A slowed background tab's last pause can take seconds: the order may have finished during it.
            const doneLate = readEpicPurchaseDone(document, getSearchRoots(), ownedAtGet, labels);
            if (doneLate) {
                traceStep(doneLate);
                reportOrderPlaced();
                return { kind: 'done' };
            }
            const hasReadableCheckout = hasCheckoutDrawn && !isDeadEnd(checkoutDocuments(getSearchRoots(), document));
            const end = purchaseEndAtDeadline(lastOrderReading, hasReadableCheckout,
                { orderClicked: isOrderFree, captchaPending: isCaptchaPending });
            if (end.kind === 'timeout') return end;
            traceStep(end.kind === 'notFree' ? 'paid total' : 'not clicked');
            // A checkout never read free (another language, a reworded label) is what a later fix needs; the
            // production build drops this code.
            if (import.meta.env.MODE === 'capture' && lastCheckout) await saveCheckoutCapture(lastCheckout, 'held');
            return end;
        }

        // One pass's order step: reads the checkout's order, ends the claim on a paid order's button after the
        // free click, and clicks the free order's button once. "none": nothing done, the pass goes on.
        async function orderStep(checkout: Document[], labels: EpicLabels, clickedSteps: Set<string>): Promise<OrderStep> {
            const order = readOrder(checkout, labels);
            noteOrderLabel(order);
            if (!isOrderFree) lastOrderReading = order;
            if (isOrderFree && orderAfterClick(checkout, labels) === 'stop') {
                traceStep(`"${withoutPrice(orderLabelSeen ?? '')}" after Add to library`);
                return 'refused';
            }
            if (order.kind !== 'free' || clickedSteps.has(FREE_ORDER_STEP)) return 'none';
            noteMovedCheckout(order.button.ownerDocument);
            // Real checkouts for the tests' fixtures; the production build drops this code. Stops before
            // ordering, so the production build's live claim still has the game to claim.
            if (import.meta.env.MODE === 'capture') {
                await saveCheckoutCapture(order.button.ownerDocument, 'free');
                traceStep('captured, not ordered');
                return 'refused';
            }
            const isStillFree = () => isStillFreeOrder(checkoutDocuments(getSearchRoots(), document), order.button, labels);
            if (!await clickOnce(order.button, FREE_ORDER_STEP, clickedSteps, isStillFree)) return 'tried';
            isOrderFree = true;
            return 'clicked';
        }

        // A free order read outside Epic's checkout path: the note names that path once, so isCheckoutPath can follow.
        function noteMovedCheckout(doc: Document) {
            if (isMovedCheckoutNoted || isCheckoutPath(doc.location?.pathname ?? '')) return;
            isMovedCheckoutNoted = true;
            traceStep(`checkout at ${firstPathSegment(doc)}`);
        }

        function noteOrderLabel(order: OrderReading) {
            const label = order.kind === 'free' ? order.button.textContent : order.paidLabel;
            if (label?.trim()) orderLabelSeen = label.trim();
        }

        // isStillSafe is asked once the modal has settled, right before the click.
        async function clickOnce(button: HTMLButtonElement, step: string, clickedSteps: Set<string>,
                                 isStillSafe: () => boolean = () => true): Promise<boolean> {
            await wait(getRndInteger(200, 400)); // let the modal settle before clicking
            if (!isStillSafe()) return false;
            clickedSteps.add(step);
            console.log(`[claimer] Clicking: "${button.textContent?.trim()}"`);
            traceStep(withoutPrice(button.textContent ?? '') || step);
            realClick(button);
            await wait(getRndInteger(800, 1200)); // let the modal transition finish before re-scanning
            return true;
        }

        function findDeviceNotSupported(roots: Document[]): HTMLButtonElement | null {
            for (const root of roots) {
                const button = findDeviceNotSupportedContinue(root, labels);
                if (button && !button.disabled) return button;
            }
            return null;
        }

        function findConfirmButton(roots: Document[], labelSet: ReadonlySet<string>): HTMLButtonElement | null {
            for (const root of roots) {
                const button = Array.from(root.querySelectorAll<HTMLButtonElement>('button'))
                    .find((candidate) => !candidate.disabled && hasLabel(labelSet, candidate.textContent ?? ''));
                if (button) return button;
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