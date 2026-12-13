// @vitest-environment node
// Node, not jsdom: WXT's `#imports` transform hits an esbuild/jsdom TextEncoder clash there.
import { describe, it, expect, beforeEach } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import {
  getStorageItem,
  setStorageItem,
  getStorageItems,
  setStorageItems,
} from './useStorage';

describe('useStorage helpers', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  describe('getStorageItem', () => {
    // Callers must guard this null (`... || []`) before calling array methods on it.
    it('returns null for a key that was never set', async () => {
      expect(await getStorageItem('epicGames')).toBeNull();
    });

    it('round-trips a value through setStorageItem', async () => {
      await setStorageItem('counter', 3);
      expect(await getStorageItem<number>('counter')).toBe(3);
    });

    it('stores and returns arrays intact', async () => {
      const games = [{ title: 'A' }, { title: 'B' }];
      await setStorageItem('steamGames', games);
      expect(await getStorageItem('steamGames')).toEqual(games);
    });
  });

  describe('getStorageItems / setStorageItems', () => {
    it('writes and reads multiple keys by short name', async () => {
      await setStorageItems({ active: true, epicCheck: false });
      const result = await getStorageItems(['active', 'epicCheck']);
      expect(result).toEqual({ active: true, epicCheck: false });
    });

    it('returns null for keys that are unset', async () => {
      const result = await getStorageItems(['active']);
      expect(result.active).toBeNull();
    });
  });
});
