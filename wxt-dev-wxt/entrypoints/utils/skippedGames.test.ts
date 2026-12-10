// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { getStorageItem, setStorageItem } from '@/entrypoints/hooks/useStorage';
import { Platforms } from '@/entrypoints/enums/platforms';
import { FreeGame } from '@/entrypoints/types/freeGame';
import {
  SKIPPED_GAMES_KEY,
  clearSkippedGames,
  getSkippedGames,
  isGameSkipped,
  isSkipKey,
  pruneSkippedGames,
  pruneStoredSkippedGames,
  readSkippedGames,
  setGameSkipped,
  skipKey,
  withoutSkippedGames,
} from '../utils/skippedGames';

function game(overrides: Partial<FreeGame> = {}): FreeGame {
  return {
    title: 'Some Game',
    platform: Platforms.Epic,
    link: 'https://store.epicgames.com/en-US/p/some-game-0befd9',
    img: '/icon/128.png',
    ...overrides,
  };
}

beforeEach(() => {
  fakeBrowser.reset();
});

describe('skipKey', () => {
  it('uses the Epic product key, not the locale or the query', () => {
    expect(skipKey(game())).toBe('epic:p/some-game-0befd9');
    expect(skipKey(game({ link: 'https://store.epicgames.com/p/some-game-0befd9?lang=de-DE' })))
      .toBe('epic:p/some-game-0befd9');
  });

  it('keeps a bundle apart from a product of the same slug', () => {
    expect(skipKey(game({ link: 'https://store.epicgames.com/en-US/bundle/some-bundle' })))
      .toBe('epic:bundle/some-bundle');
  });

  // The hub link stands for no single game: skipping it would skip every game
  // that falls back to it.
  it('gives no key to an Epic link that names no product', () => {
    expect(skipKey(game({ link: 'https://store.epicgames.com/en-US/free-games' }))).toBeNull();
  });

  it('keys each other store by its own link, under its own platform', () => {
    expect(skipKey(game({ platform: Platforms.Steam, link: 'https://store.steampowered.com/app/1/' })))
      .toBe('steam:app/1');
    expect(skipKey(game({ platform: Platforms.GOG, link: 'https://www.gog.com/giveaway/1' })))
      .toBe('gog:https://www.gog.com/giveaway/1');
    expect(skipKey(game({ platform: Platforms.IndieGala, link: 'https://freebies.indiegala.com/leaper' })))
      .toBe('indiegala:https://freebies.indiegala.com/leaper');
  });

  // Prime's link is rewritten to the user's own Luna site on every run, so the
  // host must not take part in the key or the entry would never match again.
  it("keys a Prime offer by its Luna path, whichever regional site it is on", () => {
    expect(skipKey(game({ platform: Platforms.PrimeGaming, link: 'https://luna.amazon.com/claims/home?x=1' })))
      .toBe('prime:/claims/home');
    expect(skipKey(game({ platform: Platforms.PrimeGaming, link: 'https://luna.amazon.de/claims/home' })))
      .toBe('prime:/claims/home');
    expect(skipKey(game({ platform: Platforms.PrimeGaming, link: 'https://luna.amazon.co.uk/claims/home' })))
      .toBe('prime:/claims/home');
  });

  it('gives no Prime key to a link outside the Luna sites', () => {
    expect(skipKey(game({ platform: Platforms.PrimeGaming, link: 'https://example.com/claims/home' })))
      .toBeNull();
    expect(skipKey(game({ platform: Platforms.PrimeGaming, link: 'not a url' }))).toBeNull();
  });

  it('gives no key to a game with no link', () => {
    expect(skipKey(game({ platform: Platforms.Steam, link: '' }))).toBeNull();
  });
});

describe('Steam stable skip identities and migration', () => {
  const oldAt = '2026-01-01T00:00:00.000Z';
  const newerAt = '2026-12-01T00:00:00.000Z';
  const steam = (link: string) => game({platform: Platforms.Steam, link});
  const legacy = 'steam:https://store.steampowered.com/app/123/Old_Title/?snr=old';

  it.each(['app', 'sub', 'bundle'])('keys a Steam %s by product kind and id, ignoring slug/query/fragment', (kind) => {
    expect(skipKey(steam(`https://store.steampowered.com/${kind}/123/Old_Title/?snr=old#offer`))).toBe(`steam:${kind}/123`);
    expect(skipKey(steam(`https://store.steampowered.com/${kind}/123/New_Title/?snr=new`))).toBe(`steam:${kind}/123`);
  });

  it('keeps app, sub and bundle apart and retains the old rule for unknown pages', () => {
    expect(['app', 'sub', 'bundle'].map(kind => skipKey(steam(`https://store.steampowered.com/${kind}/123/`))))
      .toEqual(['steam:app/123', 'steam:sub/123', 'steam:bundle/123']);
    for (const link of ['https://store.steampowered.com/sale/event', 'https://example.com/app/123/', 'not a URL']) {
      expect(skipKey(steam(link))).toBe(`steam:${link}`);
    }
  });

  it('reads legacy aliases as canonical keys without changing other platforms', () => {
    expect(readSkippedGames({[legacy]: oldAt, 'steam:sub/123': newerAt, 'epic:p/a': oldAt}))
      .toEqual({'steam:app/123': oldAt, 'steam:sub/123': newerAt, 'epic:p/a': oldAt});
  });

  it('keeps the latest reliable skip when aliases collide, independent of order', () => {
    const entries = [[legacy, oldAt], ['steam:app/123', newerAt]];
    for (const list of [entries, [...entries].reverse()]) {
      expect(readSkippedGames(Object.fromEntries(list))).toEqual({'steam:app/123': newerAt});
    }
  });

  it.each(['invalid timestamp', '', '1970-01-01T00:00:00.000Z'])('conservatively retains incomparable alias timestamp %s', (invalid) => {
    const entries = [[legacy, invalid], ['steam:app/123', newerAt]];
    for (const list of [entries, [...entries].reverse()]) {
      const normalized = readSkippedGames(Object.fromEntries(list));
      expect(normalized).toEqual({'steam:app/123': invalid});
      expect(pruneSkippedGames(normalized, Platforms.Steam, [steam('https://store.steampowered.com/app/123/?snr=new')]))
        .toEqual(normalized);
    }
  });

  it('matches legacy records when filtering a changed URL before a storage migration', () => {
    const current = steam('https://store.steampowered.com/app/123/New_Title/?snr=new');
    expect(isGameSkipped(current, {[legacy]: oldAt})).toBe(true);
    expect(withoutSkippedGames([current], {[legacy]: oldAt})).toEqual([]);
    expect(pruneSkippedGames({[legacy]: oldAt}, Platforms.Steam, [current])).toEqual({'steam:app/123': oldAt});
  });

  it('writes a canonical key and removes all legacy aliases through an old popup message key', async () => {
    await setStorageItem(SKIPPED_GAMES_KEY, {[legacy]: oldAt, 'steam:app/123': newerAt, 'epic:p/a': oldAt});
    await setGameSkipped(legacy, false);
    expect(await getStorageItem(SKIPPED_GAMES_KEY)).toEqual({'epic:p/a': oldAt});
    await setGameSkipped(legacy, true, new Date(newerAt));
    expect(await getStorageItem(SKIPPED_GAMES_KEY)).toEqual({'epic:p/a': oldAt, 'steam:app/123': newerAt});
  });

  it('persists legacy migration even when pruning keeps every logical entry', async () => {
    await setStorageItem(SKIPPED_GAMES_KEY, {[legacy]: oldAt, 'epic:p/a': oldAt});
    await pruneStoredSkippedGames(Platforms.Steam, [steam('https://store.steampowered.com/app/123/?snr=new')]);
    expect(await getStorageItem(SKIPPED_GAMES_KEY)).toEqual({'steam:app/123': oldAt, 'epic:p/a': oldAt});
  });
});

describe('GOG fallback skip identities', () => {
  it('gives different title-only giveaways no shared homepage key', () => {
    const first = game({ title: 'First giveaway', platform: Platforms.GOG, link: 'https://www.gog.com/' });
    const second = game({ title: 'Second giveaway', platform: Platforms.GOG, link: 'https://www.gog.com/' });
    expect(skipKey(first)).toBeNull();
    expect(skipKey(second)).toBeNull();
    expect(withoutSkippedGames([first, second], {
      'gog:https://www.gog.com/': '2026-12-01T00:00:00.000Z',
    })).toEqual([first, second]);
  });

  it('gives homepages no identity from a locale, query or fragment', () => {
    for (const link of [
      'https://www.gog.com',
      'https://www.gog.com/?giveaway=first#product',
      'https://www.gog.com/en/',
      'https://www.gog.com/en?giveaway=second#claim',
      'https://www.gog.com/zh-CN/',
      'https://www.gog.com/zh-TW?product=123#giveaway',
      'https://gog.com/de/',
      'https://www.gog.com/pt-BR/?id=123',
      'https://www.gog.com/EN',
      'https://www.gog.com/ZH-cn/?giveaway=third#claim',
    ]) {
      expect(skipKey(game({ platform: Platforms.GOG, link })), link).toBeNull();
    }
  });

  it('preserves the full-link identity of real products', () => {
    for (const link of [
      'https://www.gog.com/game/some_game',
      'https://www.gog.com/en/game/some_game',
      'https://www.gog.com/zh-CN/game/some_game?source=giveaway#details',
    ]) {
      expect(skipKey(game({ platform: Platforms.GOG, link }))).toBe(`gog:${link}`);
    }
  });

  it('gives no key to a malformed GOG URL', () => {
    expect(skipKey(game({ platform: Platforms.GOG, link: 'not a url' }))).toBeNull();
  });
});

describe('readSkippedGames', () => {
  it('reads what was stored and drops anything that is not a timestamp', () => {
    expect(readSkippedGames({ 'epic:p/a': '2026-12-11T00:00:00.000Z', 'epic:p/b': 7 }))
      .toEqual({ 'epic:p/a': '2026-12-11T00:00:00.000Z' });
  });

  it('reads nothing stored, a list and a null as no record', () => {
    expect(readSkippedGames(null)).toEqual({});
    expect(readSkippedGames(undefined)).toEqual({});
    expect(readSkippedGames(['epic:p/a'])).toEqual({});
    expect(readSkippedGames('nonsense')).toEqual({});
  });
});

describe('isGameSkipped / withoutSkippedGames', () => {
  it('filters out the games the user skipped, and only those', () => {
    const skipped = { 'epic:p/a': '2026-12-11T00:00:00.000Z' };
    const a = game({ title: 'A', link: 'https://store.epicgames.com/en-US/p/a' });
    const b = game({ title: 'B', link: 'https://store.epicgames.com/en-US/p/b' });

    expect(isGameSkipped(a, skipped)).toBe(true);
    expect(isGameSkipped(b, skipped)).toBe(false);
    expect(withoutSkippedGames([a, b], skipped).map((g) => g.title)).toEqual(['B']);
  });

  it('keeps every game when nothing is skipped', () => {
    const games = [game(), game({ platform: Platforms.Steam, link: 'https://store.steampowered.com/app/2/' })];
    expect(withoutSkippedGames(games, {})).toEqual(games);
  });
});

// Pruned to what's listed, so an entry cannot outlive its giveaway: skipping
// this week's freebie says nothing about the same game when it is free again.
describe('pruneSkippedGames', () => {
  it('drops an Epic entry once the game is no longer listed', () => {
    const skipped = {
      'epic:p/gone': '2026-12-01T00:00:00.000Z',
      'epic:p/still-free': '2026-12-01T00:00:00.000Z',
    };
    const listed = [game({ link: 'https://store.epicgames.com/en-US/p/still-free' })];

    expect(pruneSkippedGames(skipped, Platforms.Epic, listed))
      .toEqual({ 'epic:p/still-free': '2026-12-01T00:00:00.000Z' });
  });

  it("leaves another store's entries alone", () => {
    const skipped = {
      'epic:p/gone': '2026-12-01T00:00:00.000Z',
      'steam:https://store.steampowered.com/app/1/': '2026-12-01T00:00:00.000Z',
    };

    // Steam's list says nothing about Epic's entries.
    expect(pruneSkippedGames(skipped, Platforms.Steam, [])).toEqual({
      'epic:p/gone': '2026-12-01T00:00:00.000Z',
    });
  });

  // A store with nothing free prunes its own record: the giveaway is over.
  it('drops every entry of a platform whose list is empty', () => {
    const skipped = { 'gog:https://www.gog.com/giveaway/1': '2026-12-01T00:00:00.000Z' };
    expect(pruneSkippedGames(skipped, Platforms.GOG, [])).toEqual({});
  });

  // A listed game that yields no key (Epic's hub fallback) matches nothing, so
  // it can't keep an entry alive: the record holds exactly the games the store
  // still names.
  it('counts a listed game that yields no key as "not this game"', () => {
    const skipped = { 'epic:p/a': '2026-12-01T00:00:00.000Z' };
    const listed = [game({ link: 'https://store.epicgames.com/en-US/free-games' })];

    expect(pruneSkippedGames(skipped, Platforms.Epic, listed)).toEqual({});
  });
});

describe('pruning giveaway periods', () => {
  const at = '2026-01-01T12:00:00.000Z';
  const skipped = { 'epic:p/some-game-0befd9': at };
  const newStart = '2026-12-01T00:00:00.000Z';

  it('expires a skipped game when its next giveaway starts after the skip', () => {
    expect(pruneSkippedGames(skipped, Platforms.Epic, [game({ startDate: newStart })])).toEqual({});
  });

  it('keeps a skip made during or exactly at the start of this giveaway', () => {
    for (const startDate of ['2026-01-01T00:00:00.000Z', at]) {
      expect(pruneSkippedGames(skipped, Platforms.Epic, [game({ startDate })])).toEqual(skipped);
    }
  });

  it('expires a key only when all listed versions start later, in either order', () => {
    const listed = [
      game({ startDate: newStart }),
      game({
        link: 'https://store.epicgames.com/zh-CN/p/some-game-0befd9?lang=zh-CN',
        mobilePlatform: 'android',
        startDate: '2026-12-02T00:00:00.000Z',
      }),
    ];
    expect(pruneSkippedGames(skipped, Platforms.Epic, listed)).toEqual({});
    expect(pruneSkippedGames(skipped, Platforms.Epic, [...listed].reverse())).toEqual({});
  });

  it('keeps a key when any listed version covers the skip, in either order', () => {
    const listed = [
      game({ startDate: newStart }),
      game({ mobilePlatform: 'ios', startDate: '2026-01-01T00:00:00.000Z' }),
    ];
    expect(pruneSkippedGames(skipped, Platforms.Epic, listed)).toEqual(skipped);
    expect(pruneSkippedGames(skipped, Platforms.Epic, [...listed].reverse())).toEqual(skipped);
  });

  it.each([
    undefined,
    '',
    'not a date',
    '1970-01-01T00:00:00.000Z',
    '1969-12-31T23:59:59.000Z',
  ])('keeps a key when one version has an unreliable start (%s), in either order', (startDate) => {
    const listed = [game({ startDate: newStart }), game({ startDate })];
    expect(pruneSkippedGames(skipped, Platforms.Epic, listed)).toEqual(skipped);
    expect(pruneSkippedGames(skipped, Platforms.Epic, [...listed].reverse())).toEqual(skipped);
  });

  it('retains a listed key when its stored skip timestamp cannot be compared', () => {
    const invalid = { 'epic:p/some-game-0befd9': 'invalid timestamp' };
    expect(pruneSkippedGames(invalid, Platforms.Epic, [game({ startDate: newStart })])).toEqual(invalid);
  });

  it('compares instants with timezone offsets rather than date strings', () => {
    const record = { 'epic:p/some-game-0befd9': newStart };
    expect(pruneSkippedGames(record, Platforms.Epic, [
      game({ startDate: '2026-12-01T07:00:00+08:00' }),
    ])).toEqual(record);
    expect(pruneSkippedGames(record, Platforms.Epic, [
      game({ startDate: '2026-11-30T20:00:00-05:00' }),
    ])).toEqual({});
  });

  it('prunes each product independently and leaves other platforms untouched', () => {
    const record = {
      ...skipped,
      'epic:p/still-current': at,
      'gog:https://www.gog.com/en/game/another_game': at,
    };
    const listed = [
      game({ startDate: newStart }),
      game({ link: 'https://store.epicgames.com/en-US/p/still-current' }),
      game({
        platform: Platforms.GOG,
        link: 'https://www.gog.com/en/game/another_game',
        startDate: newStart,
      }),
    ];
    expect(pruneSkippedGames(record, Platforms.Epic, listed)).toEqual({
      'epic:p/still-current': at,
      'gog:https://www.gog.com/en/game/another_game': at,
    });
    expect(record['epic:p/some-game-0befd9']).toBe(at);
  });
});

describe('concurrent skip updates', () => {
  it('keeps both games when separate claim tabs report skips together', async () => {
    const now = new Date('2026-12-11T10:00:00.000Z');
    await Promise.all([
      setGameSkipped('epic:p/a', true, now),
      setGameSkipped('epic:p/b', true, now),
    ]);

    expect(await getSkippedGames()).toEqual({
      'epic:p/a': now.toISOString(),
      'epic:p/b': now.toISOString(),
    });
  });

  it('does not restore expired entries when a skip overlaps pruning', async () => {
    const at = '2026-12-11T10:00:00.000Z';
    await setStorageItem(SKIPPED_GAMES_KEY, { 'epic:p/expired': at });
    await Promise.all([
      pruneStoredSkippedGames(Platforms.Epic, []),
      setGameSkipped('gog:https://www.gog.com/giveaway/1', true, new Date(at)),
    ]);

    expect(await getSkippedGames()).toEqual({ 'gog:https://www.gog.com/giveaway/1': at });
  });

  it('finishes restoring all games after an earlier skip write', async () => {
    await Promise.all([
      setGameSkipped('epic:p/a', true),
      clearSkippedGames(),
    ]);
    expect(await getSkippedGames()).toEqual({});
  });

  it('keeps a new skip made after restoring all games', async () => {
    const now = new Date('2026-12-11T10:00:00.000Z');
    await setGameSkipped('epic:p/a', true, now);
    await Promise.all([
      clearSkippedGames(),
      setGameSkipped('epic:p/b', true, now),
    ]);
    expect(await getSkippedGames()).toEqual({ 'epic:p/b': now.toISOString() });
  });

  it('continues processing skips after a storage write fails', async () => {
    const set = vi.spyOn(fakeBrowser.storage.local, 'set').mockRejectedValueOnce(new Error('storage unavailable'));
    try {
      await expect(setGameSkipped('epic:p/a', true)).rejects.toThrow('storage unavailable');
      const now = new Date('2026-12-11T10:00:00.000Z');
      await setGameSkipped('epic:p/b', true, now);
      expect(await getSkippedGames()).toEqual({ 'epic:p/b': now.toISOString() });
    } finally {
      set.mockRestore();
    }
  });
});

describe('queued giveaway expiration', () => {
  const old = '2026-01-01T12:00:00.000Z';
  const renewed = '2026-12-02T12:00:00.000Z';
  const listed = [game({ startDate: '2026-12-01T00:00:00.000Z' })];

  it('writes expiration back without changing another platform', async () => {
    await setStorageItem(SKIPPED_GAMES_KEY, {
      'epic:p/some-game-0befd9': old,
      'gog:https://www.gog.com/en/game/another_game': old,
    });
    const set = vi.spyOn(fakeBrowser.storage.local, 'set');
    try {
      await pruneStoredSkippedGames(Platforms.Epic, listed);
      expect(set).toHaveBeenCalledTimes(1);
      expect(await getSkippedGames()).toEqual({ 'gog:https://www.gog.com/en/game/another_game': old });
    } finally {
      set.mockRestore();
    }
  });

  it('does not write when one version has an unknown start', async () => {
    const record = { 'epic:p/some-game-0befd9': old };
    await setStorageItem(SKIPPED_GAMES_KEY, record);
    const set = vi.spyOn(fakeBrowser.storage.local, 'set');
    try {
      await pruneStoredSkippedGames(Platforms.Epic, [...listed, game({ startDate: 'invalid' })]);
      expect(set).not.toHaveBeenCalled();
      expect(await getSkippedGames()).toEqual(record);
    } finally {
      set.mockRestore();
    }
  });

  it('preserves a renewed skip queued before pruning the next giveaway', async () => {
    await setStorageItem(SKIPPED_GAMES_KEY, { 'epic:p/some-game-0befd9': old });
    await Promise.all([
      setGameSkipped('epic:p/some-game-0befd9', true, new Date(renewed)),
      pruneStoredSkippedGames(Platforms.Epic, listed),
    ]);
    expect(await getSkippedGames()).toEqual({ 'epic:p/some-game-0befd9': renewed });
  });

  it('keeps a fresh skip queued after pruning an expired giveaway', async () => {
    await setStorageItem(SKIPPED_GAMES_KEY, { 'epic:p/some-game-0befd9': old });
    const set = vi.spyOn(fakeBrowser.storage.local, 'set');
    try {
      await Promise.all([
        pruneStoredSkippedGames(Platforms.Epic, listed),
        setGameSkipped('epic:p/some-game-0befd9', true, new Date(renewed)),
      ]);
      expect(set.mock.calls.map(([items]: [Record<string, unknown>]) => items[SKIPPED_GAMES_KEY])).toEqual([
        {},
        { 'epic:p/some-game-0befd9': renewed },
      ]);
      expect(await getSkippedGames()).toEqual({ 'epic:p/some-game-0befd9': renewed });
    } finally {
      set.mockRestore();
    }
  });

  it('serializes set, expiring prune, clear and a new skip behind an in-flight write', async () => {
    let release!: () => void;
    let entered!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const originalSet = fakeBrowser.storage.local.set.bind(fakeBrowser.storage.local);
    const set = vi.spyOn(fakeBrowser.storage.local, 'set').mockImplementationOnce(async (items: Record<string, unknown>) => {
      entered();
      await blocked;
      await originalSet(items);
    });
    const pending = Promise.all([
      setGameSkipped('epic:p/some-game-0befd9', true, new Date(old)),
      pruneStoredSkippedGames(Platforms.Epic, listed),
      clearSkippedGames(),
      setGameSkipped('gog:https://www.gog.com/en/game/new_game', true, new Date(renewed)),
    ]);
    try {
      await started;
      expect(set).toHaveBeenCalledTimes(1);
      release();
      await pending;
      expect(set.mock.calls.map(([items]: [Record<string, unknown>]) => items[SKIPPED_GAMES_KEY])).toEqual([
        { 'epic:p/some-game-0befd9': old },
        {},
        {},
        { 'gog:https://www.gog.com/en/game/new_game': renewed },
      ]);
      expect(await getSkippedGames()).toEqual({ 'gog:https://www.gog.com/en/game/new_game': renewed });
    } finally {
      release();
      await pending;
      set.mockRestore();
    }
  });

  it('continues with clear and set after an expiring prune write fails', async () => {
    await setStorageItem(SKIPPED_GAMES_KEY, { 'epic:p/some-game-0befd9': old });
    const set = vi.spyOn(fakeBrowser.storage.local, 'set').mockRejectedValueOnce(new Error('prune unavailable'));
    try {
      const results = await Promise.allSettled([
        pruneStoredSkippedGames(Platforms.Epic, listed),
        clearSkippedGames(),
        setGameSkipped('epic:p/new', true, new Date(renewed)),
      ]);
      expect(results.map((result) => result.status)).toEqual(['rejected', 'fulfilled', 'fulfilled']);
      expect(await getSkippedGames()).toEqual({ 'epic:p/new': renewed });
    } finally {
      set.mockRestore();
    }
  });
});

describe('setGameSkipped', () => {
  it('stores a timestamp for the game skipped', async () => {
    await setGameSkipped('epic:p/a', true, new Date('2026-12-11T10:00:00.000Z'));

    expect(await getStorageItem(SKIPPED_GAMES_KEY)).toEqual({ 'epic:p/a': '2026-12-11T10:00:00.000Z' });
  });

  it('removes the entry when the game is un-skipped, keeping the others', async () => {
    await setGameSkipped('epic:p/a', true, new Date('2026-12-11T10:00:00.000Z'));
    await setGameSkipped('epic:p/b', true, new Date('2026-12-11T10:00:00.000Z'));

    await setGameSkipped('epic:p/a', false);

    expect(await getSkippedGames()).toEqual({ 'epic:p/b': '2026-12-11T10:00:00.000Z' });
  });

  it('un-skipping a game that was never skipped changes nothing', async () => {
    await setGameSkipped('epic:p/a', true, new Date('2026-12-11T10:00:00.000Z'));
    await setGameSkipped('epic:p/never', false);

    expect(await getSkippedGames()).toEqual({ 'epic:p/a': '2026-12-11T10:00:00.000Z' });
  });
});

// The write is skipped when pruning drops nothing, so a run can never
// overwrite a newer record (the popup's toggle) with what it read a moment
// earlier.
describe('pruneStoredSkippedGames', () => {
  it('writes the pruned record back', async () => {
    await setStorageItem(SKIPPED_GAMES_KEY, {
      'epic:p/gone': '2026-12-01T00:00:00.000Z',
      'epic:p/still-free': '2026-12-01T00:00:00.000Z',
    });

    await pruneStoredSkippedGames(Platforms.Epic, [
      game({ link: 'https://store.epicgames.com/en-US/p/still-free' }),
    ]);

    expect(await getSkippedGames()).toEqual({ 'epic:p/still-free': '2026-12-01T00:00:00.000Z' });
  });

  it('leaves the stored record untouched when everything is still listed', async () => {
    await setStorageItem(SKIPPED_GAMES_KEY, { 'epic:p/a': '2026-12-01T00:00:00.000Z' });

    await pruneStoredSkippedGames(Platforms.Epic, [
      game({ link: 'https://store.epicgames.com/en-US/p/a' }),
    ]);

    expect(await getSkippedGames()).toEqual({ 'epic:p/a': '2026-12-01T00:00:00.000Z' });
  });

  it('writes nothing at all when there is no record', async () => {
    await pruneStoredSkippedGames(Platforms.Epic, []);

    expect(await getStorageItem(SKIPPED_GAMES_KEY)).toBeNull();
  });
});

// The popup's toggle sends a key; anything a bug (or another page) fabricates
// must not reach storage.
describe('isSkipKey', () => {
  it('accepts what skipKey builds', () => {
    expect(isSkipKey('epic:p/some-game-0befd9')).toBe(true);
    expect(isSkipKey('steam:https://store.steampowered.com/app/1/')).toBe(true);
  });

  it('rejects an unknown platform, a missing game and a non-string', () => {
    expect(isSkipKey('epic:')).toBe(false);
    expect(isSkipKey(':p/a')).toBe(false);
    expect(isSkipKey('nintendo:p/a')).toBe(false);
    expect(isSkipKey('epicp/a')).toBe(false);
    expect(isSkipKey(42)).toBe(false);
    expect(isSkipKey(null)).toBe(false);
  });
});
