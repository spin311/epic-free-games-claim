import { browser } from "wxt/browser";
import { updateStorageItem } from "@/entrypoints/utils/storageQueue.ts";
import { isHttpsUrl } from "@/entrypoints/utils/storeLinks.ts";
import type { MessageKey } from "@/entrypoints/utils/i18n.ts";

// "Steam" is a key for Steam's activation page; "IndieGala" an entry whose
// key couldn't be read, kept as the IndieGala page it's on.
export type RedeemPlatform = "GOG" | "Windows" | "Legacy" | "Steam" | "IndieGala";

// Stored entries outlive releases, so a key here must not be renamed (storedMessageKeys.test.ts).
export const PENDING_REASON_KEYS = [
    "pendingReasonSteamInvalid",
    "pendingReasonSteamUsed",
    "pendingReasonSteamRateLimited",
    "pendingReasonSteamRegion",
    "pendingReasonSteamNeedsBaseGame",
    "pendingReasonSteamSignedOut",
    "pendingReasonSteamFailed",
    "pendingReasonSteamUnfinished",
    "pendingReasonGogSignedOut",
    "pendingReasonGogUsed",
    "pendingReasonGogExpired",
    "pendingReasonGogRegion",
    "pendingReasonGiftNotShown",
    "pendingReasonGiftPageNotOpened",
    "pendingReasonGiftNoKey",
    "pendingReasonNotSteamKey",
    "pendingReasonKeyNotShown",
] as const satisfies readonly MessageKey[];

export type PendingReasonKey = (typeof PENDING_REASON_KEYS)[number];

export interface PendingRedemption {
    code: string;
    platform: RedeemPlatform;
    title: string;
    redeemUrl: string;
    addedAt: string;
    // A message key, so the popup shows the reason in its own language.
    reasonKey?: PendingReasonKey;
    // The same in English, as older versions stored it; shown as is.
    reason?: string;
}

export const PENDING_REDEMPTIONS_STORAGE_KEY = "pendingRedemptions";

// A code-less entry (see recordMissingCode) is identified by the page that
// shows its code instead.
export function pendingRedemptionKey(entry: PendingRedemption): string {
    return entry.code || entry.redeemUrl;
}

// Clipboard access from an unfocused tab can be denied whatever the permissions, so the stored record
// keeps the code; from a content script's isolated world the write can hang, hence the timeout.
const CLIPBOARD_TIMEOUT_MS = 2000;

export async function copyToClipboardBestEffort(text: string, timeoutMs = CLIPBOARD_TIMEOUT_MS): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`clipboard write timed out after ${timeoutMs}ms`)), timeoutMs);
    });
    try {
        await Promise.race([navigator.clipboard.writeText(text), timedOut]);
        return true;
    } catch (error: unknown) {
        console.warn("[clipboard] copy failed:", error);
        return false;
    } finally {
        clearTimeout(timer);
    }
}

export function withPendingRedemption(
    list: readonly PendingRedemption[], entry: PendingRedemption,
): PendingRedemption[] {
    // A retried claim can hit the same unredeemed code: replace it, don't duplicate it.
    return [...list.filter((item) => pendingRedemptionKey(item) !== pendingRedemptionKey(entry)), entry];
}

export function withoutPendingRedemption(list: PendingRedemption[], key: string): PendingRedemption[] {
    // An empty key would match every code-less entry (see recordMissingCode).
    if (!key || !list.some((item) => pendingRedemptionKey(item) === key)) return list;
    return list.filter((item) => pendingRedemptionKey(item) !== key);
}

const REDEEM_PLATFORMS: readonly RedeemPlatform[] = ["GOG", "Windows", "Legacy", "Steam", "IndieGala"];

// A message's entry, as stored; null when it isn't one.
export function readPendingRedemption(value: unknown): PendingRedemption | null {
    if (typeof value !== "object" || value === null) return null;
    const { code, platform, title, redeemUrl, addedAt, reasonKey, reason } = value as Record<string, unknown>;
    if (typeof code !== "string" || typeof title !== "string" || typeof redeemUrl !== "string" || typeof addedAt !== "string") return null;
    if (!REDEEM_PLATFORMS.includes(platform as RedeemPlatform)) return null;
    // The popup links to it. A code is kept without its link; an entry with neither is nothing.
    const link = isHttpsUrl(redeemUrl) ? redeemUrl : "";
    if (code === "" && link === "") return null;
    return {
        code, platform: platform as RedeemPlatform, title, redeemUrl: link, addedAt,
        ...(PENDING_REASON_KEYS.includes(reasonKey as PendingReasonKey) ? { reasonKey: reasonKey as PendingReasonKey } : {}),
        ...(typeof reason === "string" ? { reason } : {}),
    };
}

// Never throws: a pending entry is the last resort for an unredeemed code, so failing to keep it
// must not become a second failure.
export async function savePendingRedemption(entry: PendingRedemption): Promise<boolean> {
    try {
        await updateStorageItem<PendingRedemption[]>(PENDING_REDEMPTIONS_STORAGE_KEY, (list) => withPendingRedemption(list ?? [], entry));
        return true;
    } catch (error: unknown) {
        console.error("[pendingRedemptions] failed to persist a pending redemption:", error);
        return false;
    }
}

export async function dropPendingRedemption(key: string): Promise<boolean> {
    try {
        await updateStorageItem<PendingRedemption[]>(PENDING_REDEMPTIONS_STORAGE_KEY, (list) =>
            list && withoutPendingRedemption(list, key));
        return true;
    } catch (error: unknown) {
        console.error("[pendingRedemptions] failed to remove a pending redemption:", error);
        return false;
    }
}

export type PendingRedemptionChange = { add: PendingRedemption } | { remove: string };

// From a content script or the popup: the background makes the change. If it
// can't be reached, the change is made here, where it could overlap another
// tab's, which still beats losing a code.
async function askBackground(change: PendingRedemptionChange): Promise<void> {
    try {
        const answer = await browser.runtime.sendMessage({ target: "background", action: "pendingRedemption", data: change });
        if (answer === true) return;
    } catch (error: unknown) {
        console.warn("[pendingRedemptions] the background didn't answer:", error);
    }
    if ("add" in change) await savePendingRedemption(change.add);
    else await dropPendingRedemption(change.remove);
}

export async function addPendingRedemption(entry: PendingRedemption): Promise<void> {
    await askBackground({ add: entry });
}

// A code, or a code-less entry's page (pendingRedemptionKey).
export async function removePendingRedemption(key: string): Promise<void> {
    if (!key) return;
    await askBackground({ remove: key });
}

// Never throws: both steps swallow their own errors, so callers need no try/catch.
export async function recordRedeemFallback(
    code: string,
    platform: RedeemPlatform,
    title: string,
    redeemUrl: string,
    reasonKey?: PendingReasonKey,
): Promise<void> {
    // Stored first: the record keeps the code, and the clipboard copy must never block it.
    await addPendingRedemption({ code, platform, title, redeemUrl, addedAt: new Date().toISOString(), ...(reasonKey ? { reasonKey } : {}) });
    await copyToClipboardBestEffort(code);
}

// Amazon showed no code after "Get game" but already counts the offer claimed, so only its /details
// page still shows the code: that is kept, with an empty code the popup shows as "open on Amazon".
export async function recordMissingCode(
    platform: RedeemPlatform,
    title: string,
    detailsUrl: string,
): Promise<void> {
    await addPendingRedemption({ code: "", platform, title, redeemUrl: detailsUrl, addedAt: new Date().toISOString() });
}
