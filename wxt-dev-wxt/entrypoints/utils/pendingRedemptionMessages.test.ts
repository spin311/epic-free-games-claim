import {beforeEach, describe, expect, it, vi} from "vitest";
import {fakeBrowser} from "wxt/testing";
import {browser} from "wxt/browser";
import {addPendingRedemption, removePendingRedemption} from "./pendingRedemptionMessages";

beforeEach(() => { fakeBrowser.reset(); vi.restoreAllMocks(); });

describe("cross-context pending redemption messages", () => {
    it("sends an entry to the background instead of replacing its shared storage array", async () => {
        const send = vi.spyOn(browser.runtime, "sendMessage").mockResolvedValue({ok: true} as never);
        const entry = {code: "AAA", platform: "GOG" as const, title: "Game", redeemUrl: "https://www.gog.com/redeem", addedAt: new Date().toISOString()};
        await addPendingRedemption(entry);
        expect(send).toHaveBeenCalledWith({target: "background", action: "addPendingRedemption", data: {entry}});
        expect((await fakeBrowser.storage.local.get("pendingRedemptions")).pendingRedemptions).toBeUndefined();
    });

    it("passes only the dismissed identity, including code-less offer URLs", async () => {
        const send = vi.spyOn(browser.runtime, "sendMessage").mockResolvedValue({ok: true} as never);
        await removePendingRedemption("https://luna.amazon.com/claims/game/details");
        expect(send).toHaveBeenCalledWith({target: "background", action: "removePendingRedemption", data: {key: "https://luna.amazon.com/claims/game/details"}});
        send.mockClear();
        await removePendingRedemption("");
        expect(send).not.toHaveBeenCalled();
    });

    it("waits for the persisted acknowledgement before completing an add", async () => {
        let acknowledge!: (value: {ok: true}) => void;
        const ack = new Promise<{ok: true}>((resolve) => { acknowledge = resolve; });
        vi.spyOn(browser.runtime, "sendMessage").mockImplementation(() => ack as never);
        const entry = {code: "SYNTHETIC-A", platform: "GOG" as const, title: "Synthetic game",
            redeemUrl: "https://www.gog.com/redeem", addedAt: "2026-01-01T00:00:00.000Z"};
        let finished = false;
        const adding = addPendingRedemption(entry).then(() => { finished = true; });
        await Promise.resolve();
        expect(finished).toBe(false);
        acknowledge({ok: true});
        await adding;
        expect(finished).toBe(true);
    });

    it("reports missing acknowledgements without falling back to an unsafe array write", async () => {
        vi.spyOn(browser.runtime, "sendMessage").mockResolvedValue(undefined);
        const warning = vi.spyOn(console, "error").mockImplementation(() => {});
        await removePendingRedemption("AAA");
        expect(warning).toHaveBeenCalled();
        expect((await fakeBrowser.storage.local.get("pendingRedemptions")).pendingRedemptions).toBeUndefined();
    });
});
