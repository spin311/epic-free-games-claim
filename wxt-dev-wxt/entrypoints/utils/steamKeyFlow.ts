import { getStorageItem, setStorageItem } from "@/entrypoints/hooks/useStorage.ts";
import { incrementCounter } from "@/entrypoints/utils/helpers.ts";
import {
  fetchGameplayGifts,
  GiftKey,
  INDIEGALA_LIBRARY_URL,
  IndieGalaGift,
  isSteamKeyPrize,
} from "@/entrypoints/utils/indieGalaGifts.ts";
import { dropPendingRedemption, PendingReasonKey, savePendingRedemption } from "@/entrypoints/utils/pendingRedemptions.ts";
import {
  englishSteamActivationUrl,
  isSteamKeyDone,
  pendingReasonKey,
  SteamKeyOutcome,
  steamActivationUrl,
} from "@/entrypoints/utils/steamKeyActivation.ts";

// Known G. Giveaway gifts (so only a new one is opened) and the last key that reached the account.
export const KNOWN_GIFTS_KEY = "indieGalaKnownGifts";
export const LAST_STEAM_KEY_KEY = "indieGalaLastSteamKey";

export type SteamKeyRecord = {
  title: string;
  outcome: SteamKeyOutcome;
  at: string;
};

export async function rememberGifts(gifts: IndieGalaGift[]): Promise<void> {
  await setStorageItem(KNOWN_GIFTS_KEY, [...new Set(gifts.map((gift) => gift.url))]);
}

// Each new gift is returned once: remembered as it's handed out, so a failed key read isn't
// retried (a pending entry keeps it). With nothing remembered, no gift is taken.
export async function takeNewGifts(gifts: IndieGalaGift[]): Promise<IndieGalaGift[]> {
  const known = await getStorageItem<string[]>(KNOWN_GIFTS_KEY);
  await rememberGifts([...gifts, ...(known ?? []).map((url) => ({ url, password: null }))]);
  if (!known) return [];
  return gifts.filter((gift) => !known.includes(gift.url));
}

export type SteamKeyReport = {
  key: string;
  title: string;
  outcome: SteamKeyOutcome;
  products: string[];
  message: string;
};

const OUTCOMES: readonly SteamKeyOutcome[] = [
  "activated", "owned", "invalid", "used", "rate-limited", "region", "needs-base-game", "signed-out", "failed",
];

const asText = (value: unknown): string => (typeof value === "string" ? value : "");

// Anything unexpected reads as a failure, which keeps the key.
export function parseSteamKeyReport(data: unknown): SteamKeyReport | null {
  const raw = (data ?? {}) as Record<string, unknown>;
  const key = asText(raw.key).trim();
  if (!key) return null;
  const outcome = OUTCOMES.find((known) => known === raw.outcome) ?? "failed";
  const products = Array.isArray(raw.products) ? raw.products.filter((p): p is string => typeof p === "string") : [];
  return { key, title: asText(raw.title), outcome, products, message: asText(raw.message) };
}

export function parseGiftKeys(data: unknown): GiftKey[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((item) => {
    const raw = (item ?? {}) as Record<string, unknown>;
    const isWellFormed = typeof raw.title === "string"
        && (raw.key === null || typeof raw.key === "string")
        && typeof raw.isSteam === "boolean";
    return isWellFormed ? [{ title: raw.title as string, key: (raw.key as string | null) || null, isSteam: raw.isSteam as boolean }] : [];
  });
}

export function isIndieGalaGiftUrl(url: string | undefined): boolean {
  return !!url && url.startsWith("https://www.indiegala.com/gift-bundle/");
}

// Not done: the key stays in the pending list with Steam's activation link and the reason.
export async function recordSteamKeyResult(report: SteamKeyReport): Promise<"done" | "pending"> {
  const title = report.products.join(", ") || report.title || "Steam key";
  if (isSteamKeyDone(report.outcome)) {
    const record: SteamKeyRecord = { title, outcome: report.outcome, at: new Date().toISOString() };
    await setStorageItem(LAST_STEAM_KEY_KEY, record);
    await dropPendingRedemption(report.key);
    if (report.outcome === "activated") await incrementCounter();
    return "done";
  }
  await savePendingRedemption({
    code: report.key,
    platform: "Steam",
    title,
    redeemUrl: steamActivationUrl(report.key),
    addedAt: new Date().toISOString(),
    reasonKey: pendingReasonKey(report.outcome),
  });
  return "pending";
}

// Keeps the IndieGala page the key is on, and the key when there is one.
export async function recordUnreadGiftKey(title: string, pageUrl: string, reasonKey: PendingReasonKey, code: string = ""): Promise<void> {
  await savePendingRedemption({
    code,
    platform: "IndieGala",
    title,
    redeemUrl: pageUrl,
    addedAt: new Date().toISOString(),
    reasonKey,
  });
}

// Injected so tests can stand in for tabs, the network and the waits.
export type KeyFlowDeps = {
  openTab: (url: string, action: string, data?: unknown) => Promise<void>;
  fetchImpl: typeof fetch;
  wait: (ms: number) => Promise<unknown>;
};

const WHEEL_KEY_TITLE = "Steam key (IndieGala Wheel of Fortune)";
// The gift can show up a moment after the spin.
const GIFT_LOOKUPS = 3;
const GIFT_LOOKUP_INTERVAL_MS = 5_000;

async function readGifts(fetchImpl: typeof fetch): Promise<IndieGalaGift[] | null> {
  try {
    const gifts = await fetchGameplayGifts(fetchImpl);
    if (!gifts) console.warn("[steamKey] IndieGala's library has no G. Giveaway tab (signed out, or it changed)");
    return gifts;
  } catch (error: unknown) {
    console.warn("[steamKey] IndieGala's library couldn't be read:", error);
    return null;
  }
}

// Before a spin: whatever is there now wasn't won by it.
export async function snapshotGifts(fetchImpl: typeof fetch): Promise<void> {
  const gifts = await readGifts(fetchImpl);
  if (!gifts) return;
  const known = (await getStorageItem<string[]>(KNOWN_GIFTS_KEY)) ?? [];
  await rememberGifts([...gifts, ...known.map((url) => ({ url, password: null }))]);
}

// A gift that wasn't there before the spin is the prize. Any prize is checked once; a Steam key
// prize keeps looking, and is kept as a pointer to the library if its gift never shows up.
export async function collectWonSteamKeys(prizeLabel: string, deps: KeyFlowDeps): Promise<"opened" | "pending" | "none"> {
  for (let attempt = 0; attempt < GIFT_LOOKUPS; attempt++) {
    if (attempt > 0) await deps.wait(GIFT_LOOKUP_INTERVAL_MS);
    const gifts = await readGifts(deps.fetchImpl);
    const fresh = gifts ? await takeNewGifts(gifts) : [];
    if (fresh.length > 0) {
      for (const gift of fresh) await openGift(gift, deps);
      return "opened";
    }
    if (!isSteamKeyPrize(prizeLabel)) return "none";
  }
  await recordUnreadGiftKey(WHEEL_KEY_TITLE, INDIEGALA_LIBRARY_URL, "pendingReasonGiftNotShown");
  return "pending";
}

async function openGift(gift: IndieGalaGift, deps: KeyFlowDeps): Promise<void> {
  try {
    await deps.openTab(gift.url, "revealGiftKey", { password: gift.password });
  } catch (error: unknown) {
    console.error("[steamKey] couldn't open the gift page:", error);
    await recordUnreadGiftKey(WHEEL_KEY_TITLE, gift.url, "pendingReasonGiftPageNotOpened");
  }
}

// Each Steam key goes to Steam's activation page; anything else is kept.
// True when something was kept for the user.
export async function handleGiftKeys(giftUrl: string, keys: GiftKey[], deps: KeyFlowDeps): Promise<boolean> {
  if (keys.length === 0) {
    await recordUnreadGiftKey(WHEEL_KEY_TITLE, giftUrl, "pendingReasonGiftNoKey");
    return true;
  }
  let isAnyKept = false;
  for (const giftKey of keys) {
    const title = giftKey.title || WHEEL_KEY_TITLE;
    if (!giftKey.key || !giftKey.isSteam) {
      const reasonKey = giftKey.key ? "pendingReasonNotSteamKey" : "pendingReasonKeyNotShown";
      await recordUnreadGiftKey(title, giftUrl, reasonKey, giftKey.key ?? "");
      isAnyKept = true;
      continue;
    }
    // Kept before Steam's page opens: that tab can die before it reports. Its report replaces
    // this entry, or clears it once the game is on the account.
    await savePendingRedemption({
      code: giftKey.key,
      platform: "Steam",
      title,
      redeemUrl: steamActivationUrl(giftKey.key),
      addedAt: new Date().toISOString(),
      reasonKey: "pendingReasonSteamUnfinished",
    });
    try {
      await deps.openTab(englishSteamActivationUrl(giftKey.key), "activateSteamKey", { title });
    } catch (error: unknown) {
      console.error("[steamKey] couldn't open Steam's activation page:", error);
      await recordSteamKeyResult({ key: giftKey.key, title, outcome: "failed", products: [], message: String(error) });
      isAnyKept = true;
    }
  }
  return isAnyKept;
}
