import {reportClaimConfirmed} from "@/entrypoints/utils/claimReport.ts";
import {oncePerPageRun} from "@/entrypoints/utils/oncePerPageRun.ts";
import {browser} from "wxt/browser";
import {FreeGamesResponse} from "@/entrypoints/types/freeGamesResponse.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {closeCurrentTab, onClaimMessage} from "@/entrypoints/utils/contentMessaging.ts";
import {recordLoginState} from "@/entrypoints/utils/loginState.ts";
import {claimGiveaway, fetchGiveaway, fetchOwnedGameIds, hasRedeemSuccessScreen, readGogSession, readRedeemRefusal, storeGogGiveaway, waitForRedeemConfirmation} from "@/entrypoints/utils/gogGiveaway.ts";
import {findButtonByAnyText, setControlledInputValue, submitRedeemCode} from "@/entrypoints/utils/redeemCode.ts";
import {readRedeemCode} from "@/entrypoints/utils/redeemHandoff.ts";
import {recordRedeemFallback, removePendingRedemption} from "@/entrypoints/utils/pendingRedemptions.ts";
import {realClick, wait, waitForElement, waitForPageLoad} from "@/entrypoints/utils/helpers.ts";
import {runtimeContentScriptOptions} from "@/entrypoints/utils/runtimeContentScripts.ts";

// Redeeming is two steps: "Continue" previews the code's product, "Redeem" adds it to the library.
// English labels, since the code arrives on GOG_REDEEM_URL, which is pinned to /en/.
const GOG_SUBMIT_LABELS = ['Continue', 'Redeem'];
const REDEEM_CONFIRM_TIMEOUT_MS = 15_000;
const USER_REDEEM_TIMEOUT_MS = 10 * 60_000;
const SESSION_POLL_MS = 5_000;

const { matches, runAt, allFrames, registration } = runtimeContentScriptOptions('gog');

// The giveaway requests run here because only a first-party gog.com context is sure to attach GOG's
// session cookie; the background worker can't promise that.
export default defineContentScript({
    matches, runAt, allFrames, registration,
    main(_: any) {
        if (!oncePerPageRun('_myGogContentScriptInjected' as keyof Window)) {
            return;
        }

        // A GOG-linked Prime Gaming claim lands here with its code handed over (redeemHandoff.ts). If Continue never becomes
        // clickable (a Turnstile challenge, say), the tab stays open for the user.
        void redeemCurrentCode();
        void recordGogSession();

        onClaimMessage({getFreeGames: getFreeGamesList, claimGames: claimCurrentGiveaway});

        // The worker's own check may go out without GOG's cookie, so only a gog.com page settles it.
        async function recordGogSession() {
            try {
                await recordLoginState(Platforms.GOG, await readGogSession());
            } catch (error: unknown) {
                console.warn("[gog] couldn't record the sign-in state:", error);
            }
        }

        async function redeemCurrentCode() {
            // Captured before submitting: GOG's SPA rewrites the URL once Continue is clicked, and the
            // retry link needs the clean one.
            const retryUrl = location.href;
            const handedOver = await readRedeemCode("GOG", retryUrl);
            if (!handedOver) return;
            const { code, title } = handedOver;

            try {
                await waitForPageLoad();
                // Signed out, GOG's form only leads to its login, which may or may not reload this page.
                if (await readGogSession() === false) {
                    await recordRedeemFallback(code, "GOG", title, retryUrl, "pendingReasonGogSignedOut");
                    if (!await waitForSession()) return;
                }
                const input = await waitForElement(document, '#codeInput') as HTMLInputElement | null;
                if (!input) {
                    // A slow load or changed markup: the code must not be lost.
                    await recordRedeemFallback(code, "GOG", title, retryUrl);
                    return;
                }

                // The button flow alone can't tell a real redeem from GOG's UI moving between steps.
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
                // The button flow is only a hint: "redeemed" gets the full wait for GOG to confirm, anything
                // else one look in case GOG's success screen is up anyway.
                const isRedeemed = await waitForRedeemConfirmation(
                    ownedBefore,
                    () => fetchOwnedGameIds(),
                    () => hasRedeemSuccessScreen(document),
                    wait,
                    outcome === "redeemed" ? REDEEM_CONFIRM_TIMEOUT_MS : 0,
                );

                if (isRedeemed) {
                    await finishRedeem(code, title);
                    return;
                }

                if (outcome === "redeemed") {
                    console.warn("[gog] redeem flow finished without GOG confirming it; keeping the code");
                }
                // The tab stays open so the user sees what's blocking it (captcha, already used) and
                // finishes; the fallback record and clipboard copy are extra safety.
                await recordRedeemFallback(code, "GOG", title, retryUrl, readRedeemRefusal(document));
                const isShown = () => hasRedeemSuccessScreen(document);
                if (await waitForRedeemConfirmation(null, fetchOwnedGameIds, isShown, wait, USER_REDEEM_TIMEOUT_MS)) await finishRedeem(code, title);
            } catch (error: unknown) {
                console.error("[gog] redeem attempt failed:", error);
                await recordRedeemFallback(code, "GOG", title, retryUrl);
            }
        }

        async function waitForSession(): Promise<boolean> {
            const deadline = Date.now() + USER_REDEEM_TIMEOUT_MS;
            while (Date.now() < deadline) {
                await wait(SESSION_POLL_MS);
                if (await readGogSession() !== true) continue;
                await recordLoginState(Platforms.GOG, true);
                return true;
            }
            return false;
        }

        async function finishRedeem(code: string, title: string) {
            // First, so the badge the claim updates doesn't count a waiting code.
            await removePendingRedemption(code);
            await reportClaimConfirmed({platform: Platforms.PrimeGaming, title, store: "GOG"});
            await closeCurrentTab();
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
            // The game comes from the public homepage, so it's listed either way.
            const game = await storeGogGiveaway(lookup.game);
            if (lookup.unauthorized || !game || game.claimed === true) {
                await closeCurrentTab();
                return;
            }

            const gamesArr = [game];

            const freeGamesResponse: FreeGamesResponse = {
                freeGames: gamesArr,
                loggedIn: true
            };

            await browser.runtime.sendMessage({
                target: 'background',
                action: 'claimFreeGames',
                data: freeGamesResponse
            });
            // The background opens its own claim tab for what this reported.
            await closeCurrentTab();
        }

        async function reportAlreadyClaimed() {
            try {
                await browser.runtime.sendMessage({target: "background", action: "gogAlreadyClaimed"});
            } catch (error: unknown) {
                console.warn("[gog] couldn't mark the giveaway claimed:", error);
            }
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
            // "already-claimed" is not a new game, so it doesn't raise the counter.
            if (outcome === "claimed") await reportClaimConfirmed({platform: Platforms.GOG});
            if (outcome === "already-claimed") await reportAlreadyClaimed();
            await closeCurrentTab();
        }
    },
});
