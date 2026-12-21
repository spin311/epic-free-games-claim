import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fabRequestInMainWorld, parseFabPageResponse } from './fabPageRequest';

const UID = 'd998e898-995e-4287-a765-7f60df233438';
const OFFER = '86cc7f1333974d3b8ce21c06ee9ca590';

const fetchMock = vi.fn();

function answer(status: number, body: string, headers: Record<string, string> = {}, type: ResponseType = 'basic') {
  const response = new Response(status === 204 ? null : body, { status, headers });
  Object.defineProperty(response, 'type', { value: type });
  return response;
}

const FAB_PAGE = 'https://www.fab.com/limited-time-free';

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('location', new URL(FAB_PAGE));
  document.cookie = 'fab_csrftoken=test-token';
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('fabRequestInMainWorld', () => {
  it('posts the offer with the CSRF header to add-to-library only', async () => {
    fetchMock.mockResolvedValue(answer(204, ''));

    const result = await fabRequestInMainWorld({ kind: 'add', uid: UID, offerId: OFFER });

    expect(result).toEqual({ status: 204, body: null, challenged: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`/i/listings/${UID}/add-to-library`);
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('same-origin');
    expect(init.redirect).toBe('manual');
    expect(init.headers['x-csrftoken']).toBe('test-token');
    expect(init.headers['x-requested-with']).toBe('XMLHttpRequest');
    expect(init.body).toBeInstanceOf(URLSearchParams);
    expect(init.body.toString()).toBe(`offer_id=${OFFER}`);
  });

  it('sends the accept header and no CSRF header without the cookie', async () => {
    document.cookie = 'fab_csrftoken=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
    fetchMock.mockResolvedValue(answer(200, '[]', { 'content-type': 'application/json' }));

    await fabRequestInMainWorld({ kind: 'listing', uid: UID });

    const { headers } = fetchMock.mock.calls[0][1];
    expect(headers.accept).toBe('application/json');
    expect(headers['x-csrftoken']).toBeUndefined();
  });

  // scripting.executeScript sends the function's source alone, without its module.
  it('works rebuilt from its own source', async () => {
    const isolated = new Function(`return (${fabRequestInMainWorld.toString()})`)();
    fetchMock.mockResolvedValue(answer(204, ''));

    const result = await isolated({ kind: 'add', uid: UID, offerId: OFFER });

    expect(result).toEqual({ status: 204, body: null, challenged: false });
    expect(fetchMock.mock.calls[0][0]).toBe(`/i/listings/${UID}/add-to-library`);
    expect(fetchMock.mock.calls[0][1].headers['x-csrftoken']).toBe('test-token');
  });

  it('reads the states and listing calls without cache', async () => {
    fetchMock.mockResolvedValue(answer(200, '[]', { 'content-type': 'application/json' }));
    const other = 'a1b2c3d4-0000-4000-8000-000000000001';

    await fabRequestInMainWorld({ kind: 'states', uids: [UID, other] });
    await fabRequestInMainWorld({ kind: 'listing', uid: UID });
    await fabRequestInMainWorld({ kind: 'blade' });

    const urls = fetchMock.mock.calls.map((call) => call[0]);
    expect(urls).toEqual([
      `/i/users/me/listings-states?listing_ids=${UID}&listing_ids=${other}`,
      `/i/listings/${UID}`,
      '/i/blades/free_content_blade',
    ]);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init.method ?? 'GET').toBe('GET');
      expect(init.cache).toBe('no-store');
      expect(init.credentials).toBe('same-origin');
    }
  });

  it("reads the account's licence agreement state and hands back nothing else of the account", async () => {
    const account = { uid: 'u1', displayName: 'Someone', email: 'someone@example.com', hasAcceptedBuyerTos: 'not_accepted' };
    fetchMock.mockImplementation(async () => answer(200, JSON.stringify(account), { 'content-type': 'application/json' }));
    const isolated = new Function(`return (${fabRequestInMainWorld.toString()})`)();

    expect(await fabRequestInMainWorld({ kind: 'account' })).toEqual({ status: 200, body: { hasAcceptedBuyerTos: 'not_accepted' }, challenged: false });
    expect(await isolated({ kind: 'account' })).toEqual({ status: 200, body: { hasAcceptedBuyerTos: 'not_accepted' }, challenged: false });
    expect(fetchMock.mock.calls[0][0]).toBe('/i/users/me');
    expect(fetchMock.mock.calls[0][1].method ?? 'GET').toBe('GET');
    expect(fetchMock.mock.calls[0][1].cache).toBe('no-store');
  });

  it.each([
    ['that is not an object', '[]'],
    ['without the field', '{"email":"someone@example.com"}'],
    ['whose field is not text', '{"hasAcceptedBuyerTos":{"email":"someone@example.com"}}'],
  ])('hands back an account answer %s as body null', async (_name, text) => {
    fetchMock.mockImplementation(async () => answer(200, text, { 'content-type': 'application/json' }));

    expect(await fabRequestInMainWorld({ kind: 'account' })).toEqual({ status: 200, body: null, challenged: false });
  });

  // Signed out on Dec 21 2026 it answered body (the agreement's text), version "1", key, locale, country and
  // displayGermanBanner.
  it("reads the licence agreement's version and hands back nothing else of it", async () => {
    const agreement = { body: '<p>Fab EULA</p>', version: '1', key: 'fab_eula', locale: 'en', country: 'SI', displayGermanBanner: false };
    fetchMock.mockImplementation(async () => answer(200, JSON.stringify(agreement), { 'content-type': 'application/json' }));
    const isolated = new Function(`return (${fabRequestInMainWorld.toString()})`)();

    expect(await fabRequestInMainWorld({ kind: 'agreement' })).toEqual({ status: 200, body: { version: '1' }, challenged: false });
    expect(await isolated({ kind: 'agreement' })).toEqual({ status: 200, body: { version: '1' }, challenged: false });
    expect(fetchMock.mock.calls[0][0]).toBe('/i/eula/fab_eula');
    expect(fetchMock.mock.calls[0][1].method ?? 'GET').toBe('GET');
  });

  it.each([
    ['without a version', '{"body":"text"}'],
    ['whose version is an object', '{"version":{"text":"1"}}'],
  ])('hands back an agreement answer %s as body null', async (_name, text) => {
    fetchMock.mockImplementation(async () => answer(200, text, { 'content-type': 'application/json' }));

    expect(await fabRequestInMainWorld({ kind: 'agreement' })).toEqual({ status: 200, body: null, challenged: false });
  });

  it('accepts the licence agreement as Fab does: its version, with the CSRF header, and nothing else', async () => {
    fetchMock.mockResolvedValue(answer(200, ''));
    const isolated = new Function(`return (${fabRequestInMainWorld.toString()})`)();

    expect(await isolated({ kind: 'acceptAgreement', version: '1' })).toEqual({ status: 200, body: null, challenged: false });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/i/eula/fab_eula/accept');
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('manual');
    expect(init.headers['x-csrftoken']).toBe('test-token');
    expect(init.body.toString()).toBe('version=1');
  });

  it("hands back none of the accept's answer", async () => {
    fetchMock.mockImplementation(async () => answer(200, '{"email":"someone@example.com","hasAcceptedBuyerTos":"accepted"}', { 'content-type': 'application/json' }));

    expect(await fabRequestInMainWorld({ kind: 'acceptAgreement', version: '1' })).toEqual({ status: 200, body: null, challenged: false });
  });

  it.each(['', '1&marketing=true', '../x', 'x'.repeat(41)])('refuses an agreement version %j without a request', async (version) => {
    expect(await fabRequestInMainWorld({ kind: 'acceptAgreement', version })).toEqual({ status: 0, body: null, challenged: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a malformed uid or offer id without a request', async () => {
    const none = { status: 0, body: null, challenged: false };

    expect(await fabRequestInMainWorld({ kind: 'listing', uid: '../x' })).toEqual(none);
    expect(await fabRequestInMainWorld({ kind: 'states', uids: [UID, 'x'] })).toEqual(none);
    expect(await fabRequestInMainWorld({ kind: 'add', uid: UID, offerId: '../x' })).toEqual(none);
    expect(await fabRequestInMainWorld({ kind: 'add', uid: '../x', offerId: OFFER })).toEqual(none);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // The tab may have been sent elsewhere (a sign-in page, a redirect): its cookies and origin aren't Fab's there.
  it.each(['https://accounts.epicgames.com/login', 'https://fab.com/limited-time-free', 'http://www.fab.com/'])(
    'answers nothing on %s, also rebuilt from its own source', async (page) => {
      vi.stubGlobal('location', new URL(page));
      fetchMock.mockResolvedValue(answer(200, '[]', { 'content-type': 'application/json' }));
      const isolated = new Function(`return (${fabRequestInMainWorld.toString()})`)();

      expect(await fabRequestInMainWorld({ kind: 'add', uid: UID, offerId: OFFER })).toEqual({ status: 0, body: null, challenged: false });
      expect(await isolated({ kind: 'states', uids: [UID] })).toEqual({ status: 0, body: null, challenged: false });
      expect(fetchMock).not.toHaveBeenCalled();
    });

  it('reports a Cloudflare challenge', async () => {
    fetchMock.mockResolvedValue(answer(403, '<html></html>', { 'cf-mitigated': 'challenge' }));

    const result = await fabRequestInMainWorld({ kind: 'listing', uid: UID });

    expect(result).toEqual({ status: 403, body: null, challenged: true });
  });

  it('reads a non-JSON answer as body null and a JSON one as its value', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, '<html></html>', { 'content-type': 'text/html' }));
    fetchMock.mockResolvedValueOnce(answer(200, '{"uid":"x"}', { 'content-type': 'application/json' }));

    expect((await fabRequestInMainWorld({ kind: 'listing', uid: UID })).body).toBeNull();
    expect((await fabRequestInMainWorld({ kind: 'listing', uid: UID })).body).toEqual({ uid: 'x' });
  });

  it('reads a manual redirect and a network error as no answer', async () => {
    const none = { status: 0, body: null, challenged: false };
    fetchMock.mockResolvedValueOnce(answer(200, '', {}, 'opaqueredirect'));
    fetchMock.mockRejectedValueOnce(new TypeError('network'));

    expect(await fabRequestInMainWorld({ kind: 'add', uid: UID, offerId: OFFER })).toEqual(none);
    expect(await fabRequestInMainWorld({ kind: 'listing', uid: UID })).toEqual(none);
  });
});

describe('parseFabPageResponse', () => {
  it('keeps a well-formed answer', () => {
    expect(parseFabPageResponse({ status: 200, body: [1], challenged: false })).toEqual({ status: 200, body: [1], challenged: false });
  });

  it('reads anything else as no answer', () => {
    const none = { status: 0, body: null, challenged: false };
    expect(parseFabPageResponse(undefined)).toEqual(none);
    expect(parseFabPageResponse({ status: '200' })).toEqual(none);
    expect(parseFabPageResponse({ status: 200.5 })).toEqual(none);
  });

  it('reads a missing body as null and challenged only when true', () => {
    expect(parseFabPageResponse({ status: 403, challenged: 'yes' })).toEqual({ status: 403, body: null, challenged: false });
  });
});
