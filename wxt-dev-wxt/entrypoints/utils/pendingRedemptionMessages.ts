import {browser} from "wxt/browser";
import {copyToClipboardBestEffort, type PendingRedemption, type RedeemPlatform} from "./pendingRedemptions";

// Content scripts and the popup never rewrite the shared array themselves.
// Wait for the background's acknowledgement before navigating away.
export async function addPendingRedemption(entry: PendingRedemption): Promise<void> {
    try {
        const reply = await browser.runtime.sendMessage({target: "background", action: "addPendingRedemption", data: {entry}});
        if (reply?.ok !== true) throw new Error("Background did not save the pending redemption");
    } catch (error: unknown) {
        console.error("[pendingRedemptions] failed to persist a pending redemption:", error);
    }
}

export async function removePendingRedemption(key: string): Promise<void> {
    if (!key) return;
    try {
        const reply = await browser.runtime.sendMessage({target: "background", action: "removePendingRedemption", data: {key}});
        if (reply?.ok !== true) throw new Error("Background did not remove the pending redemption");
    } catch (error: unknown) {
        console.error("[pendingRedemptions] failed to remove a pending redemption:", error);
    }
}

export async function recordRedeemFallback(code: string, platform: RedeemPlatform, title: string, redeemUrl: string): Promise<void> {
    await addPendingRedemption({code, platform, title, redeemUrl, addedAt: new Date().toISOString()});
    await copyToClipboardBestEffort(code);
}

export async function recordMissingCode(platform: RedeemPlatform, title: string, detailsUrl: string): Promise<void> {
    await addPendingRedemption({code: "", platform, title, redeemUrl: detailsUrl, addedAt: new Date().toISOString()});
}
