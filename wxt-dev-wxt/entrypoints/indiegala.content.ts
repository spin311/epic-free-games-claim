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
import { findAdultCheckConfirm, getRndInteger, incrementCounter, realClick, wait, waitForPageLoad } from "@/entrypoints/utils/helpers.ts";
import { runtimeContentScriptOptions } from "@/entrypoints/utils/runtimeContentScripts.ts";

const { matches, runAt, allFrames, registration } = runtimeContentScriptOptions('indiegala');

// Listing is public and normally satisfied by background.ts's direct fetch; this script is the
// fallback (guaranteed cookies for claiming, a backup listing path).
export default defineContentScript({
    matches, runAt, allFrames, registration,
    main(_: any) {
        if (!oncePerPageRun('_myIndieGalaContentScriptInjected' as keyof Window)) {
            return;
        }
        // On every freebies page, not just the extension's own tabs, like
        // Epic's and Steam's: a visit after signing in is what clears a stored
        // "signed out". Never awaited here, so it can't delay a claim.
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

            // The background stores the popup's list from this, as its own
            // listing does, and decides the claims from its records.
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
            await closeCurrentTab();
        }

        // Runs on the product page the background opened, so the product id and CSRF token come from the
        // live DOM.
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
            if (outcome === "claimed") await incrementCounter();
        }

        // Tells the background whether this freebie is done (INDIEGALA_CLAIMED_KEY); without it the freebie
        // is claimed again. Never throws: the tab must still close after it.
        async function reportClaim(report: ClaimReport) {
            try {
                await browser.runtime.sendMessage({ target: 'background', action: 'indieGalaClaimResult', data: { outcome: report } });
            } catch (error: unknown) {
                console.error("[indiegala] could not report the claim:", error);
            }
        }

        // Mature-content freebies cover the page with a click-blocking overlay. The claim is a plain fetch()
        // and doesn't need it gone, but a manually opened tab would sit on the gate forever.
        async function dismissAdultCheck() {
            const confirm = findAdultCheckConfirm(document);
            if (!confirm) return;
            await wait(getRndInteger(100, 500));
            realClick(confirm);
        }
    },
});
