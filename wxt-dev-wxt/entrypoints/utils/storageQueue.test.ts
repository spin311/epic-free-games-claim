// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { storage } from '#imports';
import { getStorageItem, setStorageItem } from '@/entrypoints/hooks/useStorage.ts';
import { updateStorageItem } from './storageQueue';

const appended = (item: string) => (current: string[] | null) => [...(current ?? []), item];

beforeEach(() => {
  fakeBrowser.reset();
  vi.restoreAllMocks();
});

describe('updateStorageItem', () => {
  it('stores what the update returns and gives it back', async () => {
    await setStorageItem('claimed', ['a']);

    const result = await updateStorageItem<string[]>('claimed', appended('b'));

    expect(result).toEqual(['a', 'b']);
    expect(await getStorageItem('claimed')).toEqual(['a', 'b']);
  });

  it('keeps every change when updates of one key overlap', async () => {
    await Promise.all(['a', 'b', 'c', 'd'].map((item) => updateStorageItem<string[]>('claimed', appended(item))));

    expect(await getStorageItem('claimed')).toEqual(['a', 'b', 'c', 'd']);
  });

  it('runs an update only after the one before it has been written', async () => {
    const events: string[] = [];
    const slow = updateStorageItem<string[]>('claimed', async (current) => {
      events.push('slow read');
      await new Promise((resolve) => setTimeout(resolve, 5));
      events.push('slow done');
      return [...(current ?? []), 'slow'];
    });
    const fast = updateStorageItem<string[]>('claimed', (current) => {
      events.push('fast read');
      return [...(current ?? []), 'fast'];
    });

    await Promise.all([slow, fast]);

    expect(events).toEqual(['slow read', 'slow done', 'fast read']);
    expect(await getStorageItem('claimed')).toEqual(['slow', 'fast']);
  });

  it('writes nothing when the update returns what it was given', async () => {
    await setStorageItem('claimed', ['a']);
    const write = vi.spyOn(storage, 'setItem');

    await updateStorageItem<string[]>('claimed', (current) => current);

    expect(write).not.toHaveBeenCalled();
  });

  it('lets a later update run after one that failed', async () => {
    const failed = updateStorageItem<string[]>('claimed', () => { throw new Error('boom'); });
    const later = updateStorageItem<string[]>('claimed', appended('a'));

    await expect(failed).rejects.toThrow('boom');
    await expect(later).resolves.toEqual(['a']);
  });

  it('does not hold one key back for another', async () => {
    let release: () => void = () => {};
    const held = updateStorageItem<string[]>('claimed', async (current) => {
      await new Promise<void>((resolve) => { release = resolve; });
      return current;
    });

    await expect(updateStorageItem<string[]>('attempts', appended('a'))).resolves.toEqual(['a']);
    release();
    await held;
  });
});
