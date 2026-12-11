// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { getStorageItem, setStorageItem } from '@/entrypoints/hooks/useStorage';
import { incrementCounter } from './helpers';

beforeEach(() => {
  fakeBrowser.reset();
});

describe('incrementCounter', () => {
  // With no counter stored yet (the popup writes 0 only once opened), the first claim must store 1,
  // not [1], and later ones must not grow into [1, 1, ...].
  it('starts from zero when no counter is stored yet', async () => {
    await incrementCounter();

    expect(await getStorageItem('counter')).toBe(1);
  });

  it('adds to a stored count', async () => {
    await setStorageItem('counter', 3);

    await incrementCounter();

    expect(await getStorageItem('counter')).toBe(4);
  });

  it('repairs a count already stored as a list', async () => {
    await setStorageItem('counter', [1, 1]);

    await incrementCounter();

    expect(await getStorageItem('counter')).toBe(3);
  });
});
