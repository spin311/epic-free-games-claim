import {useCallback, useEffect, useRef, useState} from "react";
import {StorageValues} from "@/entrypoints/enums/storageValues.ts"
import { storage } from '#imports';
import {StorageItem} from "@/entrypoints/types/storageItem.ts";

// Matches WXT's branded storage-key type. StorageValues values are exactly
// local/session/sync/managed, so the runtime string always satisfies this shape.
type StorageItemKey = `local:${string}` | `session:${string}` | `sync:${string}` | `managed:${string}`;

export type SetStorageValue<T> = (next: T | ((current: T) => T)) => void;

// A setting the popup edits, live: it shows what is stored (the default when
// nothing is) and follows changes made elsewhere. Only the setter writes, so
// opening the popup never puts what it read back over a newer value, and a
// read that finishes late never undoes a click or a change seen meanwhile.
export function useStorage<T>(
    key: string, defaultValue: T, storageType: StorageValues = StorageValues.LOCAL
): readonly [T, SetStorageValue<T>] {
    const storageKey = `${storageType}:${key}` as StorageItemKey;
    const [value, setValue] = useState<T>(defaultValue);
    const valueRef = useRef(value);
    const defaultRef = useRef(defaultValue);
    // Moves on with every edit and every change seen, so an older read can tell.
    const versionRef = useRef(0);

    useEffect(() => {
        const show = (next: T) => {
            valueRef.current = next;
            setValue(next);
        };
        const readVersion = ++versionRef.current;
        const unwatch = storage.watch<T>(storageKey, (next) => {
            versionRef.current += 1;
            show(next ?? defaultRef.current);
        });
        storage.getItem<T>(storageKey).then(
            (stored) => {
                if (versionRef.current === readVersion) show(stored ?? defaultRef.current);
            },
            (error: unknown) => console.error(`Reading ${storageKey} failed:`, error),
        );
        return unwatch;
    }, [storageKey]);

    const set = useCallback<SetStorageValue<T>>((next) => {
        const resolved = typeof next === "function" ? (next as (current: T) => T)(valueRef.current) : next;
        versionRef.current += 1;
        valueRef.current = resolved;
        setValue(resolved);
        storage.setItem(storageKey, resolved).catch((error: unknown) => console.error(`Saving ${storageKey} failed:`, error));
    }, [storageKey]);

    return [value, set] as const;
}

// Read-only and live, for values only the background writes. A first read
// that finishes after a change was seen is dropped: it's older.
export function useStorageValue<T>(key: string, storageType: StorageValues = StorageValues.LOCAL): T | null {
    const storageKey = `${storageType}:${key}` as StorageItemKey;
    const [value, setValue] = useState<T | null>(null);

    useEffect(() => {
        let hasChanged = false;
        let isCurrent = true;
        const unwatch = storage.watch<T>(storageKey, (next) => {
            hasChanged = true;
            setValue(next ?? null);
        });
        storage.getItem<T>(storageKey).then(
            (stored) => {
                if (isCurrent && !hasChanged) setValue(stored ?? null);
            },
            (error: unknown) => console.error(`Reading ${storageKey} failed:`, error),
        );
        return () => {
            isCurrent = false;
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