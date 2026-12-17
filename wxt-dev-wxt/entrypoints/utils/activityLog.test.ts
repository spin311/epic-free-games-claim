// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { getStorageItem, setStorageItem } from '@/entrypoints/hooks/useStorage';
import {
  ACTIVITY_LOG_KEY,
  ActivityEntry,
  ERROR_REPEAT_MS,
  formatActivity,
  logActivity,
  logActivityUnlessRecent,
  logError,
  MAX_ACTIVITY_ENTRIES,
  MAX_ACTIVITY_TEXT,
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
    expect(log.at(-1)!.text.length).toBeLessThanOrEqual(MAX_ACTIVITY_TEXT);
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

describe('logActivityUnlessRecent', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('logs the same line once within the window, and again after it', async () => {
    const day = 24 * 60 * 60_000;
    const start = new Date('2026-12-13T10:00:00Z');
    await logActivityUnlessRecent('Steam: 1 game skipped by your rules (rating)', day, start);
    await logActivityUnlessRecent('Steam: 1 game skipped by your rules (rating)', day, new Date(start.getTime() + day - 1));
    await logActivityUnlessRecent('Steam: 2 games skipped by your rules (rating)', day, new Date(start.getTime() + 1));
    await logActivityUnlessRecent('Steam: 1 game skipped by your rules (rating)', day, new Date(start.getTime() + day));

    expect((await readActivityLog()).map((entry) => entry.text)).toEqual([
      'Steam: 1 game skipped by your rules (rating)',
      'Steam: 2 games skipped by your rules (rating)',
      'Steam: 1 game skipped by your rules (rating)',
    ]);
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

describe('logError', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('logs an error with where it happened', async () => {
    const error = new Error('No tab with id: 12');
    error.stack = 'Error: No tab with id: 12\n    at Object.closeTab (chrome-extension://abc/background.js:4:56)';

    await logError('message closeTab', error, at(0));

    expect(await readActivityLog()).toEqual([
      { at: '2026-11-30T12:00:00.000Z', text: 'error in message closeTab: Error: No tab with id: 12 (at Object.closeTab background.js:4:56)' },
    ]);
  });

  it('does not log the input quoted by a parser', async () => {
    await logError('checkGog', new SyntaxError('Invalid input: <private>'), at(0));

    expect((await readActivityLog())[0].text).toBe('error in checkGog: SyntaxError');
  });

  // An error on every alarm or message must not push everything else out.
  it('logs the same error again only after an hour', async () => {
    const start = at(10).getTime();
    await logError('alarm', 'quota exceeded', new Date(start));
    await logError('alarm', 'quota exceeded', new Date(start + ERROR_REPEAT_MS - 1));
    await logError('alarm', 'another failure', new Date(start + 1));
    await logError('alarm', 'quota exceeded', new Date(start + ERROR_REPEAT_MS));

    expect((await readActivityLog()).map((entry) => entry.text)).toEqual([
      'error in alarm: quota exceeded',
      'error in alarm: another failure',
      'error in alarm: quota exceeded',
    ]);
  });

  // Chrome stops an idle worker, and its memory with it.
  it('reads repeats from the log, so a restarted worker skips them too', async () => {
    await setStorageItem(ACTIVITY_LOG_KEY, [{ at: at(30).toISOString(), text: 'error in alarm: storage is full' }]);

    await logError('alarm', 'storage is full', at(40));

    expect(await readActivityLog()).toHaveLength(1);
  });

  // A message's error is logged, then thrown back to its sender, and can come
  // round again as an unhandled rejection.
  it('logs an error object once, wherever it comes round again', async () => {
    const error = new Error('once only');
    error.stack = '';

    await logError('message "claim"', error, at(20));
    await logError('background', error, at(21));

    expect((await readActivityLog()).map((entry) => entry.text)).toEqual(['error in message "claim": Error: once only']);
  });
});
