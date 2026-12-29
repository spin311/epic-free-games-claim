// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type Catalog, fakeGetMessage } from '@/entrypoints/tests/fakeI18n.ts';
import { fillMarkers, toSafariCatalog } from '@/entrypoints/utils/safariCatalog.ts';

const LOCALES = join(__dirname, '../../public/_locales');
const VALUES = ['first', '$2', '{1}'];

describe('Safari catalogs', () => {
  it.each(readdirSync(LOCALES))('read as in the other browsers (%s)', (locale) => {
    const json = readFileSync(join(LOCALES, locale, 'messages.json'), 'utf8');
    const original = JSON.parse(json) as Catalog;
    const getMessage = fakeGetMessage(original);
    const safari = JSON.parse(toSafariCatalog(json)) as Catalog;

    expect(Object.keys(safari)).toEqual(Object.keys(original));
    for (const key of Object.keys(original)) {
      expect(safari[key].message, key).not.toMatch(/\$[^}]/);
      expect(fillMarkers(safari[key].message, VALUES), key).toBe(getMessage(key, VALUES));
    }
  });
});
