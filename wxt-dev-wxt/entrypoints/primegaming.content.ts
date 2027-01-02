import {reportClaimConfirmed} from "@/entrypoints/utils/claimReport.ts";
import { oncePerPageRun } from "@/entrypoints/utils/oncePerPageRun.ts";
import { browser } from "wxt/browser";
import { FreeGamesResponse } from "@/entrypoints/types/freeGamesResponse.ts";
import { FreeGame } from "@/entrypoints/types/freeGame.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { getStorageItem, getStorageItems, setStorageItem } from "@/entrypoints/hooks/useStorage.ts";
import { closeCurrentTab, onClaimMessage } from "@/entrypoints/utils/contentMessaging.ts";
import { detectAndRecordLoginState, openPrimeAccountMenu, recordPrimeMembership, recordSignInFromPage } from "@/entrypoints/utils/loginState.ts";
import {
    cardsToClaim,
    claimExternalOfferPage,
    claimOfferCard,
    detectExternalPlatform,
    EXTERNAL_PLATFORM_STORAGE_KEYS,
    excludeCollectedOffers,
    ExternalPlatform,
    extractRedeemCode,
    findGetGameButton,
    hasPrimeMembership,
    markPrimeGameClaimed,
    isOfferDetailsPage,
    parseExternalOffers,
    parseInternalOffers,
    pollFor,
    readAllowedExternalPlatforms,
    readOfferTitle,
    readOfferCardTitle,
    readPickedTitles,
    EXTERNAL_PLATFORM_STORE_NAMES,
} from "@/entrypoints/utils/primeGamingGiveaway.ts";
import { recordMissingCode, recordRedeemFallback } from "@/entrypoints/utils/pendingRedemptions.ts";
import { GOG_REDEEM_URL } from "@/entrypoints/utils/gogGiveaway.ts";
import { MICROSOFT_REDEEM_URL } from "@/entrypoints/utils/microsoftRedeem.ts";
import { findLegacyRedeemUrl } from "@/entrypoints/utils/legacyGamesRedeem.ts";
import { startRedeem } from "@/entrypoints/utils/redeemHandoff.ts";
import { getRndInteger, realClick, wait, waitForElement, waitForPageLoad } from "@/entrypoints/utils/helpers.ts";
import { describeCheckoutScreen } from "@/entrypoints/utils/epicCheckoutTrace.ts";
import { describeError } from "@/entrypoints/utils/diagnosticText.ts";
import type { HealthDetailKey, HealthProblem } from "@/entrypoints/utils/health.ts";
import { runtimeContentScriptOptions } from "@/entrypoints/utils/runtimeContentScripts.ts";

const { matches, runAt, allFrames, registration } = runtimeContentScriptOptions('primegaming');

export default defineContentScript({
    matches, runAt, allFrames, registration,
    main(_: any) {
        if (!oncePerPageRun('_myPrimeGamingContentScriptInjected' as keyof Window)) {
            return;
        }
        // The background's lookup can miss a session this page has; only a sign-in is recorded, since
        // a luna.amazon.com page shows signed out while the session is on the country's site.
        void recordSignInFromPage(Platforms.PrimeGaming);
        onClaimMessage({ getFreeGames: getFreeGamesList, claimGames: claimCurrentGames });

        async function readLogin() {
            const closeMenu = await openPrimeAccountMenu();
            const loginState = await detectAndRecordLoginState(Platforms.PrimeGaming);
            closeMenu();
            return loginState;
        }

        // The offer list renders only under the "Games" tab, which isn't always the default
        // (deep links, for example).
        async function openGamesTabAndGetOfferList(): Promise<Element | null> {
            const gameTab = await waitForElement(document, 'button[data-type="Game"]');
            if (gameTab) realClick(gameTab);
            const offerList = await waitForElement(document, 'div[data-a-target="offer-list-FGWP_FULL"]', 500, 20);
            if (!offerList) return null;

            // The container can render before its cards stream in, so it's an empty shell
            // until at least one card exists.
            const hasCards = await waitForElement(offerList, '.item-card__action', 500, 20);
            return hasCards ? offerList : null;
        }

        // Off by default per platform: an external claim goes to that store's own account
        // (maybe its account linking), a bigger step than an in-place claim.
        async function getAllowedExternalPlatforms(): Promise<Set<ExternalPlatform>> {
            return readAllowedExternalPlatforms(await getStorageItems(Object.values(EXTERNAL_PLATFORM_STORAGE_KEYS)));
        }

        async function getFreeGamesList() {
            await waitForPageLoad();
            const loginState = await readLogin();
            if (loginState === false) {
                console.info("[primegaming] not signed in; skipping");
                await closeCurrentTab();
                return;
            }
            if (!hasPrimeMembership(document)) {
                console.info("[primegaming] no Prime membership detected; skipping");
                await recordPrimeMembership(false);
                await closeCurrentTab();
                return;
            }
            await recordPrimeMembership(true);

            const offerList = await openGamesTabAndGetOfferList();
            if (!offerList) {
                console.warn("[primegaming] offer list never rendered; skipping");
                await closeCurrentTab();
                return;
            }

            const allowedExternalPlatforms = await getAllowedExternalPlatforms();
            const internalGames = parseInternalOffers(offerList, location.href);
            const externalGames = parseExternalOffers(offerList, allowedExternalPlatforms, location.href);
            const gamesArr: FreeGame[] = [...internalGames, ...externalGames];
            if (gamesArr.length === 0) {
                console.info(
                    `[primegaming] nothing to claim — internal: ${internalGames.length}, ` +
                    `external: ${externalGames.length}, allowed external platforms: ` +
                    `${[...allowedExternalPlatforms].join(', ') || 'none'}`
                );
                await closeCurrentTab();
                return;
            }

            // Same rule as selectClaimableOffers: claim whatever Amazon doesn't show as
            // collected, so a claim that failed on an earlier run is retried, not skipped.
            const claimableGames = excludeCollectedOffers(gamesArr, offerList);

            // Stored even when nothing is claimable, so the popup shows what's listed.
            await setStorageItem("primeGamingGames", gamesArr);

            if (claimableGames.length === 0) {
                await closeCurrentTab();
                return;
            }

            const freeGamesResponse: FreeGamesResponse = {
                freeGames: claimableGames,
                loggedIn: true,
            };
            await browser.runtime.sendMessage({
                target: 'background',
                action: 'claimFreeGames',
                data: freeGamesResponse,
            });
            // The background opens its own claim tabs for what this reported.
            await closeCurrentTab();
        }

        // Internal offers share one claim page, so one visit claims every unclaimed internal card, or the picked ones.
        async function claimCurrentGames(data?: unknown) {
            await waitForPageLoad();

            // Each external offer has a page of its own, so the background opens one tab per offer.
            if (isOfferDetailsPage(location.pathname)) {
                await claimCurrentExternalOffer();
                return;
            }

            const loginState = await readLogin();
            if (loginState === false) {
                await closeCurrentTab();
                return;
            }
            const hasPrime = hasPrimeMembership(document);
            await recordPrimeMembership(hasPrime);
            if (!hasPrime) {
                await closeCurrentTab();
                return;
            }

            const offerList = await openGamesTabAndGetOfferList();
            if (!offerList) {
                await closeCurrentTab();
                return;
            }

            const cards = cardsToClaim(
                Array.from(offerList.querySelectorAll<HTMLElement>('.item-card__action')), readPickedTitles(data),
            );

            for (const card of cards) {
                await wait(getRndInteger(300, 700));
                const title = readOfferCardTitle(card);
                const outcome = await claimOfferCard(card, realClick, wait);
                if (outcome === "claimed") await reportClaimConfirmed({platform: Platforms.PrimeGaming, ...(title ? {title} : {})});
                await wait(getRndInteger(800, 1500));
            }
            await closeCurrentTab();
        }

        async function claimCurrentExternalOffer() {
            const offerUrl = location.href;
            try {
                await claimCurrentExternalOfferUnsafe(offerUrl);
            } catch (error: unknown) {
                // Whatever broke, the tab is a dead end with nothing for the user to act on.
                console.error("[primegaming] claiming an external offer failed:", error);
                await reportHealth(offerUrl, "unfinished", { note: describeError(error) });
                await closeCurrentTab();
            }
        }

        async function claimCurrentExternalOfferUnsafe(offerUrl: string) {
            const loginState = await readLogin();
            if (loginState === false) {
                await reportNotTried(offerUrl);
                await closeCurrentTab();
                return;
            }
            // On a non-Prime account "Get game" leads to Prime sign-up, which would
            // otherwise be left open as if it were account linking.
            if (!hasPrimeMembership(document)) {
                console.info("[primegaming] no Prime membership detected; not claiming");
                await recordPrimeMembership(false);
                await reportNotTried(offerUrl);
                await closeCurrentTab();
                return;
            }
            await recordPrimeMembership(true);

            // "Get game" going away is a library claim only for Epic and the Amazon Games App.
            // GOG, Windows and Legacy show a code, counted once that site's redeem page takes it.
            const platform = detectExternalPlatform(location.pathname);
            let title: string | undefined;
            const outcome = await claimExternalOfferPage(
                () => findGetGameButton(document),
                (button) => {
                    // The last moment this is still the offer's own page.
                    title = readOfferTitle(document);
                    realClick(button);
                },
                wait,
                () => location.href,
            );

            if (outcome === "claimed" || outcome === "already-claimed") await markClaimedInPopupList();

            // Never thrown, so one unlinked platform can't block the rest of the claim run.
            if (outcome === "failed" || outcome === "already-claimed") {
                if (outcome === "already-claimed") await reportHealth(offerUrl, undefined, { alreadyClaimed: true });
                else await reportHealth(offerUrl, "unfinished", { note: findGetGameButton(document) ? `Get game had no effect; showing: ${withoutAccountName(describeCheckoutScreen(document))}` : "no Get game button" });
                await closeCurrentTab();
                return;
            }
            if (outcome === "link-required") {
                // Left open: the tab is now Amazon's account-linking page, which the user
                // needs to finish linking.
                await reportHealth(offerUrl, "action", { detailKey: "healthPrimeLinkAccount", note: platform ? EXTERNAL_PLATFORM_STORE_NAMES[platform] : undefined });
                return;
            }

            if (platform === "Epic" || platform === "AmazonGames") {
                await reportClaimConfirmed({platform: Platforms.PrimeGaming, ...(title ? {title} : {}), store: EXTERNAL_PLATFORM_STORE_NAMES[platform]});
                await reportHealth(offerUrl);
                await closeCurrentTab();
                return;
            }

            // Amazon's part is done: a code that isn't redeemed has its own place in the popup.
            await reportHealth(offerUrl);

            // The platform's redeem page finishes the redemption itself and falls back to the
            // pending list if it doesn't go through.
            if (platform === "GOG" || platform === "Windows" || platform === "Legacy") {
                // The success page renders after a route change, so the code can show up late.
                const code = await pollFor(() => extractRedeemCode(document), wait, 5000, 250);
                const pendingTitle = title ?? "Prime Gaming offer";
                // The tab stays open and the pending list keeps the code findable: Amazon now
                // counts the offer as claimed, so no later run reopens it.
                if (!code) {
                    await recordMissingCode(platform, pendingTitle, location.href);
                    return;
                }
                const redeemPage = redeemPageUrl(platform);
                if (!redeemPage) {
                    await recordRedeemFallback(code, platform, pendingTitle, location.href);
                    return;
                }
                const redeemUrl = await startRedeem(platform, redeemPage, code, pendingTitle);
                // Left on the page that shows the code.
                if (!redeemUrl) {
                    await recordRedeemFallback(code, platform, pendingTitle, redeemPage);
                    return;
                }
                location.href = redeemUrl;
            }
        }

        // The note goes into public problem reports, and a dialog's label can greet the user.
        function withoutAccountName(text: string): string {
            const name = document.querySelector('[data-a-target="user-dropdown-first-name-text"]')?.textContent?.trim();
            return name ? text.replaceAll(name, "[name]") : text;
        }

        // Never throws: the tab must still close, or go on to the redeem page, after it.
        async function reportHealth(offerUrl: string, problem?: HealthProblem, detail: { detailKey?: HealthDetailKey; note?: string; alreadyClaimed?: boolean } = {}) {
            await tellBackground("reportHealth", { platform: Platforms.PrimeGaming, problem, offerUrl, ...detail });
        }

        async function reportNotTried(offerUrl: string) {
            await tellBackground("primeClaimNotTried", { offerUrl });
        }

        async function tellBackground(action: string, data: Record<string, unknown>) {
            try {
                await browser.runtime.sendMessage({ target: "background", action, data });
            } catch (error: unknown) {
                console.error("[primegaming] couldn't report the claim outcome:", error);
            }
        }

        // Cosmetic only (the popup's "Claimed" mark), so it never gets in the way of the claim.
        async function markClaimedInPopupList() {
            try {
                const games = (await getStorageItem<FreeGame[]>("primeGamingGames")) ?? [];
                await setStorageItem("primeGamingGames", markPrimeGameClaimed(games, location.href));
            } catch (error: unknown) {
                console.warn("[primegaming] couldn't mark the claimed offer in the popup list:", error);
            }
        }

        function redeemPageUrl(platform: "GOG" | "Windows" | "Legacy"): string | null {
            if (platform === "GOG") return GOG_REDEEM_URL;
            if (platform === "Windows") return MICROSOFT_REDEEM_URL;
            return findLegacyRedeemUrl(document, location.href);
        }
    },
});
