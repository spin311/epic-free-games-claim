import {browser} from "wxt/browser";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {recordLoginState} from "@/entrypoints/utils/loginState.ts";
import {closeCurrentTab, onClaimMessage} from "@/entrypoints/utils/contentMessaging.ts";
import {reportClaimConfirmed} from "@/entrypoints/utils/claimReport.ts";
import {wait, waitForPageLoad} from "@/entrypoints/utils/helpers.ts";
import {readMonthlyGames, redeemMetaGame} from "@/entrypoints/utils/metaGames.ts";
import {oncePerPageRun} from "@/entrypoints/utils/oncePerPageRun.ts";
import {runtimeContentScriptOptions} from "@/entrypoints/utils/runtimeContentScripts.ts";

const { matches, runAt, allFrames, registration } = runtimeContentScriptOptions('meta');

const LIST_ATTEMPTS = 40;

// Claims only when the background asks, in a tab it opened.
export default defineContentScript({
    matches, runAt, allFrames, registration,
    main(_: any) {
        if (!oncePerPageRun('_myMetaContentScriptInjected' as keyof Window)) {
            return;
        }

        onClaimMessage({getFreeGames: listMonthlyGames, claimGames: redeemShownGame});

        // The user's own visit (the popup's "Log in") records the sign-in: no run or recheck would.
        void recordSignIn();

        async function recordSignIn() {
            const games = await readRenderedGames();
            if (games?.some((game) => game.claimed !== undefined)) await recordLoginState(Platforms.Meta, true);
        }

        async function listMonthlyGames() {
            const games = await readRenderedGames();
            await browser.runtime.sendMessage({target: 'background', action: 'metaListing', data: {games}});
            await closeCurrentTab();
        }

        // Product pages have no monthly section, so only the Horizon+ page is waited for.
        async function readRenderedGames() {
            if (!location.pathname.includes("/meta-horizon-plus")) return null;
            await waitForPageLoad();
            // The store renders after load.
            let games = readMonthlyGames(document);
            for (let i = 0; i < LIST_ATTEMPTS && !games?.some((game) => game.claimed !== undefined); i++) {
                await wait(500);
                games = readMonthlyGames(document);
            }
            return games;
        }

        async function redeemShownGame() {
            await waitForPageLoad();
            const outcome = await redeemMetaGame(document);
            if (outcome === "claimed") await reportClaimConfirmed({platform: Platforms.Meta});
            await browser.runtime.sendMessage({target: 'background', action: 'metaClaimResult', data: {outcome}});
            await closeCurrentTab();
        }
    },
});
