import { getStorageItem } from "@/entrypoints/hooks/useStorage.ts";
import { addPendingRedemption, PENDING_REDEMPTIONS_STORAGE_KEY, type PendingRedemption, type RedeemPlatform } from "@/entrypoints/utils/pendingRedemptions.ts";

// Any website can link to a store's redeem page, so the page's script redeems only a code from the user's
// pending list. The link carries a random id instead of the code.
const REDEEM_ID_PARAM = "extRedeem";
// What links carried until 4.4.1. Saved entries still have them.
const LEGACY_CODE_PARAM = "extCode";

export type RedeemCode = { code: string; title: string };

function readParam(url: string, param: string): string | null {
    try {
        return new URL(url).searchParams.get(param);
    } catch {
        return null;
    }
}

// The address to open, or null when the code couldn't be saved. The code is pending until its store takes it,
// so a tab closed on the way, at a sign-in for example, doesn't lose it.
export async function startRedeem(platform: RedeemPlatform, pageUrl: string, code: string, title: string): Promise<string | null> {
    const url = new URL(pageUrl);
    url.searchParams.set(REDEEM_ID_PARAM, crypto.randomUUID());
    const redeemUrl = url.toString();
    await addPendingRedemption({ code, platform, title, redeemUrl, addedAt: new Date().toISOString() });
    return await readRedeemCode(platform, redeemUrl) ? redeemUrl : null;
}

// The code this page was opened for, or null when the extension didn't make its link.
export async function readRedeemCode(platform: RedeemPlatform, pageUrl: string): Promise<RedeemCode | null> {
    const id = readParam(pageUrl, REDEEM_ID_PARAM);
    const legacyCode = readParam(pageUrl, LEGACY_CODE_PARAM);
    if (!id && !legacyCode) return null;
    const pending = await getStorageItem<PendingRedemption[]>(PENDING_REDEMPTIONS_STORAGE_KEY);
    const entry = (Array.isArray(pending) ? pending : []).find((item) => item.platform === platform && item.code !== ""
        && (id ? readParam(item.redeemUrl, REDEEM_ID_PARAM) === id : item.code === legacyCode));
    return entry ? { code: entry.code, title: entry.title } : null;
}
