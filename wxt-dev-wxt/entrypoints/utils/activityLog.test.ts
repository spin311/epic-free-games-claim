// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { getStorageItem, setStorageItem } from '@/entrypoints/hooks/useStorage';
import {
  ACTIVITY_LOG_KEY,
  ActivityEntry,
  formatActivity,
  logActivity,
  MAX_ACTIVITY_ENTRIES,
  pageAddress,
  readActivityLog,
} from './activityLog';

const at = (minute: number) => new Date(Date.UTC(2026, 10, 30, 12, minute));

describe('logActivity', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('appends entries, oldest first, on one line each', async () => {
    await logActivity('run (scheduled): Epic Games OK', at(0));
    await logActivity('Epic Games claim p/game:\n  changed', at(1));

    expect(await readActivityLog()).toEqual([
      { at: '2026-11-30T12:00:00.000Z', text: 'run (scheduled): Epic Games OK' },
      { at: '2026-11-30T12:01:00.000Z', text: 'Epic Games claim p/game: changed' },
    ]);
  });

  // Claim tabs report at the same moment; each read-modify-write must see the last.
  it('loses nothing when entries come in together', async () => {
    await Promise.all(Array.from({ length: 5 }, (_, i) => logActivity(`entry ${i}`, at(i))));

    expect((await readActivityLog()).map((entry) => entry.text)).toEqual(['entry 0', 'entry 1', 'entry 2', 'entry 3', 'entry 4']);
  });

  it('keeps only the latest entries, each cut to its limit', async () => {
    for (let i = 0; i < MAX_ACTIVITY_ENTRIES + 5; i++) await logActivity(`entry ${i}`, at(i));
    await logActivity('x'.repeat(500), at(59));

    const log = await readActivityLog();
    expect(log).toHaveLength(MAX_ACTIVITY_ENTRIES);
    expect(log[0].text).toBe('entry 6');
    expect(log.at(-1)!.text.length).toBeLessThanOrEqual(200);
  });

  it('reads a missing or damaged log as empty', async () => {
    expect(await readActivityLog()).toEqual([]);
    await setStorageItem(ACTIVITY_LOG_KEY, 'not a list');
    expect(await readActivityLog()).toEqual([]);
    await setStorageItem(ACTIVITY_LOG_KEY, [{ at: 3 }, { at: '2026-11-30T12:00:00.000Z', text: 'kept' }]);
    expect(await readActivityLog()).toEqual([{ at: '2026-11-30T12:00:00.000Z', text: 'kept' }]);
  });

  it('starts over from a damaged log', async () => {
    await setStorageItem(ACTIVITY_LOG_KEY, 'not a list');
    await logActivity('fresh', at(0));
    expect(await getStorageItem(ACTIVITY_LOG_KEY)).toEqual([{ at: '2026-11-30T12:00:00.000Z', text: 'fresh' }]);
  });
});

describe('formatActivity', () => {
  const entries: ActivityEntry[] = [
    { at: '2026-11-30T12:00:00.000Z', text: 'first' },
    { at: '2026-11-30T12:01:00.000Z', text: 'second' },
    { at: '2026-11-30T12:02:00.000Z', text: 'third' },
  ];

  it('lists the newest first', () => {
    expect(formatActivity(entries, 1000)).toEqual([
      '  2026-11-30T12:02:00.000Z third',
      '  2026-11-30T12:01:00.000Z second',
      '  2026-11-30T12:00:00.000Z first',
    ]);
  });

  it('drops the oldest lines that do not fit', () => {
    const lines = formatActivity(entries, 70);
    expect(lines).toEqual(['  2026-11-30T12:02:00.000Z third', '  2026-11-30T12:01:00.000Z second']);
  });
});

describe('pageAddress', () => {
  it('keeps the host and path, never the query or hash', () => {
    expect(pageAddress('https://store.epicgames.com/p/game?lang=en-US&purchaseToken=secret#x')).toBe('store.epicgames.com/p/game');
  });

  it('says so for anything that is not an address', () => {
    expect(pageAddress(undefined)).toBe('unknown page');
    expect(pageAddress('not a url')).toBe('unknown page');
  });
});
