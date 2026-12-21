// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { epicExtraSources, EpicExtraSource, keptFromFailedSources, loadEpicExtraGames, storedGamesStillOn } from './epicExtras';
import { NetworkError, StoreChangedError } from './network';
import { Platforms } from '../enums/platforms';

const NOW = new Date('2026-11-30T12:15:00Z');
const game = (title: string) => ({ title, link: `https://store.epicgames.com/en-US/p/${title}`, img: '', platform: Platforms.Epic });
const source = (name: string, load: EpicExtraSource['load']): EpicExtraSource => ({ name, load, lists: () => true });
const okFetch = vi.fn(async () => new Response('{}'));

describe('epicExtraSources', () => {
  it('asks nothing while both are off', () => {
    expect(epicExtraSources({ searchSales: false, mobilePlatforms: [] }, NOW)).toEqual([]);
  });

  // One platform failing (iOS is the likelier) must not cost the other.
  it('asks the store search, then each mobile platform on its own', () => {
    const names = epicExtraSources({ searchSales: true, mobilePlatforms: ['android', 'ios'] }, NOW).map((s) => s.name);

    expect(names).toEqual(["Epic's store search", "Epic's Android store", "Epic's iOS store"]);
  });

  it('asks only what is switched on', () => {
    expect(epicExtraSources({ searchSales: false, mobilePlatforms: ['ios'] }, NOW).map((s) => s.name))
        .toEqual(["Epic's iOS store"]);
    expect(epicExtraSources({ searchSales: true, mobilePlatforms: [] }, NOW).map((s) => s.name))
        .toEqual(["Epic's store search"]);
  });
});

describe('loadEpicExtraGames', () => {
  it("returns every source's games, in order", async () => {
    const extras = await loadEpicExtraGames([
      source('a', async () => [game('a1'), game('a2')]),
      source('b', async () => [game('b1')]),
    ], okFetch);

    expect(extras.games.map((g) => g.title)).toEqual(['a1', 'a2', 'b1']);
    expect(extras.failures).toEqual([]);
  });

  it("still lists Android's giveaways when iOS fails, and names the source that failed", async () => {
    const refused = new StoreChangedError("Epic's iOS store answered 400");

    const extras = await loadEpicExtraGames([
      source("Epic's Android store", async () => [game('sticker-android')]),
      source("Epic's iOS store", async () => { throw refused; }),
    ], okFetch);

    expect(extras.games.map((g) => g.title)).toEqual(['sticker-android']);
    expect(extras.failures).toEqual([refused]);
    expect(extras.failedSources.map((s) => s.name)).toEqual(["Epic's iOS store"]);
  });

  // "Failed to fetch" alone wouldn't say which of Epic's requests it was.
  it('names the source of a failure to reach it, keeping it a network failure', async () => {
    const extras = await loadEpicExtraGames([
      source("Epic's store search", async () => { throw new TypeError('Failed to fetch'); }),
    ], okFetch);

    const [failure] = extras.failures;
    expect(failure).toBeInstanceOf(NetworkError);
    expect((failure as Error).message).toBe("Epic's store search: Failed to fetch");
  });

  it('passes each source a fetch that its own deadline can cancel', async () => {
    const seen: (AbortSignal | null | undefined)[] = [];
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(init?.signal);
      return new Response('{}');
    });

    await loadEpicExtraGames([
      source('a', async (f) => { await f('https://a/', { method: 'POST' }); return []; }),
      source('b', async (f) => { await f('https://b/'); return []; }),
    ], fetchImpl);

    expect(seen).toHaveLength(2);
    expect(seen.every((signal) => signal instanceof AbortSignal)).toBe(true);
    expect(seen[0]).not.toBe(seen[1]);
    expect(fetchImpl.mock.calls[0][1]?.method).toBe('POST');
  });

  // A request that never answers (or retries' waits) must not hold up
  // Epic's curated list: the source is given up at its deadline.
  it('gives up on a source that does not answer in time, and cancels its request', async () => {
    let signal: AbortSignal | undefined;
    const extras = await loadEpicExtraGames([
      source("Epic's store search", (f) => {
        void f('https://hangs/').catch(() => undefined);
        return new Promise(() => {});
      }),
      source('quick', async () => [game('quick')]),
    ], vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    }), 20);

    expect(extras.games.map((g) => g.title)).toEqual(['quick']);
    expect(extras.failures).toHaveLength(1);
    expect(extras.failures[0]).toBeInstanceOf(NetworkError);
    expect((extras.failures[0] as Error).message).toMatch(/^Epic's store search: .*0\.02 ?s/);
    expect(signal?.aborted).toBe(true);
  });
});

describe('the games each source lists', () => {
  const android = { ...game('sticker-android'), mobilePlatform: 'android' as const };
  const ios = { ...game('sticker-ios'), mobilePlatform: 'ios' as const };
  const sale = { ...game('pinlody'), epicSale: true };
  const curated = game('home');

  // Last week's curated game must not stay on show behind a failed search.
  it("the store search lists its own sales, each mobile store its own platform's games, none the curated ones", () => {
    const [search, androidStore, iosStore] = epicExtraSources({ searchSales: true, mobilePlatforms: ['android', 'ios'] }, NOW);

    expect([curated, sale, android, ios].filter(search.lists)).toEqual([sale]);
    expect([curated, sale, android, ios].filter(androidStore.lists)).toEqual([android]);
    expect([curated, sale, android, ios].filter(iosStore.lists)).toEqual([ios]);
  });

  it("keeps a failed source's games and only those", () => {
    const [search] = epicExtraSources({ searchSales: true, mobilePlatforms: ['android'] }, NOW);

    expect(keptFromFailedSources([sale, android], [search])).toEqual([sale]);
    expect(keptFromFailedSources([sale, android], [])).toEqual([]);
  });
});

describe('storedGamesStillOn', () => {
  const ending = (title: string, endDate?: string) => ({ ...game(title), ...(endDate ? { endDate } : {}) });

  it('keeps the games whose offer ends after now', () => {
    const on = ending('on', '2026-12-03T16:00:00.000Z');

    expect(storedGamesStillOn([on, ending('ended', '2026-11-30T12:00:00.000Z')], NOW)).toEqual([on]);
  });

  // Behind a source that keeps failing, an undated game would stay on show for good.
  it('drops a game without a readable end date', () => {
    expect(storedGamesStillOn([ending('undated'), ending('garbled', 'soon')], NOW)).toEqual([]);
  });

  it("drops an entry that isn't Epic's", () => {
    expect(storedGamesStillOn([{ ...ending('steam', '2026-12-03T16:00:00.000Z'), platform: Platforms.Steam }], NOW)).toEqual([]);
  });

  it('reads nothing from a stored value that is not a game list', () => {
    expect(storedGamesStillOn(null, NOW)).toEqual([]);
    expect(storedGamesStillOn({ title: 'x' }, NOW)).toEqual([]);
    expect(storedGamesStillOn([null, 'x', { title: 'no link', endDate: '2026-12-03T16:00:00.000Z' }], NOW)).toEqual([]);
  });
});
