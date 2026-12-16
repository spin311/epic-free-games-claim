import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addFreeLicenseInMainWorld, parseSteamFreeLicenseOutcome } from './steamFreeLicense';

// The free-to-keep block's form as Steam serves it. Its "action" input hides the
// form's action property, so only getAttribute reads the address.
const FREE_LICENSE_FORM = `
  <form name="add_to_cart_1929633" action="https://store.steampowered.com/freelicense/addfreelicense/" method="POST">
    <input type="hidden" name="snr" value="1_5_9__403">
    <input type="hidden" name="originating_snr" value="">
    <input type="hidden" name="action" value="add_to_cart">
    <input type="hidden" name="sessionid" value="test-session">
    <input type="hidden" name="subid" value="1929633">
  </form>`;
const CART_FORM = `
  <form name="add_to_cart_1929633" action="https://store.steampowered.com/cart/addtocart" method="POST">
    <input type="hidden" name="subid" value="1929633">
  </form>`;

type FetchAnswer = { ok: boolean; status: number; redirected: boolean; url: string };
const answer = (overrides: Partial<FetchAnswer> = {}): FetchAnswer => ({
  ok: true,
  status: 200,
  redirected: false,
  url: 'https://store.steampowered.com/freelicense/addfreelicense/',
  ...overrides,
});

describe('addFreeLicenseInMainWorld', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('posts the free-license form to its own address and waits for Steam to answer', async () => {
    document.body.innerHTML = FREE_LICENSE_FORM;
    fetchMock.mockResolvedValue(answer());

    const outcome = await addFreeLicenseInMainWorld(1929633);

    expect(outcome).toBe('sent');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [address, init] = fetchMock.mock.calls[0];
    expect(address).toBe('https://store.steampowered.com/freelicense/addfreelicense/');
    expect(init.method).toBe('POST');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const body = new URLSearchParams(String(init.body));
    expect(body.get('subid')).toBe('1929633');
    expect(body.get('sessionid')).toBe('test-session');
    expect(body.get('action')).toBe('add_to_cart');
  });

  it('is "signed-out" when Steam sends the request to its sign-in page', async () => {
    document.body.innerHTML = FREE_LICENSE_FORM;
    fetchMock.mockResolvedValue(answer({
      redirected: true,
      url: 'https://store.steampowered.com/login/?redir=https%3A%2F%2Fstore.steampowered.com%2Fapp%2F204450%2F&subid=1929633',
    }));

    expect(await addFreeLicenseInMainWorld(1929633)).toBe('signed-out');
  });

  it('is "failed" when Steam answers with an error', async () => {
    document.body.innerHTML = FREE_LICENSE_FORM;
    fetchMock.mockResolvedValue(answer({ ok: false, status: 502 }));

    expect(await addFreeLicenseInMainWorld(1929633)).toBe('failed');
  });

  it('is "failed" when the request never gets an answer', async () => {
    document.body.innerHTML = FREE_LICENSE_FORM;
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    expect(await addFreeLicenseInMainWorld(1929633)).toBe('failed');
  });

  it('is "no-form" and sends nothing when the page has no form for that package', async () => {
    document.body.innerHTML = FREE_LICENSE_FORM;

    expect(await addFreeLicenseInMainWorld(42)).toBe('no-form');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never posts a paid cart form', async () => {
    document.body.innerHTML = CART_FORM;

    expect(await addFreeLicenseInMainWorld(1929633)).toBe('no-form');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // The form as served, its action swapped, on a page at `pageAddress`.
  function showFormWithAction(action: string, pageAddress = 'https://store.steampowered.com/app/204450/') {
    document.body.innerHTML = `<base href="${pageAddress}">${FREE_LICENSE_FORM}`;
    document.forms[0].setAttribute('action', action);
  }

  it('posts a relative action to the Steam address it resolves to', async () => {
    showFormWithAction('/freelicense/addfreelicense/?l=english');
    fetchMock.mockResolvedValue(answer());

    expect(await addFreeLicenseInMainWorld(1929633)).toBe('sent');
    expect(fetchMock.mock.calls[0][0]).toBe('https://store.steampowered.com/freelicense/addfreelicense/?l=english');
  });

  it.each([
    ['another site', 'https://example.com/freelicense/addfreelicense/'],
    ['plain http', 'http://store.steampowered.com/freelicense/addfreelicense/'],
    ['another port', 'https://store.steampowered.com:8443/freelicense/addfreelicense/'],
    ['a Steam subdomain', 'https://help.steampowered.com/freelicense/addfreelicense/'],
    ['the path only in its query', 'https://store.steampowered.com/cart/?next=/freelicense/'],
    ['the path deeper down', 'https://store.steampowered.com/cart/freelicense/'],
    ['a path that climbs out', 'https://store.steampowered.com/freelicense/../cart/addtocart'],
    ['an address that does not parse', 'https://[store/freelicense/'],
    ['no address', ''],
  ])('is "no-form" and sends nothing for an action on %s', async (_, action) => {
    showFormWithAction(action);

    expect(await addFreeLicenseInMainWorld(1929633)).toBe('no-form');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // scripting.executeScript sends the function's source alone, without its module.
  it('works rebuilt from its own source', async () => {
    const isolated = new Function(`return (${addFreeLicenseInMainWorld.toString()})`)();
    showFormWithAction('/freelicense/addfreelicense/');
    fetchMock.mockResolvedValue(answer());

    expect(await isolated(1929633)).toBe('sent');
    expect(fetchMock.mock.calls[0][0]).toBe('https://store.steampowered.com/freelicense/addfreelicense/');
  });

  it('is "no-form" for a relative action on a page that is not Steam\'s', async () => {
    showFormWithAction('/freelicense/addfreelicense/', 'https://example.com/app/204450/');

    expect(await addFreeLicenseInMainWorld(1929633)).toBe('no-form');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('parseSteamFreeLicenseOutcome', () => {
  it('passes the known outcomes through', () => {
    for (const outcome of ['sent', 'signed-out', 'no-form', 'failed'] as const) {
      expect(parseSteamFreeLicenseOutcome(outcome)).toBe(outcome);
    }
  });

  it('reads anything else as "failed"', () => {
    expect(parseSteamFreeLicenseOutcome(undefined)).toBe('failed');
    expect(parseSteamFreeLicenseOutcome(true)).toBe('failed');
    expect(parseSteamFreeLicenseOutcome('claimed')).toBe('failed');
  });
});
