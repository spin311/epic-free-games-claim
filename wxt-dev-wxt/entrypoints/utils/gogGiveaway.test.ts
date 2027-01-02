import { describe, it, expect, vi } from 'vitest';
import {
  GOG_CLAIM_URL,
  GOG_HOME_URL,
  GOG_HOMEPAGE_URL,
  GOG_REDEEM_URL,
  GOG_STATUS_URL,
  GOG_OWNED_GAMES_URL,
  claimGiveaway,
  fetchGiveaway,
  fetchOwnedGameIds,
  parseGiveawayFromHomepage,
  readGogSession,
  hasRedeemSuccessScreen,
  waitForRedeemConfirmation,
  storeGogGiveaway,
  withKnownGogMark, readRedeemRefusal } from './gogGiveaway';
import { Platforms } from '@/entrypoints/enums/platforms.ts';
import { StoreChangedError } from '@/entrypoints/utils/network.ts';
import { getStorageItem, setStorageItem } from '@/entrypoints/hooks/useStorage.ts';
import { fakeBrowser } from 'wxt/testing';

// The helpers only touch these members.
function response(status: number, body: unknown, ok = status >= 200 && status < 300) {
  return {
    ok,
    status,
    text: () => Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body)),
  } as Response;
}

// The homepage's embedded store state from a real giveaway, cut down to what the parser reads.
const GIVEAWAY_SECTION_ID = '5fc1d634-cb15-4288-a390-3d4da7d981b6';
const QUERY = '?countryCode=SI&locale=en-US&currencyCode=USD';
const DEAD_AGE_2 = {
  id: '1979865595',
  title: 'Dead Age 2',
  slug: 'dead_age_2',
  coverHorizontal: 'https://images.gog-statics.com/11df9d69.png',
};
const LIVE_END = '2026-11-30T16:00:59.000+02:00';
const BEFORE_END = new Date('2026-11-30T08:00:00Z');

function homepage(sections: object[], extra: Record<string, unknown> = {}): string {
  const state = {
    consulConfig: { salesManagoTracking: true },
    [`sections.gog/v1/pages/2f${QUERY}`]: { status: 200, body: { config: { pageUrl: '/' }, sections } },
    ...extra,
  };
  return `<html><body><giveaway></giveaway><script id="gogcom-store-state" type="application/json">${JSON.stringify(state)}</script></body></html>`;
}

function giveawayHomepage(properties: Record<string, unknown>): string {
  return homepage(
    [
      { sectionId: 'other', sectionType: 'PRODUCTS_SECTION' },
      { sectionId: GIVEAWAY_SECTION_ID, sectionType: 'GIVEAWAY_SECTION' },
    ],
    { [`sections.gog/v1/pages/2f/sections/${GIVEAWAY_SECTION_ID}${QUERY}`]: { status: 200, body: { properties } } },
  );
}

describe('parseGiveawayFromHomepage', () => {
  it('reads the running giveaway from the homepage store state', () => {
    const game = parseGiveawayFromHomepage(giveawayHomepage({ endDate: LIVE_END, product: DEAD_AGE_2 }), BEFORE_END);

    expect(game).toEqual({
      title: 'Dead Age 2',
      platform: Platforms.GOG,
      link: 'https://www.gog.com/en/game/dead_age_2',
      img: DEAD_AGE_2.coverHorizontal,
      endDate: '2026-11-30T14:00:59.000Z',
    });
  });

  it('returns null when the homepage has no giveaway section', () => {
    const html = homepage([{ sectionId: 'other', sectionType: 'PRODUCTS_SECTION' }]);

    expect(parseGiveawayFromHomepage(html, BEFORE_END)).toBeNull();
  });

  it('returns null when the giveaway section carries no product', () => {
    expect(parseGiveawayFromHomepage(giveawayHomepage({ endDate: LIVE_END }), BEFORE_END)).toBeNull();
  });

  it('returns null once the giveaway has ended', () => {
    const html = giveawayHomepage({ endDate: LIVE_END, product: DEAD_AGE_2 });

    expect(parseGiveawayFromHomepage(html, new Date('2026-11-30T14:01:00Z'))).toBeNull();
  });

  it('keeps a giveaway without an end date', () => {
    const game = parseGiveawayFromHomepage(giveawayHomepage({ product: DEAD_AGE_2 }), BEFORE_END);

    expect(game?.title).toBe('Dead Age 2');
    expect(game?.endDate).toBeUndefined();
  });

  it('names the game from its slug when the product has no title', () => {
    const product = { ...DEAD_AGE_2, title: '' };

    expect(parseGiveawayFromHomepage(giveawayHomepage({ product }), BEFORE_END)?.title).toBe('Dead Age 2');
  });

  it('throws StoreChangedError when the homepage has no store state', () => {
    expect(() => parseGiveawayFromHomepage('<html><body></body></html>', BEFORE_END)).toThrow(StoreChangedError);
  });

  it('throws StoreChangedError when a listed giveaway section has no data entry', () => {
    const html = homepage([{ sectionId: GIVEAWAY_SECTION_ID, sectionType: 'GIVEAWAY_SECTION' }]);

    expect(() => parseGiveawayFromHomepage(html, BEFORE_END)).toThrow(StoreChangedError);
  });

  it('reads the sections from the page config, not another entry that lists sections', () => {
    const html = giveawayHomepage({ product: DEAD_AGE_2 }).replace(
      '"consulConfig":{"salesManagoTracking":true}',
      '"consulConfig":{"salesManagoTracking":true},"sections.gog/v1/pages/2f/sections/x?q=1":{"status":200,"body":{"sections":[]}}',
    );

    expect(parseGiveawayFromHomepage(html, BEFORE_END)?.title).toBe('Dead Age 2');
  });

  it('does not take a section whose id only starts with the giveaway section id', () => {
    const html = homepage(
      [{ sectionId: 'abc', sectionType: 'GIVEAWAY_SECTION' }],
      { [`sections.gog/v1/pages/2f/sections/abcd${QUERY}`]: { status: 200, body: { properties: { product: DEAD_AGE_2 } } } },
    );

    expect(() => parseGiveawayFromHomepage(html, BEFORE_END)).toThrow(StoreChangedError);
  });

  it('throws StoreChangedError when the store state lists no page sections', () => {
    const html = '<script id="gogcom-store-state" type="application/json">{"consulConfig":{}}</script>';

    expect(() => parseGiveawayFromHomepage(html, BEFORE_END)).toThrow(StoreChangedError);
  });
});

function storeFetch(home: Response, status: Response) {
  return vi.fn(async (input: RequestInfo | URL) => (String(input) === GOG_STATUS_URL ? status : home));
}

const LIVE_HOME = () => response(200, giveawayHomepage({ endDate: '2099-01-01T00:00:00Z', product: DEAD_AGE_2 }));

describe('fetchGiveaway', () => {
  it('requests the homepage and the status with credentials so the session cookie is sent', async () => {
    const fetchImpl = storeFetch(LIVE_HOME(), response(200, { isClaimed: false }));

    await fetchGiveaway(fetchImpl);

    expect(fetchImpl).toHaveBeenCalledWith(GOG_HOMEPAGE_URL, expect.objectContaining({ credentials: 'include' }));
    expect(fetchImpl).toHaveBeenCalledWith(GOG_STATUS_URL, expect.objectContaining({ credentials: 'include' }));
  });

  // Signed in, the status is only {"isClaimed":false}, so the game must come from the homepage.
  it('returns the homepage giveaway for a signed-in account that has not claimed it', async () => {
    const result = await fetchGiveaway(storeFetch(LIVE_HOME(), response(200, { isClaimed: false })));

    expect(result).toEqual({
      unauthorized: false,
      isClaimed: false,
      game: expect.objectContaining({ title: 'Dead Age 2', claimed: false }),
    });
  });

  it('marks the giveaway claimed when the status says so', async () => {
    const result = await fetchGiveaway(storeFetch(LIVE_HOME(), response(200, { isClaimed: true })));

    expect(result.isClaimed).toBe(true);
    expect(result.game?.claimed).toBe(true);
  });

  it('reports unauthorized on 401 but still lists the public giveaway', async () => {
    const result = await fetchGiveaway(storeFetch(LIVE_HOME(), response(401, { message: 'Unauthorized' })));

    expect(result.unauthorized).toBe(true);
    expect(result.isClaimed).toBe(false);
    expect(result.game?.title).toBe('Dead Age 2');
    expect(result.game?.claimed).toBeUndefined();
  });

  it('treats 403 as unauthorized too', async () => {
    const result = await fetchGiveaway(storeFetch(LIVE_HOME(), response(403, { message: 'Forbidden' })));

    expect(result.unauthorized).toBe(true);
  });

  // The status answers 404 when no giveaway is running.
  it('treats a 404 status as signed in and not claimed', async () => {
    const home = response(200, homepage([]));

    await expect(fetchGiveaway(storeFetch(home, response(404, 'Not Found')))).resolves.toEqual({
      unauthorized: false,
      isClaimed: false,
      game: null,
    });
  });

  it('throws on a status server error so the caller can fall back to a real page', async () => {
    await expect(fetchGiveaway(storeFetch(LIVE_HOME(), response(500, 'boom')))).rejects.toThrow(/500/);
  });

  it('throws when the homepage fails', async () => {
    await expect(fetchGiveaway(storeFetch(response(503, 'down'), response(200, { isClaimed: false })))).rejects.toThrow(/503/);
  });

  it('throws when the status body is not JSON, rather than guessing', async () => {
    await expect(fetchGiveaway(storeFetch(LIVE_HOME(), response(200, '<!doctype html>')))).rejects.toThrow();
  });
});

describe('readGogSession', () => {
  const statusFetch = (status: Response) => vi.fn(async () => status);

  it('asks the giveaway status with credentials so the session cookie is sent', async () => {
    const fetchImpl = statusFetch(response(200, { isClaimed: false }));

    await readGogSession(fetchImpl);

    expect(fetchImpl).toHaveBeenCalledWith(GOG_STATUS_URL, expect.objectContaining({ credentials: 'include' }));
  });

  it('reads a status answer as signed in', async () => {
    await expect(readGogSession(statusFetch(response(200, { isClaimed: true })))).resolves.toBe(true);
  });

  it('reads 404, no giveaway running, as signed in', async () => {
    await expect(readGogSession(statusFetch(response(404, 'Not Found')))).resolves.toBe(true);
  });

  it('reads 401 and 403 as signed out', async () => {
    await expect(readGogSession(statusFetch(response(401, { message: 'Unauthorized' })))).resolves.toBe(false);
    await expect(readGogSession(statusFetch(response(403, { message: 'Forbidden' })))).resolves.toBe(false);
  });

  it('gives no answer on a server error', async () => {
    await expect(readGogSession(statusFetch(response(500, 'boom')))).resolves.toBeNull();
  });

  it('gives no answer when the request fails', async () => {
    const fetchImpl = vi.fn(async () => { throw new TypeError('Failed to fetch'); });

    await expect(readGogSession(fetchImpl)).resolves.toBeNull();
  });
});

describe('claimGiveaway', () => {
  it('GETs the claim endpoint with credentials', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(200, {}));

    await claimGiveaway(fetchImpl);

    expect(fetchImpl).toHaveBeenCalledWith(
      GOG_CLAIM_URL,
      expect.objectContaining({ credentials: 'include', method: 'GET' })
    );
  });

  it('reports a successful claim for GOG\'s empty-object response', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(200, {}));

    await expect(claimGiveaway(fetchImpl)).resolves.toBe('claimed');
  });

  it('reports a successful claim for a completely empty body', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(200, ''));

    await expect(claimGiveaway(fetchImpl)).resolves.toBe('claimed');
  });

  it('distinguishes an already-claimed giveaway from a fresh claim', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(200, { message: 'Already claimed' }));

    await expect(claimGiveaway(fetchImpl)).resolves.toBe('already-claimed');
  });

  it('asks GOG whether the account has the giveaway after a 409 or a lost answer', async () => {
    const answers = (claim: () => Promise<Response>, isClaimed: boolean) => vi.fn((url: string) =>
      url === GOG_CLAIM_URL ? claim() : Promise.resolve(response(200, { isClaimed }))) as unknown as typeof fetch;
    const conflict = () => Promise.resolve(response(409, {}));
    const lost = () => Promise.reject(new TypeError('Failed to fetch'));

    await expect(claimGiveaway(answers(conflict, true))).resolves.toBe('already-claimed');
    await expect(claimGiveaway(answers(lost, true))).resolves.toBe('already-claimed');
    await expect(claimGiveaway(answers(conflict, false))).resolves.toBe('failed');
  });

  it('reports unauthorized on 401', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(401, { message: 'Unauthorized' }));

    await expect(claimGiveaway(fetchImpl)).resolves.toBe('unauthorized');
  });

  it('reports failure on a server error instead of throwing', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(500, 'boom'));

    await expect(claimGiveaway(fetchImpl)).resolves.toBe('failed');
  });

  it('reports failure when the request itself rejects', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('offline'));

    await expect(claimGiveaway(fetchImpl)).resolves.toBe('failed');
  });

  it('reports failure for an unrecognised message rather than counting a claim', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(200, { message: 'Giveaway has ended' }));

    await expect(claimGiveaway(fetchImpl)).resolves.toBe('failed');
  });
});

describe('fetchOwnedGameIds', () => {
  // A same-origin endpoint answering {"owned": number[]}.
  it('returns the owned product ids, sending the session cookie', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(200, { owned: [1111421371, 1207658755] }));

    const owned = await fetchOwnedGameIds(fetchImpl);

    expect(owned).toEqual(new Set([1111421371, 1207658755]));
    expect(fetchImpl).toHaveBeenCalledWith(
      GOG_OWNED_GAMES_URL,
      expect.objectContaining({ credentials: 'include' })
    );
  });

  it('returns null on a non-OK response', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(500, { message: 'Server error' }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(fetchOwnedGameIds(fetchImpl)).resolves.toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  // Signed out is no error for Chrome's Errors page, which lists every console.warn.
  it('returns null without a warning when signed out', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(401, { message: 'Unauthorized' }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});

    await expect(fetchOwnedGameIds(fetchImpl)).resolves.toBeNull();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
    info.mockRestore();
  });

  it('returns null when the payload has no owned array', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(200, '<html>login</html>'));

    await expect(fetchOwnedGameIds(fetchImpl)).resolves.toBeNull();
  });

  it('returns null when the request itself fails', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(fetchOwnedGameIds(fetchImpl)).resolves.toBeNull();
  });
});

describe('hasRedeemSuccessScreen', () => {
  // GOG's success step renders a .success-message header in every UI language.
  it('is true when GOG renders its success message', () => {
    document.body.innerHTML = '<form><div class="success-message">Code redeemed successfully!</div></form>';
    expect(hasRedeemSuccessScreen(document)).toBe(true);
  });

  it('is false on the code-entry / confirmation steps', () => {
    document.body.innerHTML = '<form><h1>Redeem code</h1><button>Redeem</button></form>';
    expect(hasRedeemSuccessScreen(document)).toBe(false);
  });
});

describe('waitForRedeemConfirmation', () => {
  const before = new Set([1, 2]);
  const noSuccessScreen = () => false;

  it('returns true once a product id not owned before shows up', async () => {
    const fetchOwned = vi.fn()
      .mockResolvedValueOnce(new Set([1, 2]))
      .mockResolvedValueOnce(new Set([1, 2, 1367161365]));

    await expect(waitForRedeemConfirmation(before, fetchOwned, noSuccessScreen, vi.fn(async () => {}))).resolves.toBe(true);
    expect(fetchOwned).toHaveBeenCalledTimes(2);
  });

  it('keeps polling past a failed lookup', async () => {
    const fetchOwned = vi.fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(new Set([1, 2, 3]));

    await expect(waitForRedeemConfirmation(before, fetchOwned, noSuccessScreen, vi.fn(async () => {}))).resolves.toBe(true);
  });

  it('returns false when nothing new appears before the timeout', async () => {
    const fetchOwned = vi.fn().mockResolvedValue(new Set([1, 2]));

    await expect(waitForRedeemConfirmation(before, fetchOwned, noSuccessScreen, vi.fn(async () => {}), 3000, 1000)).resolves.toBe(false);
    expect(fetchOwned).toHaveBeenCalledTimes(3);
  });

  // GOG warns the library can lag behind a redeem, so its success screen must be enough.
  it('returns true on GOG\'s success screen without waiting for the library', async () => {
    const fetchOwned = vi.fn().mockResolvedValue(new Set([1, 2]));

    await expect(waitForRedeemConfirmation(before, fetchOwned, () => true, vi.fn(async () => {}))).resolves.toBe(true);
    expect(fetchOwned).not.toHaveBeenCalled();
  });

  // gog.content.ts's "not-redeemed" button flow takes one look, with no waiting.
  it('with a zero timeout, checks exactly once without waiting', async () => {
    const fetchOwned = vi.fn().mockResolvedValue(new Set([1, 2]));
    const waitFn = vi.fn(async () => {});

    await expect(waitForRedeemConfirmation(before, fetchOwned, noSuccessScreen, waitFn, 0)).resolves.toBe(false);
    expect(fetchOwned).toHaveBeenCalledTimes(1);
    expect(waitFn).not.toHaveBeenCalled();
  });

  // No baseline means a library diff can't tell new from already-owned: only the success
  // screen can confirm.
  it('without a "before" snapshot, never consults the library', async () => {
    const fetchOwned = vi.fn().mockResolvedValue(new Set([1, 2, 3]));

    await expect(waitForRedeemConfirmation(null, fetchOwned, noSuccessScreen, vi.fn(async () => {}), 3000, 1000)).resolves.toBe(false);
    expect(fetchOwned).not.toHaveBeenCalled();
  });
});

describe('withKnownGogMark', () => {
  const deadAge = { title: 'Dead Age 2', platform: Platforms.GOG, link: 'https://www.gog.com/en/game/dead_age_2', img: '' };

  it('keeps the listed mark when the status said nothing', () => {
    expect(withKnownGogMark(deadAge, [{ ...deadAge, claimed: true }])).toEqual({ ...deadAge, claimed: true });
  });

  it("lets the status's answer stand", () => {
    expect(withKnownGogMark({ ...deadAge, claimed: false }, [{ ...deadAge, claimed: true }])).toEqual({ ...deadAge, claimed: false });
  });

  // Without a slug every giveaway's link is GOG's home page.
  it('carries no mark from one slugless giveaway to the next', () => {
    const last = { title: 'Last Week', platform: Platforms.GOG, link: GOG_HOME_URL, img: '', claimed: true };
    const next = { title: 'This Week', platform: Platforms.GOG, link: GOG_HOME_URL, img: '' };

    expect(withKnownGogMark(next, [last])).toEqual(next);
  });

  it('reads no mark from a stored value that is not a list', () => {
    expect(withKnownGogMark(deadAge, { claimed: true })).toEqual(deadAge);
    expect(withKnownGogMark(null, [{ ...deadAge, claimed: true }])).toBeNull();
  });
});

describe('storeGogGiveaway', () => {
  const deadAge = { title: 'Dead Age 2', platform: Platforms.GOG, link: 'https://www.gog.com/en/game/dead_age_2', img: '' };

  it('stores the giveaway with its kept mark, and none when no giveaway runs', async () => {
    fakeBrowser.reset();
    await setStorageItem('gogGames', [{ ...deadAge, claimed: true }]);

    await expect(storeGogGiveaway(deadAge)).resolves.toEqual({ ...deadAge, claimed: true });
    expect(await getStorageItem('gogGames')).toEqual([{ ...deadAge, claimed: true }]);

    await expect(storeGogGiveaway(null)).resolves.toBeNull();
    expect(await getStorageItem('gogGames')).toEqual([]);
  });
});

describe('readRedeemRefusal', () => {
  const page = (html: string) => new DOMParser().parseFromString(html, 'text/html');

  it.each([
    ['<div class="warning-message"><b><p>The code was already used.</p></b></div>', 'pendingReasonGogUsed'],
    ['<form>Code already used! This code has already been used.</form>', 'pendingReasonGogUsed'],
    ['<div class="warning-message">Uh oh. This code has expired.</div>', 'pendingReasonGogExpired'],
    ['<form>This code is locale-restricted and cannot be redeemed in your country.</form>', 'pendingReasonGogRegion'],
    ['<form>You can only use this code once.</form>', undefined],
    ['<p>already used</p>', undefined],
  ])('reads %s', (html, reason) => {
    expect(readRedeemRefusal(page(html))).toBe(reason);
  });
});
