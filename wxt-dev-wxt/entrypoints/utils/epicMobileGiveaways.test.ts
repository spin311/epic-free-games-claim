// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  epicMobileDiscoverUrl,
  fetchEpicMobileGiveaways,
  parseEpicMobileGiveaways,
} from './epicMobileGiveaways';
import { StoreChangedError } from './network';
import { Platforms } from '../enums/platforms';

const NOW = new Date('2026-11-30T12:15:00Z');

type MobilePlatform = 'android' | 'ios';

// A purchase state as the discover API lists them: in order, each from its
// effective date on.
function claimUntilSaleEnds(platform: MobilePlatform) {
  return [
    {
      purchaseType: 'Claim',
      price: { currencyCode: 'USD', decimalPrice: 0 },
      purchaseStateEffectiveDate: '2026-11-30T12:03:00.000Z',
      discount: { discountAmountDisplay: '-100%', originalPriceDisplay: '$3.99', discountEndDate: '2026-12-03T16:00:00.000Z' },
      purchasePayload: { offerId: `sticker-${platform}`, sandboxId: 'f0f423b22ddd4b7eb6478868e96a7c4e' },
    },
    {
      purchaseType: 'Purchase',
      price: { currencyCode: 'USD', decimalPrice: 3.99 },
      priceDisplay: '$3.99',
      purchaseStateEffectiveDate: '2026-12-03T16:00:00.001Z',
      purchasePayload: { offerId: `sticker-${platform}`, sandboxId: 'f0f423b22ddd4b7eb6478868e96a7c4e' },
    },
  ];
}

function offer(title: string, slug: string, platform: MobilePlatform, purchase: unknown[]) {
  return {
    offerId: `${slug}-offer`,
    sandboxId: `${slug}-sandbox`,
    content: {
      title,
      catalogItemId: `${slug}-item`,
      categories: ['freegames', 'games/edition/base', 'games/edition', 'games'],
      mapping: { slug },
      media: {
        appIcon: { imageSrc: `https://cdn1.epicgames.com/${slug}-icon.png`, imageType: 'ProductIcon' },
        card16x9: { imageSrc: `https://cdn1.epicgames.com/${slug}-wide.png`, imageType: 'OfferImageWide' },
      },
      purchase,
      systemSpecs: { platform },
    },
  };
}

// The discover home for one platform, as it answered live on Nov 30 2026:
// the week's free games in the "freeGame" module, among the other shelves.
function discoverHome(platform: MobilePlatform) {
  const suffix = platform === 'android' ? 'android-7c58b7' : 'ios-3aad92';
  const freeGames = [
    offer('A Tiny Sticker Tale', `a-tiny-sticker-tale-${suffix}`, platform, claimUntilSaleEnds(platform)),
    // Free to play: claimable with no sale behind it.
    offer('Firestone – Idle Clicker Online RPG', `firestone-online-idle-rpg-${platform}-fb0ce6`, platform, [{
      purchaseType: 'Claim',
      price: { currencyCode: 'USD', decimalPrice: 0 },
      purchaseStateEffectiveDate: '2026-11-30T12:03:00.000Z',
    }]),
  ];
  return {
    __typename: 'DiscoverHome',
    data: [
      {
        type: 'featured',
        topicId: `mobile-${platform}-carousel`,
        offers: [offer('Fortnite', 'fortnite', platform, [{ purchaseType: 'Claim', purchaseStateEffectiveDate: '2026-01-01T00:00:00.000Z' }])],
      },
      { type: 'freeGame', topicId: `mobile-${platform}-free-game`, title: 'Free Games', offers: freeGames },
    ],
    paging: { count: 10, start: 0, total: 2 },
  };
}

describe('parseEpicMobileGiveaways', () => {
  it("lists the week's free mobile games, marked with their platform", () => {
    const games = parseEpicMobileGiveaways(discoverHome('android'), 'android', NOW);

    expect(games).toEqual([
      {
        title: 'A Tiny Sticker Tale (Android)',
        platform: Platforms.Epic,
        link: 'https://store.epicgames.com/en-US/p/a-tiny-sticker-tale-android-7c58b7',
        img: 'https://cdn1.epicgames.com/a-tiny-sticker-tale-android-7c58b7-wide.png',
        endDate: '2026-12-03T16:00:00.000Z',
        mobilePlatform: 'android',
      },
      {
        title: 'Firestone – Idle Clicker Online RPG (Android)',
        platform: Platforms.Epic,
        link: 'https://store.epicgames.com/en-US/p/firestone-online-idle-rpg-android-fb0ce6',
        img: 'https://cdn1.epicgames.com/firestone-online-idle-rpg-android-fb0ce6-wide.png',
        mobilePlatform: 'android',
      },
    ]);
  });

  // The same game is a separate offer, with its own page, on each platform.
  it('names iOS games apart from their Android twins', () => {
    const games = parseEpicMobileGiveaways(discoverHome('ios'), 'ios', NOW);

    expect(games.map((game) => game.title)).toEqual([
      'A Tiny Sticker Tale (iOS)',
      'Firestone – Idle Clicker Online RPG (iOS)',
    ]);
    expect(games[0].link).toBe('https://store.epicgames.com/en-US/p/a-tiny-sticker-tale-ios-3aad92');
    expect(games.map((game) => game.mobilePlatform)).toEqual(['ios', 'ios']);
  });

  it('ignores the other shelves of the page', () => {
    const titles = parseEpicMobileGiveaways(discoverHome('android'), 'android', NOW).map((game) => game.title);

    expect(titles).not.toContain('Fortnite (Android)');
  });

  // Purchase states are listed ahead of time: past its end the giveaway is
  // a normal purchase again.
  it('skips a giveaway that has turned back into a purchase', () => {
    const afterSale = new Date('2026-12-03T17:00:00Z');

    const titles = parseEpicMobileGiveaways(discoverHome('android'), 'android', afterSale).map((game) => game.title);

    expect(titles).toEqual(['Firestone – Idle Clicker Online RPG (Android)']);
  });

  // The Claim state starts at about the time of the answer; a clock a few
  // minutes slow must not hide it.
  it('still lists a giveaway when the clock is a little behind Epic', () => {
    const slowClock = new Date('2026-11-30T12:00:00Z');

    expect(parseEpicMobileGiveaways(discoverHome('android'), 'android', slowClock)).toHaveLength(2);
  });

  it('falls back to the app icon when there is no wide image', () => {
    const home = discoverHome('android');
    const [sticker] = home.data[1].offers as ReturnType<typeof offer>[];
    const iconOnly = { ...sticker, content: { ...sticker.content, media: { appIcon: sticker.content.media.appIcon } } };

    const [game] = parseEpicMobileGiveaways({ ...home, data: [{ ...home.data[1], offers: [iconOnly] }] }, 'android', NOW);

    expect(game.img).toBe('https://cdn1.epicgames.com/a-tiny-sticker-tale-android-7c58b7-icon.png');
  });

  it('skips an offer without a product page', () => {
    const home = discoverHome('android');
    const [sticker] = home.data[1].offers as ReturnType<typeof offer>[];
    const noSlug = { ...sticker, content: { ...sticker.content, mapping: {} } };

    expect(parseEpicMobileGiveaways({ ...home, data: [{ ...home.data[1], offers: [noSlug] }] }, 'android', NOW)).toEqual([]);
  });

  // Not seen yet, but a week without a mobile giveaway may well drop the
  // shelf: that's no store change (the canary watches for a lasting one).
  it('lists nothing when the page has no free-games shelf', () => {
    const home = discoverHome('android');

    expect(parseEpicMobileGiveaways({ ...home, data: [home.data[0]] }, 'android', NOW)).toEqual([]);
  });

  it('reports a store change when the answer has no shelves', () => {
    expect(() => parseEpicMobileGiveaways({ errorCode: 'errors.com.epicgames.not_found' }, 'android', NOW))
        .toThrow(StoreChangedError);
    expect(() => parseEpicMobileGiveaways(null, 'android', NOW)).toThrow(StoreChangedError);
  });

  it('reports a store change when the free-games shelf has no offer list', () => {
    const home = discoverHome('android');

    expect(() => parseEpicMobileGiveaways({ ...home, data: [{ type: 'freeGame' }] }, 'android', NOW))
        .toThrow(StoreChangedError);
  });
});

describe('fetchEpicMobileGiveaways', () => {
  function discoverFetch() {
    return vi.fn(async (input: RequestInfo | URL) => {
      const platform = new URL(String(input)).searchParams.get('platform') as MobilePlatform;
      return new Response(JSON.stringify(discoverHome(platform)), { status: 200 });
    });
  }

  // Country is required (400 without); the US answer has the iOS games too.
  it('asks the discover page of each platform', async () => {
    const fetchImpl = discoverFetch();

    await fetchEpicMobileGiveaways(fetchImpl, NOW);

    expect(fetchImpl.mock.calls.map(([url]) => String(url))).toEqual([
      epicMobileDiscoverUrl('android'),
      epicMobileDiscoverUrl('ios'),
    ]);
    const url = new URL(epicMobileDiscoverUrl('ios'));
    expect(`${url.origin}${url.pathname}`).toBe('https://egs-platform-service.store.epicgames.com/api/v2/public/discover/home');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      count: '10', country: 'US', locale: 'en', platform: 'ios', start: '0', store: 'EGS',
    });
  });

  it("returns both platforms' giveaways, Android first", async () => {
    const games = await fetchEpicMobileGiveaways(discoverFetch(), NOW);

    expect(games.map((game) => game.title)).toEqual([
      'A Tiny Sticker Tale (Android)',
      'Firestone – Idle Clicker Online RPG (Android)',
      'A Tiny Sticker Tale (iOS)',
      'Firestone – Idle Clicker Online RPG (iOS)',
    ]);
  });

  it('reports a store change when a platform is refused', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 400 }));

    await expect(fetchEpicMobileGiveaways(fetchImpl, NOW)).rejects.toBeInstanceOf(StoreChangedError);
  });
});
