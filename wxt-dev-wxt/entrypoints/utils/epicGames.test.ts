// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  EPIC_FREE_GAMES_URL,
  EPIC_SOON_RETRY_MS,
  epicRetryIntervalMs,
  shouldRecheckEpicClaims,
  shouldResetEpicUnavailable,
  epicProductKey,
  forgetEpicClaimAttempt,
  withEpicClaimStatus,
  withoutRegionBlocked,
  formatEpicFreeGame,
  isEpicIosGiveaway,
  mergeEpicGames,
  partitionEpicPromotions,
  resolveEpicSlug,
  withEpicEnglishLocale,
} from './epicGames';
import { Platforms } from '../enums/platforms';

describe('formatEpicFreeGame', () => {
  it('maps an Epic API element to a FreeGame', () => {
    const el = {
      title: 'Test Game',
      productSlug: 'test-game',
      description: 'desc',
      keyImages: [{ type: 'Thumbnail', url: 'https://img/thumb.jpg' }],
      promotions: {
        promotionalOffers: [
          { promotionalOffers: [{ startDate: '2026-01-01T00:00:00Z', endDate: '2026-01-08T00:00:00Z' }] },
        ],
      },
    } as any;

    const game = formatEpicFreeGame(el, false);
    expect(game.title).toBe('Test Game');
    expect(game.platform).toBe(Platforms.Epic);
    expect(game.link).toBe('https://store.epicgames.com/en-US/p/test-game');
    expect(game.img).toBe('https://img/thumb.jpg');
    expect(game.future).toBe(false);
    expect(game.endDate).toBe('2026-01-08T00:00:00.000Z');
  });

  it('uses the /bundle/ path for bundle products', () => {
    const el = { title: 'B', productSlug: 'b', categories: [{ path: 'bundles' }] } as any;
    expect(formatEpicFreeGame(el, false).link).toContain('/bundle/');
  });

  // The popup's game cards are landscape; Epic's Thumbnail is portrait key art.
  it('prefers the wide offer image over the portrait thumbnail', () => {
    const el = {
      title: 'W',
      productSlug: 'w',
      keyImages: [
        { type: 'Thumbnail', url: 'https://img/thumb.jpg' },
        { type: 'OfferImageWide', url: 'https://img/wide.jpg' },
      ],
    } as any;
    expect(formatEpicFreeGame(el, false).img).toBe('https://img/wide.jpg');
  });

  it('falls back to the default icon when no image is present', () => {
    const el = { title: 'X', productSlug: 'x' } as any;
    expect(formatEpicFreeGame(el, false).img).toBe('/icon/128.png');
  });
});

describe('withEpicEnglishLocale', () => {
  it('forces lang=en-US on an epicgames.com URL with no lang', () => {
    expect(withEpicEnglishLocale('https://www.epicgames.com/store/de/p/x'))
      .toBe('https://www.epicgames.com/store/de/p/x?lang=en-US');
  });

  it('overrides a non-English lang param', () => {
    expect(withEpicEnglishLocale('https://store.epicgames.com/p/x?lang=de'))
      .toBe('https://store.epicgames.com/p/x?lang=en-US');
  });

  it('leaves non-Epic URLs unchanged', () => {
    const steam = 'https://store.steampowered.com/app/1/';
    expect(withEpicEnglishLocale(steam)).toBe(steam);
  });

  it("leaves another site alone when its name only ends like Epic's", () => {
    const lookalike = 'https://notepicgames.com/p/x';
    expect(withEpicEnglishLocale(lookalike)).toBe(lookalike);
  });
});

describe('resolveEpicSlug', () => {
  it('prefers the catalogNs pageSlug over a productSlug carrying a /home suffix', () => {
    const el = {
      productSlug: 'cardpocalypse/home',
      catalogNs: { mappings: [{ pageSlug: 'cardpocalypse' }] },
    } as any;
    expect(resolveEpicSlug(el)).toBe('cardpocalypse');
  });

  it('strips a trailing /home segment when only productSlug is present', () => {
    expect(resolveEpicSlug({ productSlug: 'cardpocalypse/home' } as any)).toBe('cardpocalypse');
  });

  it('strips surrounding slashes', () => {
    expect(resolveEpicSlug({ productSlug: '/some-game/' } as any)).toBe('some-game');
  });

  it('falls back to offerMappings when catalogNs has no usable slug', () => {
    const el = {
      catalogNs: { mappings: [{}] },
      offerMappings: [{ pageSlug: 'from-offer' }],
    } as any;
    expect(resolveEpicSlug(el)).toBe('from-offer');
  });

  it('returns an empty string when no slug is available', () => {
    expect(resolveEpicSlug({ title: 'X' } as any)).toBe('');
  });

  it('reads the "[]" Epic sends for an unrevealed mystery game as no slug', () => {
    expect(resolveEpicSlug({ productSlug: '[]', catalogNs: { mappings: [] }, offerMappings: [] } as any)).toBe('');
  });

  it('takes the next slug when an earlier one is "[]"', () => {
    const el = { productSlug: 'deathloop', offerMappings: [{ pageSlug: '[]' }] } as any;
    expect(resolveEpicSlug(el)).toBe('deathloop');
  });
});

describe('formatEpicFreeGame link building', () => {
  it('builds a store.epicgames.com product URL for the real Cardpocalypse payload', () => {
    const el = {
      title: 'Cardpocalypse Standard Edition',
      productSlug: 'cardpocalypse/home',
      urlSlug: 'cardpocalypsegeneralaudience',
      catalogNs: { mappings: [{ pageSlug: 'cardpocalypse' }] },
      offerMappings: [{ pageSlug: 'cardpocalypse' }],
      categories: [{ path: 'freegames' }, { path: 'games' }],
    } as any;
    expect(formatEpicFreeGame(el, false).link).toBe('https://store.epicgames.com/en-US/p/cardpocalypse');
  });

  it('never emits a link with an empty slug', () => {
    const link = formatEpicFreeGame({ title: 'X' } as any, false).link;
    expect(link).not.toMatch(/\/p\/?$/);
    expect(link).toBe(EPIC_FREE_GAMES_URL);
  });

  it('links an unrevealed mystery game to the free games page', () => {
    const el = { title: 'Mystery Game 11', productSlug: '[]', urlSlug: 'holidaysale-mysterygame11-2026' } as any;
    expect(formatEpicFreeGame(el, true).link).toBe(EPIC_FREE_GAMES_URL);
  });
});

describe('partitionEpicPromotions', () => {
  const currentlyFree = {
    title: 'Cardpocalypse Standard Edition',
    price: { totalPrice: { discountPrice: 0 } },
    promotions: {
      promotionalOffers: [{ promotionalOffers: [{ discountSetting: { discountPercentage: 0 } }] }],
    },
  } as any;

  const upcomingFree = {
    title: 'Breathedge',
    price: { totalPrice: { discountPrice: 2499 } },
    promotions: {
      upcomingPromotionalOffers: [{ promotionalOffers: [{ discountSetting: { discountPercentage: 0 } }] }],
    },
  } as any;

  const upcomingDiscount = {
    title: 'Ghostrunner 2',
    price: { totalPrice: { discountPrice: 3999 } },
    promotions: {
      upcomingPromotionalOffers: [{ promotionalOffers: [{ discountSetting: { discountPercentage: 20 } }] }],
    },
  } as any;

  it('splits current and upcoming free games', () => {
    const { current, future } = partitionEpicPromotions([currentlyFree, upcomingFree, upcomingDiscount]);
    expect(current.map((g) => g.title)).toEqual(['Cardpocalypse Standard Edition']);
    expect(future.map((g) => g.title)).toEqual(['Breathedge']);
  });

  it('never lists a currently free game as upcoming', () => {
    const alsoUpcoming = {
      ...currentlyFree,
      promotions: {
        ...currentlyFree.promotions,
        upcomingPromotionalOffers: [{ promotionalOffers: [{ discountSetting: { discountPercentage: 0 } }] }],
      },
    } as any;
    const { current, future } = partitionEpicPromotions([alsoUpcoming]);
    expect(current).toHaveLength(1);
    expect(future).toEqual([]);
  });
});

describe('epicProductKey', () => {
  // The claim tab only knows where it landed, the background only the link
  // it opened; both must reduce to the same key.
  it('is the same for the link the background builds and the page the tab lands on', () => {
    expect(epicProductKey('https://store.epicgames.com/en-US/p/home-19212a')).toBe('p/home-19212a');
    expect(epicProductKey('https://store.epicgames.com/p/home-19212a?lang=en-US')).toBe('p/home-19212a');
  });

  it('keeps bundles apart from products', () => {
    expect(epicProductKey('https://store.epicgames.com/en-US/bundle/some-bundle')).toBe('bundle/some-bundle');
  });

  it('is null for a page that is not one product, e.g. the free-games hub fallback', () => {
    expect(epicProductKey(EPIC_FREE_GAMES_URL)).toBeNull();
    expect(epicProductKey('not a url')).toBeNull();
  });
});

describe('forgetEpicClaimAttempt', () => {
  const attempts = {
    'https://store.epicgames.com/en-US/p/mafia-hotel-eaea4c': '2026-12-04T15:00:57.747Z',
    'https://store.epicgames.com/en-US/p/strange-antiquities-e37660': '2026-12-04T15:00:57.747Z',
  };

  // The tab knows where it landed (locale dropped, ?lang added), the record
  // the link the background opened.
  it("drops the game of the claim tab's page, and only that one", () => {
    expect(forgetEpicClaimAttempt(attempts, 'https://store.epicgames.com/p/mafia-hotel-eaea4c?lang=en-US')).toEqual({
      'https://store.epicgames.com/en-US/p/strange-antiquities-e37660': '2026-12-04T15:00:57.747Z',
    });
    expect(Object.keys(attempts)).toHaveLength(2);
  });

  it('keeps every record for a page that is no product, or no address', () => {
    expect(forgetEpicClaimAttempt(attempts, EPIC_FREE_GAMES_URL)).toEqual(attempts);
    expect(forgetEpicClaimAttempt(attempts, undefined)).toEqual(attempts);
  });
});

describe('withEpicClaimStatus', () => {
  const game = (link: string) => ({ title: link, link, img: '', platform: Platforms.Epic });

  // A claim tab records a game as soon as it sees it claimed or "In Library",
  // so this is what the account owns among the current free games.
  it('marks the games a claim tab confirmed, whatever locale the link has', () => {
    const games = [game('https://store.epicgames.com/en-US/p/flotsam-266287'), game('https://store.epicgames.com/en-US/p/other-game')];

    const marked = withEpicClaimStatus(games, ['p/flotsam-266287']);

    expect(marked.map((g) => g.claimed)).toEqual([true, undefined]);
    expect(games[0]).not.toHaveProperty('claimed');
  });

  it('marks the games a claim tab found unavailable in the region, unless confirmed claimed', () => {
    const games = [
      game('https://store.epicgames.com/en-US/p/pinlody-midnight-gold-0befd9'),
      game('https://store.epicgames.com/en-US/p/flotsam-266287'),
      game('https://store.epicgames.com/en-US/p/other-game'),
    ];

    const marked = withEpicClaimStatus(games, ['p/flotsam-266287'], ['p/pinlody-midnight-gold-0befd9', 'p/flotsam-266287']);

    expect(marked.map((g) => [g.claimed, g.unavailable])).toEqual([[undefined, true], [true, undefined], [undefined, undefined]]);
  });

  it('leaves the list alone when nothing was confirmed', () => {
    const games = [game('https://store.epicgames.com/en-US/p/flotsam-266287')];
    expect(withEpicClaimStatus(games, [])).toEqual(games);
  });
});

describe('withoutRegionBlocked', () => {
  const game = (title: string, extra: object = {}, platform = Platforms.Epic) => ({ title, link: title, img: '', platform, ...extra });

  it('drops an Epic game marked unavailable that is not claimed', () => {
    expect(withoutRegionBlocked([game('blocked', { unavailable: true })])).toEqual([]);
  });

  it('keeps a marked game that is claimed', () => {
    const claimed = game('owned', { unavailable: true, claimed: true });
    expect(withoutRegionBlocked([claimed])).toEqual([claimed]);
  });

  it('keeps unmarked games', () => {
    const open = game('open');
    expect(withoutRegionBlocked([open])).toEqual([open]);
  });

  it('keeps another store\'s game even when marked', () => {
    const steam = game('steam', { unavailable: true }, Platforms.Steam);
    expect(withoutRegionBlocked([steam])).toEqual([steam]);
  });
});

describe('mergeEpicGames', () => {
  const game = (title: string, link: string) => ({ title, link, img: '', platform: Platforms.Epic });
  const curated = [game('Bread and Fred', 'https://store.epicgames.com/en-US/p/bread-and-fred-1db362')];

  it('adds the games the curated list lacks after it', () => {
    const contractor = game('Contractor', 'https://store.epicgames.com/en-US/p/contractor-the-clean-up-part-ii-1b1b57');

    expect(mergeEpicGames(curated, [contractor])).toEqual([...curated, contractor]);
  });

  // A game can be in both (Bread and Fred was): the curated entry has Epic's own
  // giveaway dates and description.
  it("keeps the curated entry of a game found in both", () => {
    const fromSearch = game('Bread and Fred (search)', 'https://store.epicgames.com/en-US/p/bread-and-fred-1db362?x=1');

    expect(mergeEpicGames(curated, [fromSearch])).toEqual(curated);
  });

  // A game can be in both, and only Epic's search says where it isn't sold.
  it("keeps the search's not-available mark on the curated entry", () => {
    const fromSearch = { ...game('Bread and Fred (search)', 'https://store.epicgames.com/en-US/p/bread-and-fred-1db362'), unavailable: true };

    expect(mergeEpicGames(curated, [fromSearch])).toEqual([{ ...curated[0], unavailable: true }]);
  });

  it('lists a game found twice outside the curated list once', () => {
    const twice = game('Contractor', 'https://store.epicgames.com/en-US/p/contractor');

    expect(mergeEpicGames([], [twice, { ...twice }])).toEqual([twice]);
  });

  it('keeps distinct games that have no product page, by link', () => {
    const hub = game('No slug', 'https://store.epicgames.com/en-US/free-games');

    expect(mergeEpicGames([hub], [game('Other', 'https://store.epicgames.com/en-US/p/other')])).toHaveLength(2);
    expect(mergeEpicGames([hub], [{ ...hub }])).toEqual([hub]);
  });
});

describe('isEpicIosGiveaway', () => {
  const listed = [
    { title: 'A Tiny Sticker Tale (iOS)', link: 'https://store.epicgames.com/en-US/p/a-tiny-sticker-tale-ios-3aad92', img: '', platform: Platforms.Epic, mobilePlatform: 'ios' as const },
    { title: 'A Tiny Sticker Tale (Android)', link: 'https://store.epicgames.com/en-US/p/a-tiny-sticker-tale-android-7c58b7', img: '', platform: Platforms.Epic, mobilePlatform: 'android' as const },
    { title: 'Bread and Fred', link: 'https://store.epicgames.com/en-US/p/bread-and-fred-1db362', img: '', platform: Platforms.Epic },
  ];

  // The claim tab's own address: locale dropped, ?lang added.
  it("recognises an iOS giveaway's page by the listed iOS offer", () => {
    expect(isEpicIosGiveaway('https://store.epicgames.com/p/a-tiny-sticker-tale-ios-3aad92?lang=en-US', listed)).toBe(true);
  });

  // Their missing "Get" is still a store change worth reporting.
  it('is false for Android and PC pages', () => {
    expect(isEpicIosGiveaway('https://store.epicgames.com/p/a-tiny-sticker-tale-android-7c58b7?lang=en-US', listed)).toBe(false);
    expect(isEpicIosGiveaway('https://store.epicgames.com/p/bread-and-fred-1db362?lang=en-US', listed)).toBe(false);
  });

  it('is false for a page no listed game links to', () => {
    expect(isEpicIosGiveaway('https://store.epicgames.com/p/some-other-ios-game', listed)).toBe(false);
    expect(isEpicIosGiveaway('https://store.epicgames.com/p/a-tiny-sticker-tale-ios-3aad92', [])).toBe(false);
  });
});

describe('epicRetryIntervalMs', () => {
  const last = new Date('2026-12-17T12:00:00Z');
  const endsInHours = (hours: number) => ({ endDate: new Date(last.getTime() + hours * 60 * 60 * 1000).toISOString() });

  it('retries in 3 hours a game that ends within a day of the attempt', () => {
    expect(epicRetryIntervalMs(endsInHours(20), last)).toBe(EPIC_SOON_RETRY_MS);
  });

  it('retries a game that ends later in a day', () => {
    expect(epicRetryIntervalMs(endsInHours(30), last)).toBe(24 * 60 * 60 * 1000);
  });

  it('retries in a day a game with no end date or an unreadable one', () => {
    expect(epicRetryIntervalMs({}, last)).toBe(24 * 60 * 60 * 1000);
    expect(epicRetryIntervalMs({ endDate: 'soon' }, last)).toBe(24 * 60 * 60 * 1000);
  });
});

describe('shouldRecheckEpicClaims', () => {
  it('is for Firefox users coming from before 4.3.4', () => {
    expect(['4.1.1', '4.2.0', '4.3.3'].map((version) => shouldRecheckEpicClaims(version, true))).toEqual([true, true, true]);
    expect(['4.3.4', '4.3.10', '4.4.0', '5.0.0'].map((version) => shouldRecheckEpicClaims(version, true))).toEqual([false, false, false, false]);
  });

  it('is not for Chrome, or an unknown version', () => {
    expect(shouldRecheckEpicClaims('4.3.3', false)).toBe(false);
    expect(shouldRecheckEpicClaims(undefined, true)).toBe(false);
  });
});

describe('shouldResetEpicUnavailable', () => {
  it('is true only for the versions whose checkout reader refused free orders', () => {
    expect(shouldResetEpicUnavailable('4.3.0')).toBe(true);
    expect(shouldResetEpicUnavailable('4.3.1')).toBe(true);
    expect(shouldResetEpicUnavailable('4.2.1')).toBe(false);
    expect(shouldResetEpicUnavailable('4.3.2')).toBe(false);
    expect(shouldResetEpicUnavailable(undefined)).toBe(false);
  });
});
