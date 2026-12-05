import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { withSiteLanguage } from './siteLanguage';

// The English catalog comes from the shared test setup (entrypoints/tests/setup.ts).
const englishGetMessage = fakeBrowser.i18n.getMessage;

function useCatalogLocale(locale: string) {
  vi.spyOn(fakeBrowser.i18n, 'getMessage').mockImplementation(((name: string, substitutions?: string | string[]) =>
    name === 'catalogLocale' ? locale : englishGetMessage(name, substitutions)) as typeof englishGetMessage);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('withSiteLanguage', () => {
  it('adds the language of a translated catalog as a BCP 47 tag', () => {
    useCatalogLocale('zh_CN');

    expect(withSiteLanguage('https://svitspindler.com/contact', false)).toBe(
      'https://svitspindler.com/contact?lang=zh-CN',
    );
  });

  it('keeps a region code of digits, as in es_419', () => {
    useCatalogLocale('es_419');

    expect(withSiteLanguage('https://svitspindler.com/contact', false)).toBe(
      'https://svitspindler.com/contact?lang=es-419',
    );
  });

  // English is the fallback for every language without a translation: the
  // website then reads the browser's own language instead.
  it('leaves the address alone when the popup shows the English catalog', () => {
    useCatalogLocale('en');

    expect(withSiteLanguage('https://svitspindler.com/donate?src=x', false)).toBe(
      'https://svitspindler.com/donate?src=x',
    );
  });

  // Mozilla counts browser settings as technical data that needs opt-in consent.
  it('leaves the address alone in the Firefox build', () => {
    useCatalogLocale('zh_CN');

    expect(withSiteLanguage('https://svitspindler.com/donate?src=x', true)).toBe(
      'https://svitspindler.com/donate?src=x',
    );
  });

  it('keeps the source tag and puts the language after it', () => {
    useCatalogLocale('pt_BR');

    expect(withSiteLanguage('https://svitspindler.com/donate?src=epic-free-games-claim-popup', false)).toBe(
      'https://svitspindler.com/donate?src=epic-free-games-claim-popup&lang=pt-BR',
    );
  });

  it('puts the language before the section anchor', () => {
    useCatalogLocale('zh_CN');

    expect(withSiteLanguage('https://svitspindler.com/free-game-claimer?welcome=1#setup', false)).toBe(
      'https://svitspindler.com/free-game-claimer?welcome=1&lang=zh-CN#setup',
    );
    expect(withSiteLanguage('https://svitspindler.com/free-game-claimer#whats-new', false)).toBe(
      'https://svitspindler.com/free-game-claimer?lang=zh-CN#whats-new',
    );
  });

  it('leaves the address alone when the browser gives no catalog name', () => {
    useCatalogLocale('');

    expect(withSiteLanguage('https://svitspindler.com/contact', false)).toBe('https://svitspindler.com/contact');
  });

  it('follows the build it runs in when no browser is given (Chrome in tests)', () => {
    useCatalogLocale('vi');

    expect(withSiteLanguage('https://svitspindler.com/contact')).toBe('https://svitspindler.com/contact?lang=vi');
  });
});
