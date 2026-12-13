import {reportClaimConfirmed} from "@/entrypoints/utils/claimReport.ts";
import { oncePerPageRun } from "@/entrypoints/utils/oncePerPageRun.ts";
import { browser } from "wxt/browser";
import { FreeGamesResponse } from "@/entrypoints/types/freeGamesResponse.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { closeCurrentTab, onClaimMessage } from "@/entrypoints/utils/contentMessaging.ts";
import { detectAndRecordLoginState } from "@/entrypoints/utils/loginState.ts";
import {
    claimFreebie,
    ClaimReport,
    extractProductId,
    fetchFreebies,
} from "@/entrypoints/utils/indieGalaGiveaway.ts";
import { findAdultCheckConfirm, getRndInteger, realClick, wait, waitForPageLoad } from "@/entrypoints/utils/helpers.ts";
import { runtimeContentScriptOptions } from "@/entrypoints/utils/runtimeContentScripts.ts";

const { matches, runAt, allFrames, registration } = runtimeContentScriptOptions('indiegala');

// background.ts lists freebies with its own fetch; this script is the fallback listing and the
// claim path, since the page is sure to carry IndieGala's cookies.
export default defineContentScript({
    matches, runAt, allFrames, registration,
    main(_: any) {
        if (!oncePerPageRun('_myIndieGalaContentScriptInjected' as keyof Window)) {
            return;
        }
        // On every freebies page, not just the extension's tabs: a visit after signing in is what
        // clears a stored "signed out". Not awaited, so it can't delay a claim.
        const loginStateDetected = detectAndRecordLoginState(Platforms.IndieGala);
        onClaimMessage({ getFreeGames: getFreeGamesList, claimGames: claimCurrentFreebie });

        async function getFreeGamesList() {
            await waitForPageLoad();
            const loginState = await loginStateDetected;

            let freebies;
            try {
                freebies = await fetchFreebies();
            } catch (error: unknown) {
                console.error("[indiegala] freebies list fetch failed:", error);
                await closeCurrentTab();
                return;
            }
            if (freebies.length === 0) {
                await closeCurrentTab();
                return;
            }

            // The background stores this as the popup's list and decides claims from its own records.
            const gamesArr = freebies.map((f) => f.game);
            const freeGamesResponse: FreeGamesResponse = {
                freeGames: gamesArr,
                loggedIn: loginState !== false,
            };
            await browser.runtime.sendMessage({
                target: 'background',
                action: 'claimFreeGames',
                data: freeGamesResponse,
            });
            // The background opens its own claim tab per freebie.
            await closeCurrentTab();
        }

        // Runs on the product page background.ts opened, whose DOM holds the product id and CSRF token.
        // The tab closes whatever happens: nothing else would close it.
        async function claimCurrentFreebie() {
            try {
                await claimAndReport();
            } finally {
                await closeCurrentTab();
            }
        }

        async function claimAndReport() {
            await waitForPageLoad();
            await dismissAdultCheck();

            const csrfToken = document.querySelector('input[name="csrfmiddlewaretoken"]')?.getAttribute('value');
            const productId = extractProductId(document.documentElement.outerHTML);
            const slug = location.pathname.replace(/^\/+|\/+$/g, '');

            if (!csrfToken || !productId || !slug) {
                console.error("[indiegala] could not determine product identity from the current page");
                await reportClaim("unreadable");
                return;
            }

            const outcome = await claimFreebie(productId, slug, csrfToken);
            // Reported before the counter, which can fail on its own.
            await reportClaim(outcome);
            if (outcome === "claimed") await reportClaimConfirmed({platform: Platforms.IndieGala});
        }

        // Without this report the background claims the freebie again. Never throws: the tab must
        // still close after it.
        async function reportClaim(report: ClaimReport) {
            try {
                await browser.runtime.sendMessage({ target: 'background', action: 'indieGalaClaimResult', data: { outcome: report } });
            } catch (error: unknown) {
                console.error("[indiegala] could not report the claim:", error);
            }
        }

        // The claim's fetch doesn't need the mature-content gate gone; dismissing it acts like a
        // visitor and keeps a manually opened tab from sitting on the gate.
        async function dismissAdultCheck() {
            const confirm = findAdultCheckConfirm(document);
            if (!confirm) return;
            await wait(getRndInteger(100, 500));
            realClick(confirm);
        }
    },
});
