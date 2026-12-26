// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  EPIC_GRAPHQL_URL,
  fetchEpicFreeSales,
  parseEpicFreeSales,
} from './epicStoreSearch';
import { NetworkError, StoreChangedError } from './network';
import { Platforms } from '../enums/platforms';

// Shaped like Epic's live answer for "Contractor: The Clean Up Part II", free in a
// publisher's -100% sale.
function saleElement(overrides: Record<string, unknown> = {}) {
  return {
    title: 'Contractor: The Clean Up Part II',
    description: 'Take control of a powerful loader and clear construction sites.',
    id: '37ef2b5aa9ae4649b007da96b6274035',
    namespace: 'acf09ea2832c435ebf9aba227e7056a1',
    offerType: 'BASE_GAME',
    productSlug: null,
    categories: [{ path: 'games/edition/base' }, { path: 'games/edition' }, { path: 'games' }],
    offerMappings: [{ pageSlug: 'contractor-the-clean-up-part-ii-1b1b57', pageType: 'productHome' }],
    catalogNs: { mappings: [{ pageSlug: 'contractor-the-clean-up-part-ii-1b1b57', pageType: 'productHome' }] },
    keyImages: [
      { type: 'OfferImageWide', url: 'https://cdn1.epicgames.com/spt-assets/contractor-wide.png' },
      { type: 'Thumbnail', url: 'https://cdn1.epicgames.com/spt-assets/contractor-tall.png' },
    ],
    price: {
      totalPrice: { discountPrice: 0, originalPrice: 399 },
      lineOffers: [{ appliedRules: [{ endDate: '2026-12-02T10:00:00.000Z' }] }],
    },
    promotions: {
      promotionalOffers: [{
        promotionalOffers: [{
          startDate: '2026-11-17T10:00:00.000Z',
          endDate: '2026-12-02T10:00:00.000Z',
          discountSetting: { discountPercentage: 0 },
        }],
      }],
    },
    ...overrides,
  };
}

function searchAnswer(elements: unknown[], total = elements.length) {
  return { data: { Catalog: { searchStore: { elements, paging: { count: 40, total } } } } };
}

describe('parseEpicFreeSales', () => {
  it('lists a full game a publisher has made free for a limited time', () => {
    const [game] = parseEpicFreeSales(searchAnswer([saleElement()]));

    expect(game).toEqual({
      title: 'Contractor: The Clean Up Part II',
      platform: Platforms.Epic,
      link: 'https://store.epicgames.com/en-US/p/contractor-the-clean-up-part-ii-1b1b57',
      img: 'https://cdn1.epicgames.com/spt-assets/contractor-wide.png',
      description: 'Take control of a powerful loader and clear construction sites.',
      startDate: '2026-11-17T10:00:00.000Z',
      endDate: '2026-12-02T10:00:00.000Z',
      future: false,
      epicSale: true,
    });
  });

  it('links a free bundle to its /bundle/ page', () => {
    const bundle = saleElement({
      offerType: 'BUNDLE',
      categories: [{ path: 'bundles' }, { path: 'bundles/games' }],
      offerMappings: [{ pageSlug: 'some-bundle', pageType: 'productHome' }],
      catalogNs: { mappings: [] },
    });

    expect(parseEpicFreeSales(searchAnswer([bundle])).map((game) => game.link))
        .toEqual(['https://store.epicgames.com/en-US/bundle/some-bundle']);
  });

  // The search returns every offer type at 0: add-ons, "digital extras" ...
  it('skips anything that is not a full game or bundle', () => {
    const addOn = saleElement({ title: 'Soundtrack', offerType: 'ADD_ON' });
    const extras = saleElement({ title: 'Artbook', offerType: 'OTHERS', categories: [{ path: 'digitalextras' }] });

    expect(parseEpicFreeSales(searchAnswer([addOn, extras]))).toEqual([]);
  });

  // Free-to-play games cost 0 all the time: no sale, nothing to claim in time.
  it('skips games that are always free', () => {
    const freeToPlay = saleElement({ price: { totalPrice: { discountPrice: 0, originalPrice: 0 } } });

    expect(parseEpicFreeSales(searchAnswer([freeToPlay]))).toEqual([]);
  });

  it('skips games that are on sale but not free', () => {
    const discounted = saleElement({ price: { totalPrice: { discountPrice: 199, originalPrice: 399 } } });

    expect(parseEpicFreeSales(searchAnswer([discounted]))).toEqual([]);
  });

  // A claim tab on the free-games hub (the curated list's last resort) would
  // find no "Get" button to click.
  it('skips a game without a product page', () => {
    const noSlug = saleElement({ offerMappings: [], catalogNs: { mappings: [] }, productSlug: null });

    expect(parseEpicFreeSales(searchAnswer([noSlug]))).toEqual([]);
  });

  // Otherwise a claim tab opens for an Android game while the Android switch is off.
  it('skips Android and iOS products: those come only through their own switches', () => {
    const android = saleElement({
      title: 'Hidden Around the World',
      catalogNs: { mappings: [{ pageSlug: 'hidden-around-the-world-android-11f5f3', pageType: 'productHome' }] },
      offerMappings: [],
    });
    const ios = saleElement({
      title: 'A Tiny Sticker Tale',
      catalogNs: { mappings: [] },
      offerMappings: [{ pageSlug: 'a-tiny-sticker-tale-ios-3aad92', pageType: 'productHome' }],
    });

    expect(parseEpicFreeSales(searchAnswer([android, ios, saleElement()])).map((game) => game.title))
        .toEqual(['Contractor: The Clean Up Part II']);
  });

  it('keeps a PC game whose name only mentions a phone platform', () => {
    const pcGame = saleElement({
      title: 'Android Hunter A',
      catalogNs: { mappings: [{ pageSlug: 'android-hunter-a-5c1e2f', pageType: 'productHome' }] },
      offerMappings: [],
    });

    expect(parseEpicFreeSales(searchAnswer([pcGame])).map((game) => game.title)).toEqual(['Android Hunter A']);
  });

  it("takes the sale's end from the price rule when the promotion gives none", () => {
    const noPromotion = saleElement({ promotions: { promotionalOffers: [] } });

    expect(parseEpicFreeSales(searchAnswer([noPromotion]))[0].endDate).toBe('2026-12-02T10:00:00.000Z');
  });

  it('answers an empty list when nothing is free', () => {
    expect(parseEpicFreeSales(searchAnswer([]))).toEqual([]);
  });

  it('reports a store change when the answer has no game list', () => {
    expect(() => parseEpicFreeSales({ data: { Catalog: null } })).toThrow(StoreChangedError);
    expect(() => parseEpicFreeSales(null)).toThrow(StoreChangedError);
  });

  // A query Epic's schema no longer accepts comes back as errors, no data.
  it("names Epic's own error when the query is rejected", () => {
    const rejected = { errors: [{ message: 'Cannot query field "offerType" on type "CatalogOffer".' }] };

    expect(() => parseEpicFreeSales(rejected)).toThrow(/Cannot query field "offerType"/);
  });

  // Epic's own catalog service failing for a moment (seen right after a browser start, the
  // search working before and after).
  it("reports Epic's catalog service failing as unreachable, not as a store change", () => {
    const failed = { errors: [{ message: 'CatalogQuery/searchStore: Request failed with status code 401' }], data: { Catalog: { searchStore: null } } };

    expect(() => parseEpicFreeSales(failed)).toThrow(NetworkError);
    expect(() => parseEpicFreeSales(failed)).toThrow(/status code 401/);
  });

  // #352: answered 403 an hour after it worked, as Epic's other services refuse a browser for a while.
  it("reports the catalog service refusing the request for now as unreachable", () => {
    const refused = { errors: [{ message: 'CatalogQuery/searchStore: Request failed with status code 403' }], data: { Catalog: { searchStore: null } } };

    expect(() => parseEpicFreeSales(refused)).toThrow(NetworkError);
  });

  it('still reports a store change when the catalog service rejects the request itself', () => {
    const rejected = { errors: [{ message: 'CatalogQuery/searchStore: Request failed with status code 400' }], data: { Catalog: { searchStore: null } } };

    expect(() => parseEpicFreeSales(rejected)).toThrow(StoreChangedError);
  });
});

describe('fetchEpicFreeSales', () => {
  const okFetch = () => vi.fn(async () => new Response(JSON.stringify(searchAnswer([saleElement()])), { status: 200 }));

  it("posts the free-sales search to the store's GraphQL endpoint", async () => {
    const fetchImpl = okFetch();

    await fetchEpicFreeSales(fetchImpl);

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(EPIC_GRAPHQL_URL);
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json');
    const body = JSON.parse(String(init.body));
    expect(body.query).toContain('searchStore(onSale: true, priceRange: "[0, 0]"');
    expect(body.query).toContain('paging { count total }');
    expect(body.variables).toEqual({ count: 40, country: 'US', start: 0 });
  });

  it('returns the free games it found', async () => {
    const games = await fetchEpicFreeSales(okFetch());

    expect(games.map((game) => game.title)).toEqual(['Contractor: The Clean Up Part II']);
  });

  // Publishers block some sales by country (Pinlody Midnight Gold: BR, DE, RU, AU, KR, Dec 13 2026),
  // and Epic's region gate then stops the claim tab.
  it('asks for the countries each offer is blocked in', async () => {
    const fetchImpl = okFetch();

    await fetchEpicFreeSales(fetchImpl);

    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).query).toContain('countriesBlacklist');
  });

  it("marks a sale blocked in the visitor's country as not available", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(searchAnswer([
      saleElement({ countriesBlacklist: ['BR', 'DE', 'RU'] }),
      saleElement({ title: 'Open everywhere', catalogNs: { mappings: [{ pageSlug: 'open-everywhere' }] }, offerMappings: [], countriesBlacklist: ['KR'] }),
    ])), { status: 200 }));

    const games = await fetchEpicFreeSales(fetchImpl, Promise.resolve('BR'));

    expect(games.map((game) => [game.title, game.unavailable])).toEqual([
      ['Contractor: The Clean Up Part II', true],
      ['Open everywhere', undefined],
    ]);
  });

  it('marks nothing while the country is not known', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(searchAnswer([
      saleElement({ countriesBlacklist: ['BR'] }),
    ])), { status: 200 }));

    const games = await fetchEpicFreeSales(fetchImpl, Promise.resolve(null));

    expect(games[0].unavailable).toBeUndefined();
  });

  // Epic answers at most 40 a page, even when asked for 100.
  function pagedFetch(total: number) {
    return vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const { start } = JSON.parse(String(init?.body)).variables;
      const size = Math.max(0, Math.min(40, total - start));
      const elements = Array.from({ length: size }, (_, i) =>
          saleElement({ title: `Game ${start + i}`, catalogNs: { mappings: [{ pageSlug: `game-${start + i}` }] }, offerMappings: [] }));
      return new Response(JSON.stringify(searchAnswer(elements, total)), { status: 200 });
    });
  }
  const starts = (fetchImpl: ReturnType<typeof pagedFetch>) =>
      fetchImpl.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).variables.start);

  it('reads every page Epic says there is', async () => {
    const fetchImpl = pagedFetch(45);

    const games = await fetchEpicFreeSales(fetchImpl);

    expect(starts(fetchImpl)).toEqual([0, 40]);
    expect(games).toHaveLength(45);
    expect(games.at(-1)?.title).toBe('Game 44');
  });

  it('asks for one page when everything fits on it', async () => {
    const fetchImpl = pagedFetch(2);

    await fetchEpicFreeSales(fetchImpl);

    expect(starts(fetchImpl)).toEqual([0]);
  });

  // Never seen: a few free sales at a time is the norm. A cap keeps a
  // broken total from paging forever, and says what it left out.
  it('stops after a few pages, and says so', async () => {
    const fetchImpl = pagedFetch(1000);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const games = await fetchEpicFreeSales(fetchImpl);

    expect(starts(fetchImpl)).toEqual([0, 40, 80, 120, 160]);
    expect(games).toHaveLength(200);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('1000'));
    warn.mockRestore();
  });

  it('stops at an empty page, whatever the total says', async () => {
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const { start } = JSON.parse(String(init?.body)).variables;
      return new Response(JSON.stringify(searchAnswer(start === 0 ? [saleElement()] : [], 50)), { status: 200 });
    });

    const games = await fetchEpicFreeSales(fetchImpl);

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(games).toHaveLength(1);
  });

  // The GraphQL endpoint answers a rejected query with 400.
  it('reports a store change when the search is refused', async () => {
    const fetchImpl = vi.fn(async () => new Response('{"errors":[]}', { status: 400 }));

    await expect(fetchEpicFreeSales(fetchImpl)).rejects.toBeInstanceOf(StoreChangedError);
  });

  it('reports an overloaded store as unreachable', async () => {
    const fetchImpl = vi.fn(async () => new Response('', { status: 503 }));

    await expect(fetchEpicFreeSales(fetchImpl)).rejects.toBeInstanceOf(NetworkError);
  });
});
