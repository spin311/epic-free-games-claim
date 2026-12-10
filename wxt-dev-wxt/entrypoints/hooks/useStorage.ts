import {useState, useEffect, useRef, useCallback, type SetStateAction} from "react";
import {StorageValues} from "@/entrypoints/enums/storageValues.ts"
import { storage } from '#imports';
import {StorageItem} from "@/entrypoints/types/storageItem.ts";

// Matches WXT's branded storage-key type. StorageValues values are exactly
// local/session/sync/managed, so the runtime string always satisfies this shape.
type StorageItemKey = `local:${string}` | `session:${string}` | `sync:${string}` | `managed:${string}`;

// Loading or observing a setting must never write an old snapshot back over
// another context's edit. Only the returned setter persists a user change.
export function useStorage<T>(key: string, defaultValue: T, storageType: StorageValues = StorageValues.LOCAL) {
    const storageKey = `${storageType}:${key}` as StorageItemKey;
    const [state, setState] = useState({key: storageKey, value: defaultValue});
    const current = useRef(state);
    const fallback = useRef(defaultValue);
    fallback.current = defaultValue;
    const edits = useRef(0);

    useEffect(() => {
        let active = true;
        let changed = false;
        const initialEdits = edits.current;
        function receive(next: T | null) {
            if (!active) return;
            const updated = {key: storageKey, value: next ?? fallback.current};
            current.current = updated;
            setState(updated);
        }
        const unwatch = storage.watch<T>(storageKey, (next) => {
            changed = true;
            receive(next);
        });
        void storage.getItem<T>(storageKey).then((stored) => {
            // A user can edit before this read finishes, even before a storage
            // event is delivered. Neither that edit nor a newer event can lose.
            if (!changed && edits.current === initialEdits) receive(stored);
        }).catch((error: unknown) => {
            if (active) console.warn("Could not read storage setting:", error);
        });
        return () => {
            active = false;
            unwatch();
        };
    }, [storageKey]);

    const setValue = useCallback((next: SetStateAction<T>) => {
        const previous = current.current.key === storageKey ? current.current.value : fallback.current;
        const value = typeof next === "function" ? (next as (previous: T) => T)(previous) : next;
        edits.current += 1;
        const updated = {key: storageKey, value};
        current.current = updated;
        setState(updated);
        void storage.setItem(storageKey, value).catch((error: unknown) =>
            console.error("Could not save storage setting:", error));
    }, [storageKey]);

    return [state.key === storageKey ? state.value : defaultValue, setValue] as const;
}

// Read-only and live, for values only the background writes. The popup can
// observe these without receiving a setter that could replace shared data.
export function useStorageValue<T>(key: string, storageType: StorageValues = StorageValues.LOCAL): T | null {
    const storageKey = `${storageType}:${key}` as StorageItemKey;
    const [value, setValue] = useState<T | null>(null);

    useEffect(() => {
        let active = true;
        let changed = false;
        const unwatch = storage.watch<T>(storageKey, (next) => {
            if (!active) return;
            changed = true;
            setValue(next ?? null);
        });
        // A notification is newer than the initial snapshot, even when that
        // read resolves later. Cleanup also invalidates a previous key's read.
        void storage.getItem<T>(storageKey).then((stored) => {
            if (active && !changed) setValue(stored ?? null);
        }).catch((error: unknown) => {
            if (active && !changed) console.warn("Could not read storage value:", error);
        });
        return () => {
            active = false;
            unwatch();
        };
    }, [storageKey]);

    return value;
}

export async function getStorageItem<T = any>(key: string, storageType: StorageValues = StorageValues.LOCAL): Promise<T | null> {
    const storageKey = `${storageType}:${key}` as StorageItemKey;
    return await storage.getItem<T>(storageKey);
}

export async function setStorageItem(key: string, value: any, storageType: StorageValues = StorageValues.LOCAL) {
    const storageKey = `${storageType}:${key}` as StorageItemKey;
    await storage.setItem(storageKey, value);
}

export async function setStorageItems(items: Record<string, any>, storageType: StorageValues = StorageValues.LOCAL) {
    const storageItems = Object.entries(items).map(([key, value]) => ({
        key: `${storageType}:${key}` as StorageItemKey,
        value
    }));
    await storage.setItems(storageItems);
}

export async function getStorageItems(keys: string[], storageType: StorageValues = StorageValues.LOCAL) {
    const storageKeys: StorageItemKey[] = keys.map((key: string) => `${storageType}:${key}` as StorageItemKey);
    const items = await storage.getItems(storageKeys);
    return items.reduce((acc: { [x: string]: any; }, item: StorageItem) => {
        const shortKey = item.key.split(":")[1];
        acc[shortKey] = item.value;
        return acc;
    }, {});
}

function asAppendItems<T>(v: T | T[]): T[] {
    return Array.isArray(v) ? v : [v];
}

export async function mergeIntoStorageItem<T>(
    key: string,
    newValue: T | T[],
    storageType: StorageValues = StorageValues.LOCAL
) {
    const storageKey = `${storageType}:${key}` as StorageItemKey;
    const existingValue = await storage.getItem(storageKey);

    let updatedValue: unknown;

    // 1) Nothing stored yet → make an array from newValue
    if (existingValue == null) {
        updatedValue = asAppendItems(newValue);

        // 2) Existing is an array → append (deconstruct only if newValue is an array)
    } else if (Array.isArray(existingValue)) {
        updatedValue = existingValue.concat(asAppendItems(newValue));

        // 3) Existing is a string → concat as string
    } else if (typeof existingValue === 'string') {
        updatedValue = existingValue + String(newValue);

        // 4) (Optional) keep number-concat like your original
    } else if (typeof existingValue === 'number') {
        // This mirrors your previous behavior; switch to String(...) if you prefer string concatenation.
        updatedValue = (existingValue as number) + (newValue as any);

    } else {
        throw new Error('mergeIntoStorageItem: Unsupported data type for appending.');
    }

    await storage.setItem(storageKey, updatedValue);
}