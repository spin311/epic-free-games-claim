import {reportClaimConfirmed} from "@/entrypoints/utils/claimReport.ts";
import {oncePerPageRun} from "@/entrypoints/utils/oncePerPageRun.ts";
import {browser} from "wxt/browser";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {FreeGamesResponse} from "@/entrypoints/types/freeGamesResponse.ts";
import {closeCurrentTab, onClaimMessage} from "@/entrypoints/utils/contentMessaging.ts";
import {detectAndRecordLoginState} from "@/entrypoints/utils/loginState.ts";
import {MessageRequest} from "@/entrypoints/types/messageRequest.ts";
import {readSteamKeyResult, SteamKeyResult} from "@/entrypoints/utils/steamKeyActivation.ts";
import {parseSteamFreeLicenseOutcome} from "@/entrypoints/utils/steamFreeLicense.ts";
import {
    isSteamAgeCheckPage,
    markAgeCheckPassed,
    parseSteamAgeCheckOutcome,
    takeAgeCheckMark
} from "@/entrypoints/utils/steamAgeCheck.ts";
import type {HealthProblem} from "@/entrypoints/utils/health.ts";
import {isPricedSearchRow, readRowTraits} from "@/entrypoints/utils/steamGames.ts";
import {readSteamCountry} from "@/entrypoints/utils/steamTraits.ts";
import {
    waitForAllElements,
    waitForElement,
    waitForPageLoad
} from "@/entrypoints/utils/helpers.ts";

const KEY_RESULT_TIMEOUT_MS = 20_000;
// Steam reloads the game's page once its age check is answered; a tab still
// on the check after this has gone nowhere.
const AGE_CHECK_ANSWER_TIMEOUT_MS = 30_000;

export default defineContentScript({
    matches: ['https://store.steampowered.com/*'],
    main(_: any) {
        if (!oncePerPageRun('_mySteamContentScriptInjected' as keyof Window)) {
            return;
        }
        // On every store page, so a sign-in through the popup's "Log in" link settles the
        // indicator. Not awaited here, so it can't delay or fail a claim.
        const loginStateDetected = detectAndRecordLoginState(Platforms.Steam);
        onClaimMessage({ getFreeGames: getFreeGamesList, claimGames: () => claimCurrentFreeGame() });
        // A claim tab that answered Steam's age check lands here again, and the claim goes on.
        const sessionStore = pageSessionStorage();
        if (sessionStore && takeAgeCheckMark(sessionStore, location.href, Date.now())) {
            void claimCurrentFreeGame(true);
        }
        browser.runtime.onMessage.addListener((request: MessageRequest) => {
            if (request.target === "content" && request.action === "activateSteamKey") {
                void activateKey(typeof request.data?.title === "string" ? request.data.title : "");
            }
        });

        // For an IndieGala gift key. The background kept the key before opening this tab, so a
        // report that never arrives loses nothing.
        async function activateKey(title: string) {
            try {
                await waitForPageLoad();
                const key = document.querySelector<HTMLInputElement>("#product_key")?.value.trim() ?? "";
                const result = key ? await submitKey() : notOnActivationPage();
                await browser.runtime.sendMessage({
                    target: "background",
                    action: "steamKeyResult",
                    data: { key: key || keyFromUrl(), title, ...result },
                });
            } catch (error: unknown) {
                console.error("[steam] key activation couldn't finish:", error);
            } finally {
                await closeCurrentTab();
            }
        }

        // Steam's Continue is a javascript: link a content script's click
        // can't run, so the background calls RegisterProductKey in the page.
        async function submitKey(): Promise<SteamKeyResult> {
            let isSubmitted = false;
            try {
                isSubmitted = await browser.runtime.sendMessage({ target: "background", action: "steamRegisterKey" }) === true;
            } catch (error: unknown) {
                console.error("[steam] couldn't submit the key:", error);
            }
            if (!isSubmitted) return { outcome: "failed", products: [], message: "Steam's activation form changed" };
            const deadline = Date.now() + KEY_RESULT_TIMEOUT_MS;
            while (Date.now() < deadline) {
                const result = readSteamKeyResult(document);
                if (result) return result;
                await new Promise((resolve) => setTimeout(resolve, 250));
            }
            return { outcome: "failed", products: [], message: "Steam didn't answer" };
        }

        // Signed out, Steam sends the activation link to its login page.
        function notOnActivationPage(): SteamKeyResult {
            return location.pathname.startsWith("/login")
                ? { outcome: "signed-out", products: [], message: "" }
                : { outcome: "failed", products: [], message: "Steam's activation page changed" };
        }

        // The login page keeps the activation link in its redir parameter.
        function keyFromUrl(): string {
            try {
                const redir = new URLSearchParams(location.search).get("redir") ?? location.href;
                return new URL(redir, location.origin).searchParams.get("key") ?? "";
            } catch {
                return "";
            }
        }

        async function getFreeGamesList() {
            await waitForPageLoad();
            const games = document.querySelector('div#search_result_container');
            const freeGames = games?.querySelectorAll('a.search_result_row:not(.ds_owned)') as NodeListOf<HTMLAnchorElement>;
            const loginState = await loginStateDetected;
            let gamesArr: FreeGame[] = [];
            freeGames?.forEach((freeGame) => {
                if (isPricedSearchRow(freeGame)) return;
                const newFreeGame = {
                    link: freeGame.href ?? '',
                    img: freeGame.getElementsByTagName('img')[0]?.src ?? '',
                    title: freeGame.querySelector('span.title')?.textContent?.trim() ?? '',
                    platform: Platforms.Steam,
                    traits: readRowTraits(freeGame)
                };
                gamesArr.push(newFreeGame);
            });
            if (gamesArr.length === 0) {
                await closeCurrentTab();
                return;
            }
            // The background stores the list, with what it looks up for the skip rules.
            // An inconclusive read must not block claiming, so only a definite
            // "signed out" reports loggedIn: false upstream.
            const freeGamesResponse: FreeGamesResponse = {
                freeGames: gamesArr,
                loggedIn: loginState !== false,
                country: readSteamCountry(document.querySelector('#application_config')?.getAttribute('data-config'))
            };
            await browser.runtime.sendMessage({
                target: 'background',
                action: 'claimFreeGames',
                data: freeGamesResponse
            });
            // The background opens its own claim tabs for what this reported.
            await closeCurrentTab();
        }

        async function claimCurrentFreeGame(isAfterAgeCheck: boolean = false) {
            await waitForPageLoad();
            if (isSteamAgeCheckPage(location.href)) {
                await answerAgeCheck(isAfterAgeCheck);
                return;
            }
            const buyOptions = await waitForAllElements(document, "div.game_area_purchase_game");
            for (const buyOption of buyOptions ?? []) {
                if (buyOption && isCurrentGameFree(buyOption)) {
                    const anchor = await waitForElement(buyOption, "div.btn_addtocart a");
                    if (!anchor) continue;

                    await addFreeGame((anchor as HTMLAnchorElement).getAttribute("href") || "");
                    break;
                }
            }
            // Read from the whole page, hidden options too, so a free offer the claim couldn't use isn't called missing.
            const isFreeOfferShown = Array.from(document.querySelectorAll("div.game_area_purchase_game")).some(isCurrentGameFree);
            if (!isFreeOfferShown) await reportNoFreeOffer();
            await closeCurrentTab();
        }

        // Never throws: the tab must still close after it.
        async function reportNoFreeOffer() {
            try {
                await browser.runtime.sendMessage({ target: "background", action: "steamClaimNoFreeOffer" });
            } catch (error: unknown) {
                console.error("[steam] couldn't report the missing free offer:", error);
            }
        }

        // Answered once: shown again, or the answer leading nowhere, the claim is reported and
        // the tab closes.
        async function answerAgeCheck(isShownAgain: boolean) {
            if (isShownAgain) {
                await reportHealth("changed", "Steam's age check came back after it was answered");
                await closeCurrentTab();
                return;
            }
            const sessionStore = pageSessionStorage();
            if (sessionStore) markAgeCheckPassed(sessionStore, location.href, Date.now());
            let answer: unknown;
            try {
                answer = await browser.runtime.sendMessage({ target: "background", action: "steamPassAgeCheck" });
            } catch (error: unknown) {
                console.error("[steam] couldn't answer the age check:", error);
            }
            const outcome = parseSteamAgeCheckOutcome(answer);
            if (outcome === "sent") {
                // Steam's reload ends this script; still running means it didn't come.
                await new Promise((resolve) => setTimeout(resolve, AGE_CHECK_ANSWER_TIMEOUT_MS));
                await reportHealth("changed", "Steam didn't open the game's page after its age check");
            } else {
                await reportHealth("changed", outcome === "no-form"
                    ? "Steam's age check has no View Page button"
                    : "couldn't answer Steam's age check");
            }
            if (sessionStore) takeAgeCheckMark(sessionStore, location.href, Date.now());
            await closeCurrentTab();
        }

        // The page's per-tab storage, which a page can block.
        function pageSessionStorage(): Storage | null {
            try {
                return window.sessionStorage;
            } catch {
                return null;
            }
        }

        // "Add to Account" submits a form and navigates, so closing the tab right after would
        // cancel it; the background sends the form and answers once Steam has.
        async function addFreeGame(href: string) {
            const match = href.match(/^javascript:\s*addToCart\(\s*(\d+)\s*\)\s*;?\s*$/i);
            if (!match) {
                await reportHealth("changed", "Add to Account is no addToCart link");
                return;
            }
            let answer: unknown;
            try {
                answer = await browser.runtime.sendMessage({
                    target: "background",
                    action: "steamAddFreeLicense",
                    data: { subId: Number(match[1]) },
                });
            } catch (error: unknown) {
                console.error("[steam] couldn't add the free game:", error);
            }
            const outcome = parseSteamFreeLicenseOutcome(answer);
            if (outcome === "sent") {
                await reportClaimConfirmed({platform: Platforms.Steam});
                await reportHealth();
            } else if (outcome === "no-form") {
                await reportHealth("changed", "no free-license form for Add to Account");
            } else if (outcome === "failed") {
                await reportHealth("network", "Steam didn't answer Add to Account");
            }
            // "signed-out": the page's header has recorded that already.
        }

        // Never throws: the tab must still close after it.
        async function reportHealth(problem?: HealthProblem, note?: string) {
            try {
                await browser.runtime.sendMessage({
                    target: "background",
                    action: "reportHealth",
                    data: { platform: Platforms.Steam, problem, note },
                });
            } catch (error: unknown) {
                console.error("[steam] couldn't report the claim outcome:", error);
            }
        }

        function isCurrentGameFree(el: { querySelector: (arg0: string) => any; }): boolean {
            let gamePrice = el?.querySelector('div.game_purchase_action_bg');
            return gamePrice?.querySelector('div.discount_pct')?.textContent?.trim() === '-100%';
        }
    },
});
