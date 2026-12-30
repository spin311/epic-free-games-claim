import { afterEach, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { ContentScriptContext } from 'wxt/utils/content-script-context';
import primeGaming from '../primegaming.content';
import { getStorageItem, setStorageItem } from '../hooks/useStorage';

// The background's lookup can miss a session a tab has (#405), so a Luna page the user opens records it.
let context: ContentScriptContext | null = null;

afterEach(() => {
  context?.abort();
  context = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  fakeBrowser.reset();
  delete (window as { _myPrimeGamingContentScriptInjected?: boolean })._myPrimeGamingContentScriptInjected;
  document.body.replaceChildren();
});

async function visit(body: string, url = 'https://luna.amazon.de/claims/home') {
  vi.useFakeTimers();
  vi.stubGlobal('location', new URL(url));
  document.body.innerHTML = body;
  context = new ContentScriptContext('primegaming');
  await primeGaming.main(context);
  await vi.advanceTimersByTimeAsync(15_000);
}

it('records the sign-in a Luna page shows on a visit, with no claim asked', async () => {
  await setStorageItem('primeGamingLoggedIn', false);

  await visit('<span data-a-target="user-dropdown-first-name-text">Ana</span>');

  expect(await getStorageItem('primeGamingLoggedIn')).toBe(true);
});

it('leaves a known sign-in alone when the page shows signed out', async () => {
  await setStorageItem('primeGamingLoggedIn', true);

  await visit('<button data-a-target="sign-in-button">Sign in</button>');

  expect(await getStorageItem('primeGamingLoggedIn')).toBe(true);
});

// #566: "Get game" did nothing on five Epic offers, and the report couldn't say what Amazon showed instead.
it('says what the page shows when "Get game" has no effect', async () => {
  await visit('<span data-a-target="user-dropdown-first-name-text">Ana</span><div data-a-target="prime-benefits"></div>'
    + '<button data-a-target="buy-box_call-to-action">Ottieni gioco</button>', 'https://luna.amazon.de/claims/unrailed-epic/dp/amzn1.pg.item.1');
  document.querySelector('[data-a-target="buy-box_call-to-action"]')!.addEventListener('click', () => {
    document.body.insertAdjacentHTML('beforeend', '<div role="dialog" aria-label="Ana, collega account"><button>Continua</button></div>');
  });
  const sent: { action: string; data?: { note?: string } }[] = [];
  fakeBrowser.runtime.onMessage.addListener((message: { target: string; action: string; data?: { note?: string } }) => {
    if (message.target === 'background') sent.push(message);
  });

  await fakeBrowser.runtime.sendMessage({ target: 'content', action: 'claimGames' });
  await vi.advanceTimersByTimeAsync(60_000);

  expect(sent.find(({ action }) => action === 'reportHealth')?.data?.note)
    .toBe('Get game had no effect; showing: dialog "[name], collega account" with "Continua"');
});
