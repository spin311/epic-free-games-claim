// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { missingApis, usedApis } from './buildAssets.mjs';
import { LANGUAGES, sharedStringsXml, toAndroidText } from './sharedStrings.mjs';

const SCRIPT = 'const a=globalThis.browser?.runtime?.id?globalThis.browser:globalThis.chrome,G=a;G.runtime.sendMessage({});G.i18n.getMessage("x");a.tabs?.create({})';

describe('usedApis', () => {
  it('finds the extension APIs a minified script reaches, through its aliases too', () => {
    expect(usedApis(SCRIPT)).toEqual(['i18n.getMessage', 'runtime.sendMessage', 'tabs.create']);
  });

  it('names the ones the app does not offer', () => {
    expect(missingApis(SCRIPT, ['i18n.getMessage', 'runtime.sendMessage'])).toEqual(['tabs.create']);
  });

  it('fails when it cannot tell where the APIs come from', () => {
    expect(() => usedApis('chrome.tabs.create({})')).toThrow();
  });
});

describe('toAndroidText', () => {
  it('turns placeholders into positions and escapes what Android reads specially', () => {
    expect(toAndroidText({ message: "$A$ of $B$: 100% \"it's\" $$5", placeholders: { a: { content: '$2' }, b: { content: '$1' } } }))
      .toBe('%2$s of %1$s: 100%% \\"it\\\'s\\" $5');
    expect(toAndroidText({ message: '100%-off <b> & sales' })).toBe('100%-off &lt;b&gt; &amp; sales');
  });
});

describe('sharedStringsXml', () => {
  it.each(Object.keys(LANGUAGES))('has every shared text in %s', (language) => {
    const catalog = JSON.parse(readFileSync(new URL(`../public/_locales/${language}/messages.json`, import.meta.url), 'utf8'));
    const xml = sharedStringsXml(catalog, language);
    expect(xml).toContain('<string name="claim"');
    expect(xml).toContain(`>${language}</string>`);
  });
});
