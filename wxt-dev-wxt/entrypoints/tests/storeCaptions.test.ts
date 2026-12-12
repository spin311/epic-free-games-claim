// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Checks the store-screenshot captions in store-assets/source/i18n against the
// pages they translate, so a translation's pull request is checked without
// rendering the images (store-assets/README.md, "Localized screenshots").

type Captions = Record<string, { h: string; s: string; c: string[] }>;
type LocaleConfig = { tag: string; skip?: string[] };
type LocalesFile = { locales: Record<string, LocaleConfig>; copies?: Record<string, string> };

const SOURCE_DIR = fileURLToPath(new URL('../../../store-assets/source', import.meta.url));
const I18N_DIR = join(SOURCE_DIR, 'i18n');
const EXTENSION_LOCALES_DIR = fileURLToPath(new URL('../../public/_locales', import.meta.url));
const EM_DASH = '—';

const config = JSON.parse(readFileSync(join(I18N_DIR, 'locales.json'), 'utf-8')) as LocalesFile;
const pages = readdirSync(SOURCE_DIR)
  .filter((file) => /^screenshot-.*\.html$/.test(file))
  .map((file) => file.replace(/\.html$/, ''))
  .sort();
const pageHtml = (page: string) => readFileSync(join(SOURCE_DIR, `${page}.html`), 'utf-8');
const calloutCount = (page: string) => pageHtml(page).match(/class="callout"/g)?.length ?? 0;
const englishHeadline = (page: string) => pageHtml(page).match(/<h1>([\s\S]*?)<\/h1>/)?.[1].trim();
const captionFiles = readdirSync(I18N_DIR).filter((file) => file.endsWith('.json') && file !== 'locales.json');

describe('store-assets/source/i18n/locales.json', () => {
  it('has a captions file for every locale, and lists every captions file', () => {
    expect(captionFiles.map((file) => file.replace(/\.json$/, '')).sort()).toEqual(Object.keys(config.locales).sort());
  });

  it('copies only from listed locales', () => {
    expect(Object.values(config.copies ?? {}).filter((from) => !(from in config.locales))).toEqual([]);
  });

  // The screenshots show the popup in the locale's language: its catalog has to exist.
  it('has an extension catalog for every locale and copy', () => {
    const names = [...Object.keys(config.locales), ...Object.keys(config.copies ?? {})];
    expect(names.filter((name) => !existsSync(join(EXTENSION_LOCALES_DIR, name, 'messages.json')))).toEqual([]);
  });
});

describe.each(Object.entries(config.locales))('store captions %s', (locale, { tag, skip = [] }) => {
  const captions = JSON.parse(readFileSync(join(I18N_DIR, `${locale}.json`), 'utf-8')) as Captions;
  const shown = pages.filter((page) => !skip.includes(page));

  it('has a valid Chrome language tag', () => {
    expect(() => Intl.getCanonicalLocales(tag)).not.toThrow();
  });

  it('skips only real screenshots', () => {
    expect(skip.filter((page) => !pages.includes(page))).toEqual([]);
  });

  it('has captions for exactly the screenshots it shows', () => {
    expect(Object.keys(captions).sort()).toEqual(shown);
  });

  it('has a headline, a subline and one label per callout on every screenshot', () => {
    const wrong = shown.filter((page) => {
      const { h, s, c } = captions[page] ?? {};
      return !h?.trim() || !s?.trim() || !Array.isArray(c) || c.length !== calloutCount(page) || c.some((label) => !label?.trim());
    });
    expect(wrong).toEqual([]);
  });

  it('translates every headline', () => {
    expect(shown.filter((page) => captions[page]?.h === englishHeadline(page))).toEqual([]);
  });

  it('uses no em dash', () => {
    expect(shown.filter((page) => JSON.stringify(captions[page]).includes(EM_DASH))).toEqual([]);
  });
});
