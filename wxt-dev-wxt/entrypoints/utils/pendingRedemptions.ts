import { browser } from "wxt/browser";
import { updateStorageItem } from "@/entrypoints/utils/storageQueue.ts";
import type { MessageKey } from "@/entrypoints/utils/i18n.ts";

// "Steam" is a key for Steam's activation page; "IndieGala" an entry whose
// key couldn't be read, kept as the IndieGala page it's on.
export type RedeemPlatform = "GOG" | "Windows" | "Legacy" | "Steam" | "IndieGala";

// Every reason that can be stored with a pending redemption, as message keys.
// Entries outlive releases, so a key here must not be renamed: see
// entrypoints/tests/storedMessageKeys.test.ts.
export const PENDING_REASON_KEYS = [
    "pendingReasonSteamInvalid",
    "pendingReasonSteamUsed",
    "pendingReasonSteamRateLimited",
    "pendingReasonSteamRegion",
    "pendingReasonSteamNeedsBaseGame",
    "pendingReasonSteamSignedOut",
    "pendingReasonSteamFailed",
    "pendingReasonSteamUnfinished",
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
    // Why it wasn't redeemed, when known, as a message key: the popup
    // translates it when it shows the list.
    reasonKey?: PendingReasonKey;
    // The same in English, as versions before reasonKey stored it; shown as is.
    reason?: string;
}

export const PENDING_REDEMPTIONS_STORAGE_KEY = "pendingRedemptions";

// A code-less entry (see recordMissingCode) is identified by the page that
// shows its code instead.
export function pendingRedemptionKey(entry: PendingRedemption): string {
    return entry.code || entry.redeemUrl;
}

// Best-effort, and shared with problemReport.ts's Firefox report: clipboard
// access from a backgrounded/unfocused claim tab can
// be denied by the browser regardless of permissions, so a failure here must
// never be treated as the fallback itself failing — the storage record (and
// the tab staying open) is what actually preserves the code either way.
// Confirmed live: from a content script's isolated world the write can stay
// pending forever instead of rejecting, so it's bounded by a timeout.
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
    // Replace rather than duplicate if this exact code is already pending
    // (e.g. a retried claim run hitting the same still-unredeemed code).
    return [...list.filter((item) => pendingRedemptionKey(item) !== pendingRedemptionKey(entry)), entry];
}

export function withoutPendingRedemption(
    list: readonly PendingRedemption[], key: string,
): readonly PendingRedemption[] {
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
    if (code === "" && redeemUrl === "") return null;
    return {
        code, platform: platform as RedeemPlatform, title, redeemUrl, addedAt,
        ...(PENDING_REASON_KEYS.includes(reasonKey as PendingReasonKey) ? { reasonKey: reasonKey as PendingReasonKey } : {}),
        ...(typeof reason === "string" ? { reason } : {}),
    };
}

// The background's own changes to the list, one at a time (see storageQueue.ts).
// Never throw: a pending entry is itself the last resort for a code that
// wasn't redeemed, so failing to keep it must not become a second failure.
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
            list === null ? null : [...withoutPendingRedemption(list, key)]);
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

// Single entry point gog.content.ts / microsoft.content.ts call whenever
// auto-redeem doesn't complete, for any reason — composed entirely of
// operations that already swallow their own errors, so this itself can never
// throw and never needs its own try/catch at the call site.
export async function recordRedeemFallback(
    code: string,
    platform: RedeemPlatform,
    title: string,
    redeemUrl: string,
): Promise<void> {
    // Stored first: the record is what actually preserves the code; the
    // clipboard copy is a convenience that must never be able to block it.
    await addPendingRedemption({ code, platform, title, redeemUrl, addedAt: new Date().toISOString() });
    await copyToClipboardBestEffort(code);
}

// Amazon showed no code after "Get game" (slow render, changed markup, ...).
// Amazon already counts the offer as claimed, so it's never reopened; its
// /details page is the one place the code stays visible, so that's what gets
// kept — with an empty code, which the popup renders as "open on Amazon".
export async function recordMissingCode(
    platform: RedeemPlatform,
    title: string,
    detailsUrl: string,
): Promise<void> {
    await addPendingRedemption({ code: "", platform, title, redeemUrl: detailsUrl, addedAt: new Date().toISOString() });
}
