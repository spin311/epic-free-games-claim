import { oncePerPageRun } from "@/entrypoints/utils/oncePerPageRun.ts";
import { browser } from "wxt/browser";
import { MessageRequest } from "@/entrypoints/types/messageRequest.ts";
import { setStorageItem } from "@/entrypoints/hooks/useStorage.ts";
import { closeCurrentTab } from "@/entrypoints/utils/contentMessaging.ts";
import { findSpinButton, isWheelResultShown, parseWheelPrize, StoredWheelPrize, WheelPrize } from "@/entrypoints/utils/indieGalaWheel.ts";
import { getRndInteger, realClick, wait, waitForPageLoad } from "@/entrypoints/utils/helpers.ts";
import { runtimeContentScriptOptions } from "@/entrypoints/utils/runtimeContentScripts.ts";
import { detectAndRecordLoginState, readIndieGalaLoginState } from "@/entrypoints/utils/loginState.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { findPasscodeInput, findRevealButton, giftKeyContainers, GiftKey, readGiftKeys } from "@/entrypoints/utils/indieGalaGifts.ts";

const { matches, runAt, allFrames, registration } = runtimeContentScriptOptions('indiegalaWheel');

// The daily wheel lives on the main site, not freebies.indiegala.com, and answers its own "spinWheel"
// message instead of the getFreeGames/claimGames pair.
export default defineContentScript({
    matches, runAt, allFrames, registration,
    main(_: any) {
        if (!oncePerPageRun('_myIndieGalaWheelContentScriptInjected' as keyof Window)) {
            return;
        }
        // The extension's only script on www.indiegala.com, where the popup's "Log in" link lands, so it
        // records the session too. Not awaited: the spin doesn't wait for it.
        void detectAndRecordLoginState(Platforms.IndieGala);

        browser.runtime.onMessage.addListener((request: MessageRequest) => {
            if (request.target !== "content") return;
            if (request.action === "spinWheel") {
                void spinWheel();
            } else if (request.action === "revealGiftKey") {
                void revealGiftKeys(typeof request.data?.password === "string" ? request.data.password : null);
            }
        });

        async function spinWheel() {
            await waitForPageLoad();

            // The page shows the widget only while today's spin is available, so no button means nothing to do.
            const button = await waitForSpinButton();
            if (!button) {
                // No wheel for a signed-out visitor either: the spin is still to come once signed in (the
                // signed-in menu is filled in by the time this wait is over).
                if (readIndieGalaLoginState(document) !== true) await sendToBackground("wheelSignedOut", null);
                await closeCurrentTab();
                return;
            }

            await wait(getRndInteger(100, 500));
            realClick(button);

            // The page's own script owns the redeem call and the (cosmetic)
            // 5s spin animation before it reveals the prize it already chose.
            const prize = await waitForWheelPrize();
            if (!prize) {
                console.error("[indiegala-wheel] spin clicked but no prize appeared in time");
                await closeCurrentTab();
                return;
            }

            const storedPrize: StoredWheelPrize = { ...prize, wonAt: new Date().toISOString() };
            await setStorageItem("indieGalaWheelLastPrize", storedPrize);
            // The prize shows while the page's redeem call is still on its way, so closing now could cut it
            // off and lose the prize. The result card shows once it's done.
            await waitForResultShown();
            await sendToBackground("wheelSpun", { label: prize.label });
            await closeCurrentTab();
        }

        // The tab closes either way; the background keeps whatever couldn't be read.
        async function revealGiftKeys(password: string | null) {
            await waitForPageLoad();
            for (const container of giftKeyContainers(document)) {
                if (readGiftKeys(container)[0]?.key) continue;
                const button = findRevealButton(container);
                if (!button) continue;
                const passcode = findPasscodeInput(container);
                if (passcode && password) passcode.value = password;
                await wait(getRndInteger(100, 400));
                realClick(button);
                await waitForKey(container);
            }
            const keys: GiftKey[] = readGiftKeys(document);
            await sendToBackground("giftKeysRead", { giftUrl: location.href, keys });
            await closeCurrentTab();
        }

        async function waitForKey(container: HTMLElement, timeoutMs = 10_000, intervalMs = 250): Promise<void> {
            const deadline = Date.now() + timeoutMs;
            while (Date.now() < deadline && !readGiftKeys(container)[0]?.key) {
                await wait(intervalMs);
            }
        }

        async function waitForResultShown(timeoutMs = 10_000, intervalMs = 250): Promise<void> {
            const deadline = Date.now() + timeoutMs;
            while (Date.now() < deadline && !isWheelResultShown(document)) {
                await wait(intervalMs);
            }
        }

        // Never throws: the tab must still close after it.
        async function sendToBackground(action: string, data: unknown) {
            try {
                await browser.runtime.sendMessage({ target: "background", action, data });
            } catch (error: unknown) {
                console.error(`[indiegala-wheel] couldn't send ${action}:`, error);
            }
        }

        async function waitForSpinButton(timeoutMs = 10_000, intervalMs = 250): Promise<HTMLButtonElement | null> {
            const deadline = Date.now() + timeoutMs;
            while (Date.now() < deadline) {
                const button = findSpinButton(document);
                if (button) return button;
                await wait(intervalMs);
            }
            return null;
        }

        async function waitForWheelPrize(timeoutMs = 8_000, intervalMs = 250): Promise<WheelPrize | null> {
            const deadline = Date.now() + timeoutMs;
            while (Date.now() < deadline) {
                const prize = parseWheelPrize(document);
                if (prize) return prize;
                await wait(intervalMs);
            }
            return null;
        }
    },
});
