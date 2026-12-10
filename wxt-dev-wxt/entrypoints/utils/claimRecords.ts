import {Platforms} from "@/entrypoints/enums/platforms.ts";

// Background-only: confirmations, pruning and attempt updates share one short
// storage queue per store. Never hold it while fetching or opening claim tabs.
const writes = new Map<Platforms, Promise<void>>();

export function updateClaimRecords<T>(platform: Platforms, update: () => Promise<T>): Promise<T> {
    const next = (writes.get(platform) ?? Promise.resolve()).then(update);
    // The caller sees a failed update; the store's later updates still run.
    writes.set(platform, next.then(() => undefined, () => undefined));
    return next;
}
