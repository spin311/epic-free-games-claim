// @vitest-environment node
import { createContext, runInContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Platforms } from '@/entrypoints/enums/platforms.ts';
import { epicStore, EPIC_GAME } from '@/release/offline/epicStore.ts';
import { gogStore, GOG_GAME } from '@/release/offline/gogStore.ts';
import { indieGalaStore, INDIEGALA_GAME } from '@/release/offline/indieGalaStore.ts';
import { steamStore, STEAM_GAME } from '@/release/offline/steamStore.ts';
import type { FakeStore, StoreReply } from '@/release/offline/storeServer.ts';
import { listingScript } from './buildAssets.mjs';
import { check, type CheckInput, type CheckOutput, type ListedGame, toListedGame, uniqueById } from './listing.ts';

type Request = { url: string; method?: string; body?: string | null };
type Answer = (request: Request) => StoreReply | null;

function answerFrom(stores: readonly FakeStore[]): Answer {
  return ({ url, method = 'GET', body }) => {
    const { hostname, pathname, searchParams } = new URL(url);
    const store = stores.find(({ hosts }) => hosts.includes(hostname));
    return store?.answer({ method, host: hostname, path: pathname, query: searchParams, headers: {}, body: body ?? '' }) ?? null;
  };
}

const allStores = () => answerFrom([epicStore('free'), steamStore('free'), gogStore('free'), indieGalaStore('free')]);

const without = (host: string, answer: Answer): Answer => (request) => {
  if (new URL(request.url).hostname === host) throw new TypeError('no connection');
  return answer(request);
};

const input = (change: Partial<CheckInput> = {}): CheckInput => ({
  stores: [Platforms.Epic, Platforms.Steam, Platforms.GOG, Platforms.IndieGala],
  extras: { sales: false, android: false, ios: false },
  lists: {},
  notified: null,
  claimed: [],
  ...change,
});

const titles = (output: CheckOutput) => Object.values(output.lists).flat().map(({ title }) => title);
const allTitles = [EPIC_GAME.title, STEAM_GAME.title, GOG_GAME.title, INDIEGALA_GAME.title];

function serve(answer: Answer) {
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const { status = 200, headers, body = '' } = answer({ url: String(url), method: init?.method, body: init?.body as string }) ?? { status: 404 };
    return new Response(body, { status, headers });
  });
}

describe('check', () => {
  beforeEach(() => {
    // The retries' pauses and the time limits, all a hundred times shorter.
    const realSetTimeout = setTimeout;
    vi.stubGlobal('setTimeout', (callback: () => void, ms = 0) => realSetTimeout(callback, ms / 100));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists every store that is on, and no other', async () => {
    serve(allStores());
    expect(titles(await check(input())).sort()).toEqual([...allTitles].sort());
    expect(titles(await check(input({ stores: [Platforms.GOG] })))).toEqual([GOG_GAME.title]);
  });

  it('keeps the last list of a store that does not answer, and names the problem', async () => {
    serve(allStores());
    const { lists } = await check(input());
    serve(without('store.steampowered.com', allStores()));
    const second = await check(input({ lists }));
    expect(titles(second).sort()).toEqual([...allTitles].sort());
    expect(second.problems).toEqual({ [Platforms.Steam]: { problem: 'network', detail: 'no connection' } });
  });

  it('asks Steam nothing for 23 hours after it refused', async () => {
    const now = new Date('2026-12-30T12:00:00Z');
    let asked = 0;
    const others = allStores();
    serve((request) => {
      if (new URL(request.url).hostname !== 'store.steampowered.com') return others(request);
      asked++;
      return { status: 403, body: '' };
    });
    const { steamRefusedAt, problems } = await check(input(), now);
    expect([steamRefusedAt, problems[Platforms.Steam]?.problem, asked]).toEqual([now.getTime(), 'network', 1]);

    const later = new Date(now.getTime() + 22 * 60 * 60_000);
    expect((await check(input({ steamRefusedAt }), later)).steamRefusedAt).toBe(now.getTime());
    expect(asked).toBe(1);

    serve(others);
    const next = await check(input({ steamRefusedAt }), new Date(now.getTime() + 24 * 60 * 60_000));
    expect([next.steamRefusedAt, next.lists[Platforms.Steam]?.length]).toEqual([null, 1]);
  });

  it('says which kind each game is, so the user can leave a kind out', async () => {
    serve(allStores());
    const { lists } = await check(input());
    expect(lists[Platforms.Epic]?.map(({ type }) => type)).toEqual(['weekly']);
    expect(lists[Platforms.Steam]?.[0].type).toBeUndefined();
    expect(toListedGame({ title: 'A', platform: Platforms.PrimeGaming, link: 'https://luna.amazon.com/claims/a-gog/dp/1', img: '', store: 'GOG' }).type).toBe('GOG');
  });

  it("keeps Epic's sales when only the store search fails, and drops one that ended", async () => {
    const sale = (id: string, endDate: string, source?: string): ListedGame => ({ ...toListedGame({
      title: id, platform: Platforms.Epic, link: `https://store.epicgames.com/en-US/p/${id}`, img: '', endDate,
    }), source });
    const search = "Epic's store search";
    const lists = { [Platforms.Epic]: [
      sale('running', '2999-01-01T00:00:00Z', search), sale('over', '2020-01-01T00:00:00Z', search),
      sale('pulled-giveaway', '2999-01-01T00:00:00Z'), sale('mobile-switched-off', '2999-01-01T00:00:00Z', "Epic's Android store"),
    ] };
    serve(without('store.epicgames.com', allStores()));
    const output = await check(input({ stores: [Platforms.Epic], extras: { sales: true, android: false, ios: false }, lists }));
    expect(titles(output)).toEqual([EPIC_GAME.title, 'running']);
    expect(output.problems[Platforms.Epic]?.problem).toBe('network');
  });

  it('keeps a sale free when its source fails and the other source has it as upcoming', async () => {
    const sale: ListedGame = { ...toListedGame({
      title: 'Later', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/later-game', img: '', endDate: '2999-01-01T00:00:00Z',
    }), source: "Epic's store search" };
    const normal = without('store.epicgames.com', allStores());
    serve((request) => {
      const reply = normal(request);
      if (!request.url.includes('freeGamesPromotions') || !reply?.body) return reply;
      const feed = JSON.parse(String(reply.body));
      const elements = feed.data.Catalog.searchStore.elements;
      const [current] = elements;
      const offers = current.promotions.promotionalOffers;
      const upcoming = structuredClone(offers);
      upcoming[0].promotionalOffers[0].startDate = '2998-01-01T00:00:00Z';
      upcoming[0].promotionalOffers[0].endDate = '2999-01-01T00:00:00Z';
      const slug = 'later-game';
      elements.push({ ...current, title: 'Later', id: 'later', productSlug: slug, urlSlug: slug,
        catalogNs: { mappings: [{ pageSlug: slug, pageType: 'productHome' }] }, offerMappings: [{ pageSlug: slug, pageType: 'productHome' }],
        promotions: { promotionalOffers: [], upcomingPromotionalOffers: upcoming } });
      return { ...reply, body: JSON.stringify(feed) };
    });
    const read = async (lists: CheckInput['lists']) => (await check(input({ stores: [Platforms.Epic], extras: { sales: true, android: false, ios: false }, lists })))
      .lists[Platforms.Epic]!.filter(({ id }) => id === sale.id).map(({ future }) => future);
    expect(await read({})).toEqual([true]);
    expect(await read({ [Platforms.Epic]: [sale] })).toEqual([false]);
  });

  describe("with Epic's weekly game not sold in Germany", () => {
    const blocked = (request: Request): StoreReply | null => {
      const { hostname, pathname } = new URL(request.url);
      if (hostname !== 'store.epicgames.com') return allStores()(request);
      if (request.method === 'HEAD') return { headers: { 'x-egs-edge-ip-country': 'DE' }, body: '' };
      if (pathname !== '/graphql') return { status: 404 };
      const element = (title: string, slug: string, countriesBlacklist: string[]) => ({
        title, offerType: 'BASE_GAME', productSlug: slug, countriesBlacklist, catalogNs: { mappings: [{ pageSlug: slug }] }, keyImages: [],
        price: { totalPrice: { discountPrice: 0, originalPrice: 1999 } },
      });
      const elements = [element(EPIC_GAME.title, EPIC_GAME.slug, ['DE']), element('Sale', 'some-sale', [])];
      return { body: JSON.stringify({ data: { Catalog: { searchStore: { elements, paging: { total: 2 } } } } }) };
    };
    const epicOnly = (sales: boolean) => input({ stores: [Platforms.Epic], extras: { sales, android: false, ios: false }, notified: [] });

    it.each([true, false])('marks it unavailable and does not announce it, with sales on: %s', async (sales) => {
      serve(blocked);
      const output = await check(epicOnly(sales));
      const games = output.lists[Platforms.Epic]!.map(({ title, unavailable, type }) => [title, unavailable, type]);
      expect(games).toEqual([[EPIC_GAME.title, true, 'weekly'], ...(sales ? [['Sale', false, 'sales']] : [])]);
      expect(output.newGames.map(({ title }) => title)).toEqual(sales ? ['Sale'] : []);
      expect(output.country).toBe('DE');
    });

    it.each([
      ['{"country":"DE","city":"Berlin"}', 'DE', true],
      ['{"country":"Germany"}', null, false],
      ['<html>', null, false],
    ])('asks another page of Epic for the country when the store refuses: %s', async (body, country, unavailable) => {
      serve((request) => {
        if (request.method === 'HEAD') return { status: 403, body: '' };
        return request.url === 'https://www.epicgames.com/id/api/location' ? { body } : blocked(request);
      });
      const output = await check(epicOnly(false));
      expect([output.country, output.lists[Platforms.Epic]![0].unavailable]).toEqual([country, unavailable]);
      expect(output.problems).toEqual({});
    });

    it('lists it as free, without a warning about sales the user left out, when the search fails', async () => {
      serve((request) => request.url.endsWith('/graphql') ? { status: 400 } : blocked(request));
      const output = await check(epicOnly(false));
      expect(output.lists[Platforms.Epic]!.map(({ unavailable }) => unavailable)).toEqual([false]);
      expect(output.problems).toEqual({});
    });
  });

  it('announces nothing on the first check, then only games not named before', async () => {
    serve(allStores());
    const first = await check(input({ stores: [Platforms.Steam] }));
    expect(first.newGames).toEqual([]);
    const second = await check(input({ stores: [Platforms.Steam, Platforms.GOG], notified: first.notified }));
    expect(second.newGames.map(({ title }) => title)).toEqual([GOG_GAME.title]);
    expect((await check(input({ notified: second.notified }))).newGames).toHaveLength(2);
  });

  it('does not announce a game already claimed', async () => {
    serve(allStores());
    const { lists } = await check(input({ stores: [Platforms.GOG] }));
    const claimed = lists[Platforms.GOG]!.map(({ id }) => id);
    expect((await check(input({ stores: [Platforms.GOG], notified: [], claimed }))).newGames).toEqual([]);
  });
});

describe('uniqueById', () => {
  it('keeps the game that is free now over its upcoming copy, in the same order', () => {
    const game = (id: string, future = false) => ({
      ...toListedGame({ title: id, platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/x', img: '', future }), id,
    });
    expect(uniqueById([game('a'), game('b'), game('c', true), game('a', true)]).map(({ id, future }) => [id, future]))
      .toEqual([['a', false], ['b', false], ['c', true]]);
  });
});

describe('toListedGame', () => {
  it('tells unrevealed Epic games apart, which share an address and a title', () => {
    const mystery = { title: 'Mystery Game', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/free-games/', img: '', future: true };
    const ids = ['2026-12-31T16:00:00.000Z', '2027-01-01T16:00:00.000Z'].map((startDate) => toListedGame({ ...mystery, startDate }).id);
    expect(new Set(ids).size).toBe(2);
  });

  const game = { title: 'Game', platform: Platforms.Epic, link: 'https://www.epicgames.com/store/en-US/p/game-1', img: '/icon/128.png' };

  it("gives an Epic game one id under both of the store's addresses", () => {
    expect(toListedGame({ ...game, link: 'https://store.epicgames.com/en-US/p/game-1' }).id).toBe(toListedGame(game).id);
  });

  it("claims Epic's page in English and shows no image for the extension's own icon", () => {
    expect(toListedGame(game)).toMatchObject({ claimLink: 'https://www.epicgames.com/store/en-US/p/game-1?lang=en-US', image: '' });
  });

  it('offers no claim for a Prime Gaming offer whose store is unknown', () => {
    const offer = (slug: string) => toListedGame({ ...game, platform: Platforms.PrimeGaming, link: `https://luna.amazon.com/claims/${slug}/dp/x` });
    expect(offer('game-gog').canClaim).toBe(true);
    expect(offer('game-somewhere').canClaim).toBe(false);
  });
});

// The bundle as the app runs it: a bare engine with nothing but prelude.js and the app's two host functions.
describe('the listing bundle', () => {
  async function runBundle(answer: Answer, given: CheckInput): Promise<CheckOutput> {
    const sleeping = new Map<number, () => void>();
    const context = createContext({
      __log: () => undefined,
      __host: async (kind: string, payload: string) => {
        const request = JSON.parse(payload);
        if (kind === 'http') {
          try {
            const { status = 200, headers = {}, body = '' } = answer(request) ?? { status: 404 };
            return JSON.stringify({ status, headers, body, url: request.url });
          } catch (error) {
            return JSON.stringify({ error: (error as Error).message });
          }
        }
        if (kind === 'wake') sleeping.get(request.id)?.();
        else await new Promise<void>((done) => { sleeping.set(request.id, done); setTimeout(done, Math.min(request.ms, 20)); });
        return '';
      },
    });
    runInContext(await listingScript(), context);
    return JSON.parse(await runInContext(`Listing.runCheck(${JSON.stringify(JSON.stringify(given))})`, context));
  }

  it('lists the same games', async () => {
    const output = await runBundle(allStores(), input());
    expect(titles(output).sort()).toEqual([...allTitles].sort());
    expect(output.problems).toEqual({});
  });

  it('survives a store whose page changed', async () => {
    const answer: Answer = (request) => new URL(request.url).hostname === 'store.steampowered.com' ? { body: '<html></html>' } : allStores()(request);
    const output = await runBundle(answer, input());
    expect(output.problems).toEqual({ [Platforms.Steam]: { problem: 'changed', detail: "Steam's search page has no result list" } });
    expect(titles(output)).toHaveLength(3);
  });

  it('spreads one time limit over a request and its retries', async () => {
    const context = createContext({ __log: () => undefined, __host: async (_kind: string, payload: string) => {
      const { timeoutMs } = JSON.parse(payload);
      await new Promise((done) => { setTimeout(done, 200); });
      return JSON.stringify({ status: 200, headers: {}, body: String(timeoutMs), url: 'https://a.example/' });
    } });
    runInContext(await listingScript(), context);
    const [first, second, late] = await runInContext(`(async () => {
      const signal = AbortSignal.timeout(300);
      const ask = () => fetch('https://a.example/', { signal }).then((answer) => answer.text());
      return [await ask(), await ask(), await ask().catch((error) => error instanceof DOMException && error.name)];
    })()`, context) as string[];
    expect(Number(first)).toBeGreaterThan(Number(second));
    expect(late).toBe('TimeoutError');
  });

  it('survives a store without a connection', async () => {
    const output = await runBundle(without('www.gog.com', allStores()), input());
    expect(output.problems[Platforms.GOG]?.problem).toBe('network');
    expect(titles(output)).toHaveLength(3);
  });
});
