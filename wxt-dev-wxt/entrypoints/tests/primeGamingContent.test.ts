import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import primeGamingContent from '../primegaming.content';
import { getStorageItem, setStorageItem } from '../hooks/useStorage';

describe('Prime Gaming sign-in detection on a Luna visit', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    delete (window as unknown as Record<string, unknown>)._myPrimeGamingContentScriptInjected;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  // A visit after signing in can see the session even when the background lookup
  // cannot, and without the popup's throttled recheck.
  it('records a signed-in Luna header without a claim request', async () => {
    document.body.innerHTML = '<span data-a-target="user-dropdown-first-name-text">Adam</span>';

    primeGamingContent.main({} as ContentScriptContext);

    await vi.waitFor(async () => {
      expect(await getStorageItem('primeGamingLoggedIn')).toBe(true);
    });
  });

  // luna.amazon.com can show a signed-out header to a user signed in on their
  // country's site, so a visit there must not clear a known login.
  it('leaves a known login alone when the header looks signed out', async () => {
    document.body.innerHTML = '<button data-a-target="sign-in-button">Sign in</button>';
    await setStorageItem('primeGamingLoggedIn', true);

    primeGamingContent.main({} as ContentScriptContext);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(await getStorageItem('primeGamingLoggedIn')).toBe(true);
  });
});
