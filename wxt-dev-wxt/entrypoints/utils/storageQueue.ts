import { getStorageItem, setStorageItem } from "@/entrypoints/hooks/useStorage.ts";

// browser.storage has no transactions, and this queue holds only within one context, so every shared
// list is changed in the background; content scripts and the popup ask it to.
const lastUpdates = new Map<string, Promise<unknown>>();

// `update` gets what is stored now and returns the new value; returning what it
// got writes nothing. It must not update the same key itself: that would wait
// for its own turn forever.
export function updateStorageItem<T>(
  key: string,
  update: (current: T | null) => T | null | Promise<T | null>,
): Promise<T | null> {
  const previous = lastUpdates.get(key) ?? Promise.resolve();
  const run = previous.then(async () => {
    const current = await getStorageItem<T>(key);
    const next = await update(current);
    if (next !== current) await setStorageItem(key, next);
    return next;
  });
  const settled = run.catch(() => undefined);
  lastUpdates.set(key, settled);
  void settled.then(() => {
    if (lastUpdates.get(key) === settled) lastUpdates.delete(key);
  });
  return run;
}
