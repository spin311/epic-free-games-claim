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

async function visit(body: string) {
  vi.useFakeTimers();
  vi.stubGlobal('location', new URL('https://luna.amazon.de/claims/home'));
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
