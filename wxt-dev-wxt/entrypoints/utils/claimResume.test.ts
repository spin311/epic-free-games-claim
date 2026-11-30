import { describe, it, expect, beforeEach } from 'vitest';
import { CLAIM_RESUME_MAX_AGE_MS, markClaimResume, takeClaimResume } from './claimResume';

const GAME = 'https://store.epicgames.com/p/bread-and-fred-1db362?lang=en-US';
const NOW = Date.parse('2026-11-30T12:00:00Z');

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() { return items.size; },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => { items.delete(key); },
    setItem: (key, value) => { items.set(key, String(value)); },
  };
}

describe('claim resume after a reload', () => {
  let storage: Storage;
  beforeEach(() => { storage = memoryStorage(); });

  it('resumes once on the same game, after the page reloads, with when the check began', () => {
    markClaimResume(storage, GAME, NOW);
    expect(takeClaimResume(storage, 'https://store.epicgames.com/en-US/p/bread-and-fred-1db362', NOW + 5_000)).toBe(NOW);
    expect(takeClaimResume(storage, GAME, NOW + 6_000)).toBeNull();
  });

  // Seen live: a check that keeps failing reloads itself every ~10 s.
  it('keeps when the check began across reloads, so a reload loop ends', () => {
    markClaimResume(storage, GAME, NOW);
    const since = takeClaimResume(storage, GAME, NOW + 10_000)!;
    markClaimResume(storage, GAME, since);

    expect(takeClaimResume(storage, GAME, NOW + 20_000)).toBe(NOW);
    markClaimResume(storage, GAME, NOW);
    expect(takeClaimResume(storage, GAME, NOW + CLAIM_RESUME_MAX_AGE_MS + 1)).toBeNull();
  });

  it("doesn't resume on another page the tab moved on to", () => {
    markClaimResume(storage, GAME, NOW);
    expect(takeClaimResume(storage, 'https://store.epicgames.com/p/other-game', NOW + 5_000)).toBeNull();
  });

  it("doesn't resume once the mark is too old", () => {
    markClaimResume(storage, GAME, NOW);
    expect(takeClaimResume(storage, GAME, NOW + CLAIM_RESUME_MAX_AGE_MS + 1)).toBeNull();
  });

  it("doesn't resume without a mark, or with an unreadable one", () => {
    expect(takeClaimResume(storage, GAME, NOW)).toBeNull();
    storage.setItem('freeGameClaimer.resumeClaim', '{not json');
    expect(takeClaimResume(storage, GAME, NOW)).toBeNull();
  });

  it('never throws when the page blocks storage', () => {
    const blocked = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } };
    expect(() => markClaimResume(blocked, GAME, NOW)).not.toThrow();
    expect(takeClaimResume(blocked, GAME, NOW)).toBeNull();
  });
});
