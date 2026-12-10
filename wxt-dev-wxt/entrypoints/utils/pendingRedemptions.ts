import { getStorageItem, setStorageItem } from "@/entrypoints/hooks/useStorage.ts";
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

export type PendingRedemptionMutation =
    | {action: "add"; entry: PendingRedemption}
    | {action: "remove"; key: string};

export function isPendingRedemption(value: unknown): value is PendingRedemption {
    if (value === null || typeof value !== "object") return false;
    const entry = value as Record<string, unknown>;
    return typeof entry.code === "string" && typeof entry.title === "string"
        && typeof entry.redeemUrl === "string" && entry.redeemUrl.startsWith("https://")
        && typeof entry.addedAt === "string" && Number.isFinite(Date.parse(entry.addedAt))
        && ["GOG", "Windows", "Legacy", "Steam", "IndieGala"].includes(entry.platform as string)
        && (entry.reason === undefined || typeof entry.reason === "string")
        && (entry.reasonKey === undefined || PENDING_REASON_KEYS.includes(entry.reasonKey as PendingReasonKey));
}

// All mutations run in the background's one module instance. A separate queue
// in each content script would still let tabs overwrite each other's snapshots;
// those scripts and the popup use pendingRedemptionMessages.ts instead.
let pendingWrite: Promise<void> = Promise.resolve();
export function applyPendingRedemptionMutation(mutation: PendingRedemptionMutation): Promise<void> {
    const result = pendingWrite.then(async () => {
        const key = mutation.action === "add" ? pendingRedemptionKey(mutation.entry) : mutation.key;
        if (!key) return;
        const existing = (await getStorageItem<PendingRedemption[]>(PENDING_REDEMPTIONS_STORAGE_KEY)) ?? [];
        const retained = existing.filter((item) => pendingRedemptionKey(item) !== key);
        await setStorageItem(PENDING_REDEMPTIONS_STORAGE_KEY,
            mutation.action === "add" ? [...retained, mutation.entry] : retained);
    });
    pendingWrite = result.catch(() => {});
    return result;
}

// Background-only helpers keep the fallback's existing never-throw contract.
// Message handlers use applyPendingRedemptionMutation directly so a failed
// storage write cannot be acknowledged as successful.
export async function addPendingRedemption(entry: PendingRedemption): Promise<void> {
    try {
        await applyPendingRedemptionMutation({action: "add", entry});
    } catch (error: unknown) {
        console.error("[pendingRedemptions] failed to persist a pending redemption:", error);
    }
}

export async function removePendingRedemption(key: string): Promise<void> {
    // Redeem scripts pass the code; the popup can also deliberately dismiss
    // one code-less offer by its URL. Empty keys never remove those entries.
    if (!key) return;
    try {
        await applyPendingRedemptionMutation({action: "remove", key});
    } catch (error: unknown) {
        console.error("[pendingRedemptions] failed to remove a pending redemption:", error);
    }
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
