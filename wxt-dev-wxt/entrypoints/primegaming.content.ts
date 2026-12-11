import { oncePerPageRun } from "@/entrypoints/utils/oncePerPageRun.ts";
import { browser } from "wxt/browser";
import { FreeGamesResponse } from "@/entrypoints/types/freeGamesResponse.ts";
import { FreeGame } from "@/entrypoints/types/freeGame.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { getStorageItem, getStorageItems, setStorageItem } from "@/entrypoints/hooks/useStorage.ts";
import { closeCurrentTab, onClaimMessage } from "@/entrypoints/utils/contentMessaging.ts";
import { detectAndRecordLoginState, recordPrimeMembership } from "@/entrypoints/utils/loginState.ts";
import {
    claimExternalOfferPage,
    claimOfferCard,
    detectExternalPlatform,
    EXTERNAL_PLATFORM_STORAGE_KEYS,
    excludeCollectedOffers,
    ExternalPlatform,
    extractRedeemCode,
    findGetGameButton,
    hasPrimeMembership,
    isInternalOfferCard,
    markPrimeGameClaimed,
    isOfferDetailsPage,
    parseExternalOffers,
    parseInternalOffers,
    pollFor,
    readAllowedExternalPlatforms,
    readOfferTitle,
} from "@/entrypoints/utils/primeGamingGiveaway.ts";
import { recordMissingCode, recordRedeemFallback } from "@/entrypoints/utils/pendingRedemptions.ts";
import { buildRedeemUrl } from "@/entrypoints/utils/gogGiveaway.ts";
import { buildMicrosoftRedeemUrl } from "@/entrypoints/utils/microsoftRedeem.ts";
import { buildLegacyRedeemUrl, findLegacyRedeemUrl } from "@/entrypoints/utils/legacyGamesRedeem.ts";
import { getRndInteger, incrementCounter, realClick, wait, waitForElement, waitForPageLoad } from "@/entrypoints/utils/helpers.ts";
import { runtimeContentScriptOptions } from "@/entrypoints/utils/runtimeContentScripts.ts";

const { matches, runAt, allFrames, registration } = runtimeContentScriptOptions('primegaming');

export default defineContentScript({
    matches, runAt, allFrames, registration,
    main(_: any) {
        if (!oncePerPageRun('_myPrimeGamingContentScriptInjected' as keyof Window)) {
            return;
        }
        onClaimMessage({ getFreeGames: getFreeGamesList, claimGames: claimCurrentGames });

        // The "Games" tab must be selected before the offer list renders; deep links may not select it.
        async function openGamesTabAndGetOfferList(): Promise<Element | null> {
            const gameTab = await waitForElement(document, 'button[data-type="Game"]');
            if (gameTab) realClick(gameTab);
            const offerList = await waitForElement(document, 'div[data-a-target="offer-list-FGWP_FULL"]', 500, 20);
            if (!offerList) return null;

            // The container can render before its cards stream in, so wait for one card.
            const hasCards = await waitForElement(offerList, '.item-card__action', 500, 20);
            return hasCards ? offerList : null;
        }

        async function getAllowedExternalPlatforms(): Promise<Set<ExternalPlatform>> {
            return readAllowedExternalPlatforms(await getStorageItems(Object.values(EXTERNAL_PLATFORM_STORAGE_KEYS)));
        }

        async function getFreeGamesList() {
            await waitForPageLoad();
            const loginState = await detectAndRecordLoginState(Platforms.PrimeGaming);
            if (loginState === false) {
                console.warn("[primegaming] not signed in; skipping");
                await closeCurrentTab();
                return;
            }
            if (!hasPrimeMembership(document)) {
                console.warn("[primegaming] no Prime membership detected; skipping");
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
                console.warn(
                    `[primegaming] nothing to claim — internal: ${internalGames.length}, ` +
                    `external: ${externalGames.length}, allowed external platforms: ` +
                    `${[...allowedExternalPlatforms].join(', ') || 'none'}`
                );
                await closeCurrentTab();
                return;
            }

            // Same rule as the background lookup: a claim that failed earlier is retried.
            const claimableGames = excludeCollectedOffers(gamesArr, offerList);

            // Saved even when nothing is claimable, so the popup lists what's offered.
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
            await closeCurrentTab();
        }

        // Internal offers share one claim page: one visit claims every unclaimed card.
        async function claimCurrentGames() {
            await waitForPageLoad();

            // Each external offer has its own link, so the background opens one tab per offer.
            if (isOfferDetailsPage(location.pathname)) {
                await claimCurrentExternalOffer();
                return;
            }

            const loginState = await detectAndRecordLoginState(Platforms.PrimeGaming);
            if (loginState === false) {
                await closeCurrentTab();
                return;
            }
            if (!hasPrimeMembership(document)) {
                await closeCurrentTab();
                return;
            }

            const offerList = await openGamesTabAndGetOfferList();
            if (!offerList) {
                await closeCurrentTab();
                return;
            }

            const cards = Array.from(
                offerList.querySelectorAll<HTMLElement>('.item-card__action')
            ).filter(isInternalOfferCard);

            for (const card of cards) {
                await wait(getRndInteger(300, 700));
                const outcome = await claimOfferCard(card, realClick, wait);
                if (outcome === "claimed") await incrementCounter();
                await wait(getRndInteger(800, 1500));
            }
            await closeCurrentTab();
        }

        async function claimCurrentExternalOffer() {
            try {
                await claimCurrentExternalOfferUnsafe();
            } catch (error: unknown) {
                // A tab that broke is a dead end with nothing actionable (unlike "link-required"
                // below), so it closes instead of lingering.
                console.error("[primegaming] claiming an external offer failed:", error);
                await closeCurrentTab();
            }
        }

        async function claimCurrentExternalOfferUnsafe() {
            const loginState = await detectAndRecordLoginState(Platforms.PrimeGaming);
            if (loginState === false) {
                await closeCurrentTab();
                return;
            }
            // Backstop for the background's no-Prime check: without Prime "Get game" only leads to
            // Prime sign-up, which would look like account linking.
            if (!hasPrimeMembership(document)) {
                console.warn("[primegaming] no Prime membership detected; not claiming");
                await recordPrimeMembership(false);
                await closeCurrentTab();
                return;
            }

            // "Claimed" is a real library claim only for Epic and the Amazon Games App. GOG, Windows
            // Store and Legacy Games show a redeem code instead, and nothing is redeemed until
            // their own sites' content scripts submit it (and count it). The click still happens
            // to surface the code.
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

            // Never thrown: one unlinked platform can't block the rest of the run.
            if (outcome === "failed" || outcome === "already-claimed") {
                await closeCurrentTab();
                return;
            }
            if (outcome === "link-required") {
                // Left open: this tab is Amazon's account-linking page, which the user may need.
                return;
            }

            if (platform === "Epic" || platform === "AmazonGames") {
                await incrementCounter();
                await closeCurrentTab();
                return;
            }

            // The code goes with the title to the platform's redeem page, whose content script
            // finishes the redemption and falls back to the pending list.
            if (platform === "GOG" || platform === "Windows" || platform === "Legacy") {
                // The /details page renders after its route change, so the code may not be there yet.
                const code = await pollFor(() => extractRedeemCode(document), wait, 5000, 250);
                const pendingTitle = title ?? "Prime Gaming offer";
                // The tab stays open and the pending list keeps the code: Amazon now counts the offer
                // as claimed, so no later run reopens it.
                if (!code) {
                    await recordMissingCode(platform, pendingTitle, location.href);
                    return;
                }
                const redeemUrl = buildCodeRedeemUrl(platform, code, title);
                if (!redeemUrl) {
                    await recordRedeemFallback(code, platform, pendingTitle, location.href);
                    return;
                }
                location.href = redeemUrl;
            }
        }

        // Cosmetic (the popup's "Claimed" badge), so it must not get in the claim's way.
        async function markClaimedInPopupList() {
            try {
                const games = (await getStorageItem<FreeGame[]>("primeGamingGames")) ?? [];
                await setStorageItem("primeGamingGames", markPrimeGameClaimed(games, location.href));
            } catch (error: unknown) {
                console.warn("[primegaming] couldn't mark the claimed offer in the popup list:", error);
            }
        }

        function buildCodeRedeemUrl(platform: "GOG" | "Windows" | "Legacy", code: string, title?: string): string | null {
            if (platform === "GOG") return buildRedeemUrl(code, title);
            if (platform === "Windows") return buildMicrosoftRedeemUrl(code, title);
            const promoUrl = findLegacyRedeemUrl(document, location.href);
            return promoUrl ? buildLegacyRedeemUrl(promoUrl, code, title) : null;
        }
    },
});
