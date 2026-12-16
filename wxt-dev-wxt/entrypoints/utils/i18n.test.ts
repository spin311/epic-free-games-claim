import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { applyDocumentDirection, applyDocumentLanguage, formatLocale, isRtlLocale, SLOT, splitAtSlot, t, tPlural } from './i18n';

// The English catalog comes from the shared test setup (entrypoints/tests/setup.ts).
const englishGetMessage = fakeBrowser.i18n.getMessage;

function useCatalogLocale(locale: string) {
  vi.spyOn(fakeBrowser.i18n, 'getMessage').mockImplementation(((name: string, substitutions?: string | string[]) =>
    name === 'catalogLocale' ? locale : englishGetMessage(name, substitutions)) as typeof englishGetMessage);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('t', () => {
  it('returns a plain message', () => {
    expect(t('extActionTitle')).toBe('Free Game Claimer');
  });

  it('fills in a substitution', () => {
    expect(t('headerClaimedCount_other', '7')).toBe('7 games claimed');
  });
});

describe('tPlural', () => {
  it('uses the one form for a single item', () => {
    expect(tPlural('headerClaimedCount', 1)).toBe('1 game claimed');
  });

  it('uses the other form otherwise, zero included', () => {
    expect(tPlural('headerClaimedCount', 0)).toBe('0 games claimed');
    expect(tPlural('headerClaimedCount', 47)).toBe('47 games claimed');
  });

  // A browser in a language with no translation shows the English catalog.
  // Japanese rules file 1 under "other", which would read "1 games claimed".
  it('follows the plural rules of the catalog in use, not the browser language', () => {
    vi.spyOn(fakeBrowser.i18n, 'getUILanguage').mockReturnValue('ja');

    expect(tPlural('headerClaimedCount', 1)).toBe('1 game claimed');
  });

  it("follows a translation's own rules", () => {
    // French files 0 under "one".
    useCatalogLocale('fr');

    expect(tPlural('headerClaimedCount', 0)).toBe('0 game claimed');
  });

  it('uses Polish few and many forms', () => {
    useCatalogLocale('pl');
    vi.spyOn(fakeBrowser.i18n, 'getMessage').mockImplementation(((name: string, substitutions?: string | string[]) => {
      if (name === 'catalogLocale') return 'pl';
      if (name === 'headerClaimedCount_few') return `Odebrano ${substitutions} gry`;
      if (name === 'headerClaimedCount_many') return `Odebrano ${substitutions} gier`;
      return englishGetMessage(name, substitutions);
    }) as typeof englishGetMessage);

    expect(tPlural('headerClaimedCount', 2)).toBe('Odebrano 2 gry');
    expect(tPlural('headerClaimedCount', 5)).toBe('Odebrano 5 gier');
    expect(tPlural('headerClaimedCount', 22)).toBe('Odebrano 22 gry');
  });

  // 1 igra, 2 igri, 3 igre, 5 iger; 101 and 102 count as 1 and 2.
  it('uses Slovenian two and few forms', () => {
    vi.spyOn(fakeBrowser.i18n, 'getMessage').mockImplementation(((name: string, substitutions?: string | string[]) => {
      if (name === 'catalogLocale') return 'sl';
      if (name === 'headerClaimedCount_one') return `Prevzeta ${substitutions} igra`;
      if (name === 'headerClaimedCount_two') return `Prevzeti ${substitutions} igri`;
      if (name === 'headerClaimedCount_few') return `Prevzete ${substitutions} igre`;
      if (name === 'headerClaimedCount_other') return `Prevzetih ${substitutions} iger`;
      return englishGetMessage(name, substitutions);
    }) as typeof englishGetMessage);

    expect(tPlural('headerClaimedCount', 1)).toBe('Prevzeta 1 igra');
    expect(tPlural('headerClaimedCount', 2)).toBe('Prevzeti 2 igri');
    expect(tPlural('headerClaimedCount', 4)).toBe('Prevzete 4 igre');
    expect(tPlural('headerClaimedCount', 5)).toBe('Prevzetih 5 iger');
    expect(tPlural('headerClaimedCount', 102)).toBe('Prevzeti 102 igri');
  });

  it('falls back to other when a locale lacks a few or many form', () => {
    useCatalogLocale('en');

    expect(tPlural('headerClaimedCount', 2)).toBe('2 games claimed');
  });

  it('reads a region-specific catalog name such as pt_BR', () => {
    useCatalogLocale('pt_BR');

    expect(tPlural('headerClaimedCount', 1)).toBe('1 game claimed');
  });

  it('takes other substitutions in place of the count', () => {
    expect(tPlural('headerClaimedCount', 2, ['two'])).toBe('two games claimed');
  });
});

// Dates sit inside the catalogue's sentences, so they follow its language.
describe('formatLocale', () => {
  it("is the catalogue's language when the browser's language has no translation", () => {
    vi.spyOn(fakeBrowser.i18n, 'getUILanguage').mockReturnValue('de');

    expect(formatLocale()).toBe('en');
  });

  it("keeps the browser's region when it speaks the catalogue's language", () => {
    vi.spyOn(fakeBrowser.i18n, 'getUILanguage').mockReturnValue('en-GB');

    expect(formatLocale()).toBe('en-GB');
  });

  it('gives a region-specific catalogue as a BCP 47 tag', () => {
    vi.spyOn(fakeBrowser.i18n, 'getUILanguage').mockReturnValue('de');
    useCatalogLocale('pt_BR');

    expect(formatLocale()).toBe('pt-BR');
  });
});

describe('splitAtSlot', () => {
  it('splits a message around the element passed as SLOT', () => {
    expect(splitAtSlot(t('headerClaimedCount_other', SLOT))).toEqual(['', ' games claimed']);
  });

  it('puts the element last when a translation leaves its placeholder out', () => {
    expect(splitAtSlot('No placeholder here')).toEqual(['No placeholder here', '']);
  });
});

// Screen readers pick their voice, and browsers their CJK glyphs, from <html lang>.
describe('applyDocumentLanguage', () => {
  afterEach(() => {
    document.documentElement.lang = 'en';
  });

  it("sets the page's language to the served catalogue's, as a BCP 47 tag", () => {
    useCatalogLocale('zh_CN');
    applyDocumentLanguage(document);
    expect(document.documentElement.lang).toBe('zh-CN');
  });

  it('keeps a numeric region', () => {
    useCatalogLocale('es_419');
    applyDocumentLanguage(document);
    expect(document.documentElement.lang).toBe('es-419');
  });

  it('follows the catalogue, not the browser, when the language has no translation', () => {
    vi.spyOn(fakeBrowser.i18n, 'getUILanguage').mockReturnValue('de');
    applyDocumentLanguage(document);
    expect(document.documentElement.lang).toBe('en');
  });
});

describe('isRtlLocale', () => {
  it('is true for Arabic and Urdu', () => {
    expect(isRtlLocale('ar')).toBe(true);
    expect(isRtlLocale('ur')).toBe(true);
  });

  it('is false for a left-to-right language', () => {
    expect(isRtlLocale('en')).toBe(false);
    expect(isRtlLocale('de')).toBe(false);
  });

  it('reads a region-specific tag', () => {
    expect(isRtlLocale('ar-EG')).toBe(true);
  });
});

// A right-to-left catalogue mirrors the popup, so the layout has to follow it.
describe('applyDocumentDirection', () => {
  afterEach(() => {
    document.documentElement.dir = '';
  });

  it('mirrors the page for an RTL catalogue', () => {
    useCatalogLocale('ar');
    applyDocumentDirection(document);
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('keeps left to right for the English catalogue', () => {
    applyDocumentDirection(document);
    expect(document.documentElement.dir).toBe('ltr');
  });
});
