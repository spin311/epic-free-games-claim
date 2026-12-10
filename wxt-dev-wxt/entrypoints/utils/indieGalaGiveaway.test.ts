import { describe, it, expect, vi } from 'vitest';
import { extractProductId, parseFreebiesList, withIndieGalaClaimStatus } from './indieGalaGiveaway';
import { Platforms } from '@/entrypoints/enums/platforms.ts';

const CARD_HTML = (slug: string, uuid: string, title: string) => `
<div class="col-3 products-col">
  <div class="products-col-inner box-shadow-1 relative">
    <a class="fit-click" href="https://freebies.indiegala.com/${slug}" title="Go to ${title} page"></a>
    <figure class="product-img">
      <img alt="${title} product image" class="display-none async-img-load" data-img-src="https://www.indiegalacdn.com/imgs/devs/freebies/products/${uuid}/prodmain/1759920499.png"/>
    </figure>
    <figcaption class="overflow-auto product-title-cont">
      <div class="left product-title">${title}</div>
      <div class="right product-get-btn">get</div>
    </figcaption>
  </div>
</div>`;

describe('extractProductId', () => {
  it('extracts the UUID from an indiegalacdn product image URL', () => {
    const uuid = 'a1db8f5b-f9c3-4004-84fc-ce90d0bb5872';
    const src = `https://www.indiegalacdn.com/imgs/devs/freebies/products/${uuid}/prodmain/1759920499.png`;
    expect(extractProductId(src)).toBe(uuid);
  });

  it('finds the UUID even inside a full HTML document', () => {
    const uuid = 'a1db8f5b-f9c3-4004-84fc-ce90d0bb5872';
    const html = `<meta content="https://www.indiegalacdn.com/imgs/devs/freebies/products/${uuid}/prodmain/1.png?v=1" property="og:image"/>`;
    expect(extractProductId(html)).toBe(uuid);
  });

  it('returns null when no product image URL is present', () => {
    expect(extractProductId('<div>nothing here</div>')).toBeNull();
  });
});

describe('parseFreebiesList', () => {
  it('parses a single freebie card into title, link, image, and product id', () => {
    const uuid = 'a1db8f5b-f9c3-4004-84fc-ce90d0bb5872';
    const html = CARD_HTML('leaper', uuid, 'Leaper');

    const freebies = parseFreebiesList(html);

    expect(freebies).toHaveLength(1);
    expect(freebies[0]).toEqual({
      productId: uuid,
      slug: 'leaper',
      game: {
        title: 'Leaper',
        platform: Platforms.IndieGala,
        link: 'https://freebies.indiegala.com/leaper',
        img: `https://www.indiegalacdn.com/imgs/devs/freebies/products/${uuid}/prodmain/1759920499.png`,
      },
    });
  });

  it('parses multiple cards on the same page', () => {
    const html = [
      CARD_HTML('battle-ram', '25bb9ba0-56e4-4c68-92b1-55bf43db7a52', 'Battle Ram'),
      CARD_HTML('leaper', 'a1db8f5b-f9c3-4004-84fc-ce90d0bb5872', 'Leaper'),
    ].join('\n');

    const freebies = parseFreebiesList(html);

    expect(freebies.map((f) => f.slug)).toEqual(['battle-ram', 'leaper']);
  });

  it('returns an empty array when no cards are present', () => {
    expect(parseFreebiesList('<div>no freebies today</div>')).toEqual([]);
  });

  it('skips a card missing a title or product id rather than throwing', () => {
    const html = `
      <div class="products-col-inner">
        <a class="fit-click" href="https://freebies.indiegala.com/broken"></a>
        <figure class="product-img"><img data-img-src="https://www.indiegalacdn.com/imgs/broken.png"/></figure>
        <figcaption><div class="left product-title"></div></figcaption>
      </div>`;
    expect(parseFreebiesList(html)).toEqual([]);
  });
});

import { claimFreebie, fetchFreebies, fetchFreebiesPage, indieGalaFreebieSlug, parseClaimReport, withIndieGalaClaimStatus } from './indieGalaGiveaway';
import { NetworkError, StoreChangedError } from './network';
import { classifyFailure } from './health';

// Builds a minimal Response-like stub; the helpers only touch these members.
function response(status: number, body: unknown, ok = status >= 200 && status < 300) {
  return {
    ok,
    status,
    text: () => Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body)),
    json: () => Promise.resolve(typeof body === 'string' ? JSON.parse(body) : body),
  } as Response;
}

describe('indieGalaFreebieSlug', () => {
  it.each([
    ['https://freebies.indiegala.com/leaper', 'leaper'],
    ['https://freebies.indiegala.com/leaper/', 'leaper'],
    ['https://freebies.indiegala.com/leaper?ref=x#top', 'leaper'],
  ])('reads %s as "%s"', (url, slug) => {
    expect(indieGalaFreebieSlug(url)).toBe(slug);
  });

  it.each([
    'https://freebies.indiegala.com/',
    'https://freebies.indiegala.com/developers/ajax/add-to-library/x/leaper/freebies',
    'https://www.indiegala.com/leaper',
    'http://freebies.indiegala.com/leaper',
    'not a url',
    undefined,
  ])('is null for %s', (url) => {
    expect(indieGalaFreebieSlug(url)).toBeNull();
  });
});

// Issue #100: a freebie its claim tab confirmed was claimed again by no run,
// but the popup never showed it "In Library" and problem reports called it
// "not tried".
describe('withIndieGalaClaimStatus', () => {
  const game = (link: string) => ({ title: link, link, img: '', platform: Platforms.IndieGala });

  it('marks the freebies a claim tab confirmed, by slug', () => {
    const games = [game('https://freebies.indiegala.com/leaper/'), game('https://freebies.indiegala.com/last-room')];

    const marked = withIndieGalaClaimStatus(games, ['leaper']);

    expect(marked.map((g) => g.claimed)).toEqual([true, undefined]);
    expect(games[0]).not.toHaveProperty('claimed');
  });

  it('marks nothing outside freebies.indiegala.com', () => {
    const games = [game('https://www.indiegala.com/leaper')];

    expect(withIndieGalaClaimStatus(games, ['leaper'])).toEqual(games);
  });

  it('leaves the list alone when nothing was confirmed', () => {
    const games = [game('https://freebies.indiegala.com/leaper')];

    expect(withIndieGalaClaimStatus(games, [])).toEqual(games);
  });
});

describe('parseClaimReport', () => {
  it.each(['claimed', 'already-claimed', 'signed-out', 'unauthorized', 'failed', 'unreadable'])('accepts "%s"', (report) => {
    expect(parseClaimReport(report)).toBe(report);
  });

  it.each([undefined, null, '', 'ok', 'CLAIMED', 42, {}])('rejects %s', (value) => {
    expect(parseClaimReport(value)).toBeNull();
  });
});

describe('claimFreebie', () => {
  const CLAIM_URL = 'https://freebies.indiegala.com/developers/ajax/add-to-library/a1db8f5b-f9c3-4004-84fc-ce90d0bb5872/leaper/freebies';

  it('reports a fresh claim as "claimed"', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(200, { status: 'ok', code: '' }));
    const outcome = await claimFreebie('a1db8f5b-f9c3-4004-84fc-ce90d0bb5872', 'leaper', 'tok123', fetchImpl);
    expect(outcome).toBe('claimed');
    expect(fetchImpl).toHaveBeenCalledWith(CLAIM_URL, expect.objectContaining({
      method: 'POST',
      credentials: 'include',
      headers: expect.objectContaining({ 'X-CSRFToken': 'tok123', 'X-CSRF-Token': 'tok123' }),
    }));
  });

  it('reports an already-owned freebie as "already-claimed"', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(200, { status: 'added', code: 'e300' }));
    const outcome = await claimFreebie('a1db8f5b-f9c3-4004-84fc-ce90d0bb5872', 'leaper', 'tok123', fetchImpl);
    expect(outcome).toBe('already-claimed');
  });

  // Confirmed live (Dec 2026): a request without a session gets HTTP 200 with
  // this body, which the site's own button answers with "Login needed".
  it('reports IndieGala\'s "login" answer as "signed-out"', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(200, { status: 'login', code: 'e100' }));
    expect(await claimFreebie('id', 'slug', 'tok', fetchImpl)).toBe('signed-out');
  });

  it('reports 401/403 as "unauthorized"', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(401, { detail: 'not signed in' }, false));
    expect(await claimFreebie('id', 'slug', 'tok', fetchImpl)).toBe('unauthorized');
  });

  it('reports any other non-ok status as "failed"', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(500, 'server error', false));
    expect(await claimFreebie('id', 'slug', 'tok', fetchImpl)).toBe('failed');
  });

  it('reports an unrecognized status body as "failed" rather than throwing', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(200, { status: 'weird' }));
    expect(await claimFreebie('id', 'slug', 'tok', fetchImpl)).toBe('failed');
  });

  it('never throws — a network error is reported as "failed"', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('network down'));
    expect(await claimFreebie('id', 'slug', 'tok', fetchImpl)).toBe('failed');
  });
});

describe('fetchFreebies', () => {
  it('parses the freebies page into a list', async () => {
    const html = `<div class="products-col-inner">
      <a class="fit-click" href="https://freebies.indiegala.com/leaper"></a>
      <figure><img data-img-src="https://www.indiegalacdn.com/imgs/devs/freebies/products/a1db8f5b-f9c3-4004-84fc-ce90d0bb5872/prodmain/1.png"/></figure>
      <figcaption><div class="product-title">Leaper</div></figcaption>
    </div>`;
    const fetchImpl = vi.fn().mockResolvedValue(response(200, html));
    const freebies = await fetchFreebies(fetchImpl);
    expect(freebies).toHaveLength(1);
    expect(freebies[0].slug).toBe('leaper');
  });

  it('throws on a non-ok HTTP response so the caller can fall back to a tab', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(503, 'down', false));
    await expect(fetchFreebies(fetchImpl)).rejects.toThrow('503');
  });
});

describe('fetchFreebiesPage', () => {
  it('reads a signed-in session from the same page as the freebies, with credentials', async () => {
    const html = `<div class="right header-top-user"><div class="header-top-logged">me</div></div>${CARD_HTML('leaper', 'a1db8f5b-f9c3-4004-84fc-ce90d0bb5872', 'Leaper')}`;
    const fetchImpl = vi.fn().mockResolvedValue(response(200, html));

    const page = await fetchFreebiesPage(fetchImpl);

    expect(page.loginState).toBe(true);
    expect(page.freebies.map((f) => f.slug)).toEqual(['leaper']);
    expect(fetchImpl).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ credentials: 'include' }));
  });

  it('reads the signed-out marker', async () => {
    const html = '<div class="right header-top-user"><div class="header-top-notlogged"><a href="#">Login</a></div></div>';
    const fetchImpl = vi.fn().mockResolvedValue(response(200, html));

    expect((await fetchFreebiesPage(fetchImpl)).loginState).toBe(false);
  });

  // Dec 9 2026: the page answered 404 for about 8 hours while IndieGala was
  // down, then came back unchanged. 8 users reported "Store changed" (#89-#96).
  it('reads a 404 as IndieGala being unreachable, not changed', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(404, 'Not Found'));

    const failure = await fetchFreebiesPage(fetchImpl).catch((e: unknown) => e);

    expect(failure).toBeInstanceOf(NetworkError);
    expect(classifyFailure(failure)).toBe('network');
    expect((failure as Error).message).toBe("IndieGala's freebies page answered 404");
  });

  it('still reads any other failure status as changed', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(410, 'Gone'));

    const failure = await fetchFreebiesPage(fetchImpl).catch((e: unknown) => e);

    expect(failure).toBeInstanceOf(StoreChangedError);
    expect(classifyFailure(failure)).toBe('changed');
  });
});

describe('withIndieGalaClaimStatus', () => {
  const freebie = (slug: string) => ({ title: slug, platform: Platforms.IndieGala, link: `https://freebies.indiegala.com/${slug}`, img: '' });

  // The claim tabs' record (indieGalaClaimed): a freebie in it is on the account.
  it('marks the freebies a claim tab confirmed', () => {
    const games = withIndieGalaClaimStatus([freebie('leaper'), freebie('hoa')], ['leaper', 'gone-by-now']);
    expect(games.map((game) => [game.title, game.claimed ?? false])).toEqual([['leaper', true], ['hoa', false]]);
  });

  it('leaves the list as it was with nothing confirmed', () => {
    const games = [freebie('leaper')];
    expect(withIndieGalaClaimStatus(games, [])).toEqual(games);
  });

  it('marks nothing whose link is outside the freebies site', () => {
    const outside = { ...freebie('leaper'), link: 'https://www.indiegala.com/leaper' };
    expect(withIndieGalaClaimStatus([outside], ['leaper'])[0].claimed).toBeUndefined();
  });
});
