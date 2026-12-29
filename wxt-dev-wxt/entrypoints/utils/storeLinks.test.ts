import { describe, expect, it } from 'vitest';
import { Platforms } from '@/entrypoints/enums/platforms.ts';
import { parseFreebiesList } from '@/entrypoints/utils/indieGalaGiveaway.ts';
import { parseGameplayGifts } from '@/entrypoints/utils/indieGalaGifts.ts';
import { parseSteamFreeGames } from '@/entrypoints/utils/steamGames.ts';
import { isHttpsUrl, isStoreListingLink } from '@/entrypoints/utils/storeLinks.ts';

describe('isStoreListingLink', () => {
  it.each([
    [Platforms.Epic, 'https://store.epicgames.com/en-US/p/a'],
    [Platforms.Steam, 'https://store.steampowered.com/app/1/A/'],
    [Platforms.GOG, 'https://www.gog.com/en/game/a'],
    [Platforms.IndieGala, 'https://freebies.indiegala.com/leaper'],
    [Platforms.PrimeGaming, 'https://gaming.amazon.com/home'],
    [Platforms.PrimeGaming, 'https://luna.amazon.de/claims/a-gog/dp/x'],
  ])('takes %s %s', (platform, link) => expect(isStoreListingLink(platform, link)).toBe(true));

  it.each([
    [Platforms.GOG, 'https://evil.example/'],
    [Platforms.GOG, 'http://www.gog.com/en/game/a'],
    [Platforms.GOG, 'https://www.gog.com.evil.example/'],
    [Platforms.GOG, 'https://www.gog.com@evil.example/'],
    [Platforms.GOG, 'https://store.steampowered.com/app/1/A/'],
    [Platforms.Fab, 'https://evil.example/listings/a'],
    [Platforms.Steam, 'javascript:alert(1)'],
    [Platforms.Steam, undefined],
    ['nowhere' as Platforms, 'https://www.gog.com/'],
  ])('refuses %s %s', (platform, link) => expect(isStoreListingLink(platform, link)).toBe(false));
});

it('takes only https addresses as links', () => {
  expect(['https://a.example/', 'javascript:alert(1)', 'http://a.example/', '/relative', '', null].map(isHttpsUrl))
    .toEqual([true, false, false, false, false, false]);
});

describe('store pages linking elsewhere', () => {
  it('leaves such a Steam row out', () => {
    const row = (href: string) => `<a class="search_result_row" href="${href}"><span class="title">A</span></a>`;
    const html = `<div id="search_result_container">${row('https://evil.example/app/1/')}${row('/app/2/B/')}</div>`;
    expect(parseSteamFreeGames(html)?.map((game) => game.link)).toEqual(['https://store.steampowered.com/app/2/B/']);
  });

  it('leaves such an IndieGala freebie out', () => {
    const card = (href: string) => `<div class="products-col-inner"><a class="fit-click" href="${href}"></a>
      <img data-img-src="https://www.indiegalacdn.com/imgs/devs/freebies/products/01234567-89ab-cdef-0123-456789abcdef/x.jpg"><div class="product-title">A</div></div>`;
    expect(parseFreebiesList(card('https://evil.example/a') + card('https://freebies.indiegala.com/b')).map((freebie) => freebie.slug)).toEqual(['b']);
  });

  it('leaves such an IndieGala gift out', () => {
    const gift = (href: string) => `<div class="profile-private-page-library-gift-item"><a href="${href}">Gift</a></div>`;
    const html = `<div class="profile-private-page-library-tab-gameplay">${gift('https://evil.example/gift-bundle/1')}${gift('/gift-bundle/2')}</div>`;
    expect(parseGameplayGifts(html)?.map((entry) => entry.url)).toEqual(['https://www.indiegala.com/gift-bundle/2']);
  });
});
