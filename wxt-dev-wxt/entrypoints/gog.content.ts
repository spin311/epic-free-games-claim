import {reportClaimConfirmed} from "@/entrypoints/utils/claimReport.ts";
import {oncePerPageRun} from "@/entrypoints/utils/oncePerPageRun.ts";
import {browser} from "wxt/browser";
import {FreeGamesResponse} from "@/entrypoints/types/freeGamesResponse.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {closeCurrentTab, onClaimMessage} from "@/entrypoints/utils/contentMessaging.ts";
import {recordLoginState} from "@/entrypoints/utils/loginState.ts";
import {claimGiveaway, fetchGiveaway, fetchOwnedGameIds, hasRedeemSuccessScreen, readGogSession, storeGogGiveaway, waitForRedeemConfirmation} from "@/entrypoints/utils/gogGiveaway.ts";
import {findButtonByAnyText, setControlledInputValue, submitRedeemCode} from "@/entrypoints/utils/redeemCode.ts";
import {recordRedeemFallback, removePendingRedemption} from "@/entrypoints/utils/pendingRedemptions.ts";
import {realClick, wait, waitForElement, waitForPageLoad} from "@/entrypoints/utils/helpers.ts";
import {runtimeContentScriptOptions} from "@/entrypoints/utils/runtimeContentScripts.ts";

// Redeeming is two steps: "Continue" previews the code's product, "Redeem" adds it to the library.
// English labels, since the code arrives on GOG_REDEEM_URL, which is pinned to /en/.
const GOG_SUBMIT_LABELS = ['Continue', 'Redeem'];
const REDEEM_CONFIRM_TIMEOUT_MS = 15_000;

const { matches, runAt, allFrames, registration } = runtimeContentScriptOptions('gog');

// The giveaway requests run here because only a first-party gog.com context is sure to attach GOG's
// session cookie; the background worker can't promise that.
export default defineContentScript({
    matches, runAt, allFrames, registration,
    main(_: any) {
        if (!oncePerPageRun('_myGogContentScriptInjected' as keyof Window)) {
            return;
        }

        // A GOG-linked Prime Gaming claim lands here with the code in the URL. If Continue never becomes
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
            if (!location.pathname.includes('/redeem')) return;
            const task = await takeRedeemTask();
            if (!task) return;
            const { code, title, redeemUrl: retryUrl } = task;

            try {
                await waitForPageLoad();
                const input = await waitForElement(document, '#codeInput') as HTMLInputElement | null;
                if (!input) {
                    // Signed out, a slow load or changed markup all look alike here; the code must not be lost.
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
                    await reportClaimConfirmed({platform: Platforms.PrimeGaming, title, store: "GOG"});
                    // Clears an earlier failed attempt's entry for this code.
                    await removePendingRedemption(code);
                    await closeCurrentTab();
                    return;
                }

                if (outcome === "redeemed") {
                    console.warn("[gog] redeem flow finished without GOG confirming it; keeping the code");
                }
                // The tab stays open so the user sees what's blocking it (captcha, already used) and
                // finishes; the fallback record and clipboard copy are extra safety.
                await recordRedeemFallback(code, "GOG", title, retryUrl);
            } catch (error: unknown) {
                console.error("[gog] redeem attempt failed:", error);
                await recordRedeemFallback(code, "GOG", title, retryUrl);
            }
        }

        async function takeRedeemTask(): Promise<{ code: string; title: string; redeemUrl: string } | null> {
            try {
                const task = await browser.runtime.sendMessage({
                    target: "background",
                    action: "takeRedeemTask",
                    data: { platform: "GOG" },
                }) as { code?: unknown; title?: unknown; redeemUrl?: unknown } | null;
                if (!task || typeof task.code !== "string" || typeof task.title !== "string" || typeof task.redeemUrl !== "string") {
                    return null;
                }
                return { code: task.code, title: task.title, redeemUrl: task.redeemUrl };
            } catch {
                return null;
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
            await closeCurrentTab();
        }
    },
});
