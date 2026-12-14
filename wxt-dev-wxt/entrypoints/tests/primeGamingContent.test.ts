import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import primeGamingContent from '../primegaming.content';
import { getStorageItem, setStorageItem } from '../hooks/useStorage';

describe('Prime Gaming login detection on a store visit', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    Reflect.deleteProperty(window, '_myPrimeGamingContentScriptInjected');
  });

  it.each([
    ['<span data-a-target="user-dropdown-first-name-text">Player</span>', true],
    ['<button data-a-target="sign-in-button">Anmelden</button>', false],
  ])('records the Luna header state without a claim request (%s)', async (header, expected) => {
    document.body.innerHTML = header;
    await setStorageItem('primeGamingLoggedIn', !expected);
    await setStorageItem('primeGamingHasPrime', false);

    primeGamingContent.main({} as ContentScriptContext);

    await vi.waitFor(async () => {
      expect(await getStorageItem('primeGamingLoggedIn')).toBe(expected);
    });
    expect(await getStorageItem('primeGamingHasPrime')).toBe(expected ? false : null);
  });
});
