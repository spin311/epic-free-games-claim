import {browser} from "wxt/browser";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {recordLoginState} from "@/entrypoints/utils/loginState.ts";
import {closeCurrentTab, onClaimMessage} from "@/entrypoints/utils/contentMessaging.ts";
import {reportClaimConfirmed} from "@/entrypoints/utils/claimReport.ts";
import {wait, waitForPageLoad} from "@/entrypoints/utils/helpers.ts";
import {readCatalogueLinks, readHorizonGames, redeemMetaGame} from "@/entrypoints/utils/metaGames.ts";
import {oncePerPageRun} from "@/entrypoints/utils/oncePerPageRun.ts";
import {runtimeContentScriptOptions} from "@/entrypoints/utils/runtimeContentScripts.ts";

const { matches, runAt, allFrames, registration } = runtimeContentScriptOptions('meta');

const LIST_ATTEMPTS = 40;
const SETTLE_MS = 2000;

// Claims only when the background asks, in a tab it opened.
export default defineContentScript({
    matches, runAt, allFrames, registration,
    main(_: any) {
        if (!oncePerPageRun('_myMetaContentScriptInjected' as keyof Window)) {
            return;
        }

        onClaimMessage({getFreeGames: listGames, claimGames: redeemShownGame});

        // The user's own visit (the popup's "Log in") records the sign-in: no run or recheck would.
        void recordSignIn();

        async function recordSignIn() {
            const games = await readRenderedGames();
            if (games?.length) await recordLoginState(Platforms.Meta, true);
        }

        async function listGames() {
            const games = await readRenderedGames();
            // Only the Horizon+ page leads on: a catalogue page is the end of it.
            const catalogues = isHorizonPage() ? readCatalogueLinks(document) : undefined;
            await browser.runtime.sendMessage({target: 'background', action: 'metaListing', data: {games, catalogues}});
            await closeCurrentTab();
        }

        function isHorizonPage() {
            return location.pathname.includes("/meta-horizon-plus");
        }

        // A product page shows related cards only, so it isn't read.
        async function readRenderedGames() {
            if (!isHorizonPage() && !location.pathname.includes("/experiences/section/")) return null;
            await waitForPageLoad();
            // The store renders after load.
            for (let i = 0; i < LIST_ATTEMPTS && !readHorizonGames(document)?.length; i++) await wait(500);
            // The sections may not all appear at once.
            await wait(SETTLE_MS);
            return readHorizonGames(document);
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
