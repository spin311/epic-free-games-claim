import { describe, it, expect, beforeEach } from 'vitest';
import { CLAIM_RESUME_MAX_AGE_MS, markButtonReload, markClaimResume, takeButtonReload, takeClaimResume } from './claimResume';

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

  // A check that keeps failing reloads itself every ~10 s.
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

describe('reload for a missing buy button', () => {
  let storage: Storage;
  beforeEach(() => { storage = memoryStorage(); });

  it('resumes the claim once on the same game, after the page reloads', () => {
    expect(markButtonReload(storage, GAME, NOW)).toBe(true);
    expect(takeButtonReload(storage, 'https://store.epicgames.com/en-US/p/bread-and-fred-1db362', NOW + 5_000)).toBe(true);
    expect(takeButtonReload(storage, GAME, NOW + 6_000)).toBe(false);
  });

  it("doesn't resume on another game's page, after 15 minutes, or with nothing marked", () => {
    markButtonReload(storage, GAME, NOW);
    expect(takeButtonReload(storage, 'https://store.epicgames.com/p/other-game', NOW + 5_000)).toBe(false);
    markButtonReload(storage, GAME, NOW);
    expect(takeButtonReload(storage, GAME, NOW + CLAIM_RESUME_MAX_AGE_MS + 1)).toBe(false);
    expect(takeButtonReload(storage, GAME, NOW)).toBe(false);
  });

  // A page whose address names no game can't be resumed, so it must not be reloaded either.
  it('says when nothing was marked', () => {
    expect(markButtonReload(storage, 'https://store.epicgames.com/en-US/', NOW)).toBe(false);
    const blocked = { setItem: () => { throw new Error('denied'); } };
    expect(markButtonReload(blocked, GAME, NOW)).toBe(false);
  });

  it("is apart from the security check's mark", () => {
    markClaimResume(storage, GAME, NOW);
    expect(takeButtonReload(storage, GAME, NOW + 1_000)).toBe(false);
    expect(takeClaimResume(storage, GAME, NOW + 1_000)).toBe(NOW);

    markButtonReload(storage, GAME, NOW);
    expect(takeClaimResume(storage, GAME, NOW + 1_000)).toBeNull();
    expect(takeButtonReload(storage, GAME, NOW + 1_000)).toBe(true);
  });

  it('never throws when the page blocks storage', () => {
    const blocked = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } };
    expect(() => markButtonReload(blocked, GAME, NOW)).not.toThrow();
    expect(takeButtonReload(blocked, GAME, NOW)).toBe(false);
  });
});
