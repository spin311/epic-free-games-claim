import {oncePerPageRun} from "@/entrypoints/utils/oncePerPageRun.ts";
import {browser} from "wxt/browser";
import {FreeGamesResponse} from "@/entrypoints/types/freeGamesResponse.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {setStorageItem} from "@/entrypoints/hooks/useStorage.ts";
import {closeCurrentTab, onClaimMessage} from "@/entrypoints/utils/contentMessaging.ts";
import {recordLoginState} from "@/entrypoints/utils/loginState.ts";
import {claimGiveaway, fetchGiveaway, fetchOwnedGameIds, hasRedeemSuccessScreen, waitForRedeemConfirmation} from "@/entrypoints/utils/gogGiveaway.ts";
import {extractRedeemCodeParam, extractRedeemTitleParam, findButtonByAnyText, setControlledInputValue, submitRedeemCode} from "@/entrypoints/utils/redeemCode.ts";
import {recordRedeemFallback, removePendingRedemption} from "@/entrypoints/utils/pendingRedemptions.ts";
import {incrementCounter, realClick, wait, waitForElement, waitForPageLoad} from "@/entrypoints/utils/helpers.ts";
import {runtimeContentScriptOptions} from "@/entrypoints/utils/runtimeContentScripts.ts";

// Redeeming is two steps: "Continue" previews the code's product, then a separate "Redeem" button
// adds it to the library. English labels: the code arrives on GOG_REDEEM_URL, pinned to /en/.
const GOG_SUBMIT_LABELS = ['Continue', 'Redeem'];
const REDEEM_CONFIRM_TIMEOUT_MS = 15_000;

const { matches, runAt, allFrames, registration } = runtimeContentScriptOptions('gog');

// Unlike the Epic and Steam scripts this never touches the page's DOM: GOG exposes the giveaway as
// JSON. It exists so the requests run in a first-party gog.com context, where the session cookie is
// attached; the background service worker cannot promise that.
export default defineContentScript({
    matches, runAt, allFrames, registration,
    main(_: any) {
        if (!oncePerPageRun('_myGogContentScriptInjected' as keyof Window)) {
            return;
        }

        // A GOG-linked Prime Gaming claim lands here with the code in the URL. A normal signed-in session
        // redeems without an interactive Turnstile challenge, so this fills the code and clicks Continue
        // itself. If Continue never becomes clickable it stops and leaves the tab open rather than try to
        // solve the challenge.
        void redeemCurrentCode();

        onClaimMessage({getFreeGames: getFreeGamesList, claimGames: claimCurrentGiveaway});

        async function redeemCurrentCode() {
            const code = extractRedeemCodeParam(location.search);
            if (!code) return;
            const title = extractRedeemTitleParam(location.search) ?? "GOG game";
            // Captured before submitRedeemCode runs: GOG's SPA rewrites the URL once Continue is clicked, so this
            // is the last point where location.href is the clean retry link.
            const retryUrl = location.href;

            try {
                await waitForPageLoad();
                const input = await waitForElement(document, '#codeInput') as HTMLInputElement | null;
                if (!input) {
                    // No signal on why: signed out (GOG's sign-in state can't be read reliably from this DOM, see
                    // loginState.ts), a slow load, or changed markup. Whatever the cause, the code must not be lost.
                    await recordRedeemFallback(code, "GOG", title, retryUrl);
                    return;
                }

                // Snapshot taken before submitting: the button flow alone can't
                // tell a real redeem from GOG's UI just moving between steps.
                const ownedBefore = await fetchOwnedGameIds();
                if (!ownedBefore) {
                    console.warn("[gog] couldn't snapshot owned games; only GOG's success screen can confirm this redeem");
                }
                const outcome = await submitRedeemCode(
                    code,
                    input,
                    () => findButtonByAnyText(document, GOG_SUBMIT_LABELS),
                    setControlledInputValue,
                    realClick,
                    wait,
                );
                // The button flow is only a hint either way: a "redeemed" one
                // gets the full wait for GOG to confirm, a "not-redeemed" one
                // still gets a single look in case GOG's success screen is up
                // anyway.
                const isRedeemed = await waitForRedeemConfirmation(
                    ownedBefore,
                    () => fetchOwnedGameIds(),
                    () => hasRedeemSuccessScreen(document),
                    wait,
                    outcome === "redeemed" ? REDEEM_CONFIRM_TIMEOUT_MS : 0,
                );

                if (isRedeemed) {
                    await incrementCounter();
                    // Clears an earlier failed attempt's leftover entry for this code.
                    await removePendingRedemption(code);
                    await closeCurrentTab();
                    return;
                }

                if (outcome === "redeemed") {
                    console.warn("[gog] redeem flow finished without GOG confirming it; keeping the code");
                }
                // Not confirmed redeemed: leave the tab where it is so the user can see what blocks it (captcha,
                // already used, ...) and finish redeeming themselves.
                await recordRedeemFallback(code, "GOG", title, retryUrl);
            } catch (error: unknown) {
                console.error("[gog] redeem attempt failed:", error);
                await recordRedeemFallback(code, "GOG", title, retryUrl);
            }
        }

        async function getFreeGamesList() {
            await waitForPageLoad();

            let lookup;
            try {
                lookup = await fetchGiveaway();
            } catch (error: unknown) {
                console.error("[gog] giveaway status lookup failed:", error);
                await closeCurrentTab();
                return;
            }

            // Here a 401 is authoritative: the request went out from gog.com
            // itself, so a rejected session really is a signed-out user.
            await recordLoginState(Platforms.GOG, !lookup.unauthorized);
            // The game comes from the public homepage, so it's listed either
            // way; no giveaway running clears the last one.
            await setStorageItem("gogGames", lookup.game ? [lookup.game] : []);
            if (lookup.unauthorized || !lookup.game || lookup.isClaimed) {
                await closeCurrentTab();
                return;
            }

            const gamesArr = [lookup.game];

            const freeGamesResponse: FreeGamesResponse = {
                freeGames: gamesArr,
                loggedIn: true
            };

            await browser.runtime.sendMessage({
                target: 'background',
                action: 'claimFreeGames',
                data: freeGamesResponse
            });
            await closeCurrentTab();
        }

        async function claimCurrentGiveaway() {
            await waitForPageLoad();

            const outcome = await claimGiveaway();
            if (outcome === "unauthorized") {
                await recordLoginState(Platforms.GOG, false);
                await closeCurrentTab();
                return;
            }

            await recordLoginState(Platforms.GOG, true);
            // "already-claimed" is a success for the user but not a new game, so
            // it must not inflate the claimed counter.
            if (outcome === "claimed") await incrementCounter();
            await closeCurrentTab();
        }
    },
});
