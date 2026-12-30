import type { Browser } from "wxt/browser";
import { isFreshRedeemStash, isMicrosoftRedeemFrame } from "@/entrypoints/utils/microsoftRedeem.ts";
import { savePendingRedemption } from "@/entrypoints/utils/pendingRedemptions.ts";
import { readRedeemCode, type RedeemCode } from "@/entrypoints/utils/redeemHandoff.ts";
import { updateStorageItem } from "@/entrypoints/utils/storageQueue.ts";

export const REDEEM_STASH_STORAGE_KEY = "pendingMicrosoftRedeemCode";

type Sender = Browser.runtime.MessageSender | undefined;

export interface StashedRedeemCode extends RedeemCode {
    // Reopening it is the pending list's "try again" link.
    redeemUrl: string;
    // 4.2.0 saved no time, and versions until 4.4.1 no tab.
    stashedAt?: number;
    tabId?: number;
}

function pageOf(sender: Sender): URL | null {
    try {
        return new URL(sender?.url ?? "");
    } catch {
        return null;
    }
}

// A code no redeem form read is the user's only copy, so it is listed in the popup.
async function keepForUser({ code, title, redeemUrl }: StashedRedeemCode): Promise<boolean> {
    return savePendingRedemption({
        code, platform: "Windows", title: title ?? "Windows game", redeemUrl: redeemUrl ?? "", addedAt: new Date().toISOString(),
    });
}

// Background only: these two are the one place the stash changes, so no two frames get the same code.
export async function stashMicrosoftCode(sender: Sender): Promise<void> {
    const tabId = sender?.tab?.id;
    const page = pageOf(sender);
    if (tabId == null || sender?.frameId !== 0 || page?.hostname !== "account.microsoft.com") return;
    const redeemUrl = page.href;
    const handedOver = await readRedeemCode("Windows", redeemUrl);
    if (!handedOver) return;
    await updateStorageItem<StashedRedeemCode>(REDEEM_STASH_STORAGE_KEY, async (earlier) => {
        if (earlier?.code && earlier.code !== handedOver.code) await keepForUser(earlier);
        return { ...handedOver, redeemUrl, stashedAt: Date.now(), tabId };
    });
}

// The code stashed by the asking frame's own tab, once. Another tab's redeem form gets nothing.
export async function takeMicrosoftCode(sender: Sender): Promise<StashedRedeemCode | null> {
    const tabId = sender?.tab?.id;
    const page = pageOf(sender);
    if (tabId == null || page?.hostname !== "www.microsoft.com" || !isMicrosoftRedeemFrame(page.pathname)) return null;
    let taken: StashedRedeemCode | null = null;
    await updateStorageItem<StashedRedeemCode>(REDEEM_STASH_STORAGE_KEY, async (stashed) => {
        if (!stashed?.code) return stashed;
        if (!isFreshRedeemStash(stashed, Date.now())) return await keepForUser(stashed) ? null : stashed;
        if (stashed.tabId !== tabId) return stashed;
        taken = stashed;
        return null;
    });
    return taken;
}
