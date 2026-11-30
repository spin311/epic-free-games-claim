// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { epicExtraSources, EpicExtraSource, loadEpicExtraGames } from './epicExtras';
import { NetworkError, StoreChangedError } from './network';
import { Platforms } from '../enums/platforms';

const NOW = new Date('2026-11-30T12:15:00Z');
const game = (title: string) => ({ title, link: `https://store.epicgames.com/en-US/p/${title}`, img: '', platform: Platforms.Epic });
const source = (name: string, load: EpicExtraSource['load']): EpicExtraSource => ({ name, load });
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

  it("still lists Android's giveaways when iOS fails", async () => {
    const refused = new StoreChangedError("Epic's iOS store answered 400");

    const extras = await loadEpicExtraGames([
      source("Epic's Android store", async () => [game('sticker-android')]),
      source("Epic's iOS store", async () => { throw refused; }),
    ], okFetch);

    expect(extras.games.map((g) => g.title)).toEqual(['sticker-android']);
    expect(extras.failures).toEqual([refused]);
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
