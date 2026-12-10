import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {act, createElement} from "react";
import {createRoot, type Root} from "react-dom/client";
import {fakeBrowser} from "wxt/testing";
import {browser} from "wxt/browser";
import PendingRedemptions from "./PendingRedemptions";
import {t} from "@/entrypoints/utils/i18n";

const entry = (code: string) => ({code, platform: "GOG", title: `Game ${code}`,
    redeemUrl: `https://www.gog.com/redeem?extCode=${code}`, addedAt: new Date().toISOString()});

describe("pending redemption popup updates", () => {
    let root: Root;
    let container: HTMLDivElement;
    beforeEach(() => {
        fakeBrowser.reset();
        vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
    });
    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it("shows new background fallbacks while open and dismisses one key without rewriting the array", async () => {
        await fakeBrowser.storage.local.set({pendingRedemptions: [entry("AAA")]});
        await act(async () => root.render(createElement(PendingRedemptions)));
        await act(async () => { await fakeBrowser.storage.local.set({pendingRedemptions: [entry("AAA"), entry("BBB")]}); });
        expect(container.textContent).toContain("Game BBB");
        const send = vi.spyOn(browser.runtime, "sendMessage").mockResolvedValue({ok: true} as never);
        await act(async () => (container.querySelector(`button[aria-label="${t("pendingDismiss")}"]`) as HTMLButtonElement).click());
        expect(send).toHaveBeenCalledWith({target: "background", action: "removePendingRedemption", data: {key: "AAA"}});
        // The component waits for the background's live update instead of
        // overwriting an array that may already contain another tab's code.
        expect((await fakeBrowser.storage.local.get("pendingRedemptions")).pendingRedemptions).toHaveLength(2);
        await act(async () => { await fakeBrowser.storage.local.set({pendingRedemptions: [entry("BBB")]}); });
        expect(container.textContent).not.toContain("Game AAA");
        expect(container.textContent).toContain("Game BBB");
    });
});
