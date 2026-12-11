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
    // This hook's writes that storage hasn't reported back yet, as JSON. In a
    // browser each report comes in its own task, so an older write's report can
    // come after a newer edit (a field typed into fast) and must not show.
    const unreportedRef = useRef<string[]>([]);

    useEffect(() => {
        const show = (next: T) => {
            valueRef.current = next;
            setValue(next);
        };
        const readVersion = ++versionRef.current;
        const unwatch = storage.watch<T>(storageKey, (next) => {
            const own = unreportedRef.current.indexOf(JSON.stringify(next ?? null));
            if (own !== -1) {
                // Shown already, or older than what's shown.
                unreportedRef.current = unreportedRef.current.slice(own + 1);
                return;
            }
            unreportedRef.current = [];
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
        unreportedRef.current = [...unreportedRef.current, JSON.stringify(resolved ?? null)];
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
