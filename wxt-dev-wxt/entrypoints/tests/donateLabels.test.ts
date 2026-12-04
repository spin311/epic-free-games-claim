// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const LOCALES_DIR = join(__dirname, '..', '..', 'public', '_locales');
const catalogs = Object.fromEntries(
  readdirSync(LOCALES_DIR).map((locale) => [
    locale,
    JSON.parse(readFileSync(join(LOCALES_DIR, locale, 'messages.json'), 'utf8')) as Record<string, { message: string }>,
  ]),
);
const DONATE_KEYS = ['sponsorPill', 'sponsorPillTooltip', 'sponsorCardButton', 'sponsorCardBody'];

describe('Donate labels', () => {
  it('says Donate in English', () => {
    expect(catalogs.en.sponsorPill.message).toBe('Donate');
    expect(catalogs.en.sponsorCardButton.message).toBe('Donate from $$2');
  });

  it.each(Object.keys(catalogs))('%s names no GitHub Sponsors button and has no milestone tooltip', (locale) => {
    expect(catalogs[locale].sponsorCardButtonTooltip).toBeUndefined();
    for (const key of DONATE_KEYS) {
      expect(catalogs[locale][key].message).not.toMatch(/github/i);
    }
  });

  it.each(Object.keys(catalogs))('%s header button uses the footer\'s word for donating', (locale) => {
    expect(catalogs[locale].sponsorPill.message).toBe(catalogs[locale].footerDonate.message);
  });
});
