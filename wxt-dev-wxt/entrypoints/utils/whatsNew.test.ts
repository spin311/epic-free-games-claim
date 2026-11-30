// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { getStorageItem } from '@/entrypoints/hooks/useStorage';
import {
  markWhatsNewSeen,
  shouldShowWhatsNew,
  WHATS_NEW_SEEN_KEY,
  WHATS_NEW_VERSION,
  whatsNewLines,
  whatsNewTitle,
} from './whatsNew';

describe('shouldShowWhatsNew', () => {
  it('shows the notes to a user whose storage predates them (updated, never saw any)', () => {
    expect(shouldShowWhatsNew(null)).toBe(true);
    expect(shouldShowWhatsNew(undefined)).toBe(true);
  });

  it('shows them again once a later release changes the notes', () => {
    expect(shouldShowWhatsNew('3.9')).toBe(true);
  });

  it('hides them once these notes were dismissed', () => {
    expect(shouldShowWhatsNew(WHATS_NEW_VERSION)).toBe(false);
  });

  it('counts anything unexpected in storage as not seen', () => {
    expect(shouldShowWhatsNew(4)).toBe(true);
    expect(shouldShowWhatsNew(true)).toBe(true);
  });
});

describe('markWhatsNewSeen', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('stores these notes as seen, which hides the card for good', async () => {
    await markWhatsNewSeen();

    const seen = await getStorageItem(WHATS_NEW_SEEN_KEY);
    expect(seen).toBe(WHATS_NEW_VERSION);
    expect(shouldShowWhatsNew(seen)).toBe(false);
  });
});

describe("what's new text", () => {
  const chrome = { isFirefox: false };
  const firefox = { isFirefox: true };

  it('names the release in the title', () => {
    expect(whatsNewTitle()).toBe(`What's new in ${WHATS_NEW_VERSION}`);
  });

  it('has one line per change, none of them empty', () => {
    for (const env of [chrome, firefox]) {
      const lines = whatsNewLines(env);
      expect(lines).toHaveLength(3);
      expect(lines.every((line) => line.trim().length > 0)).toBe(true);
    }
  });

  it('names the mobile switches exactly as the Epic settings show them', () => {
    const [, mobile] = whatsNewLines(chrome);
    expect(mobile).toContain('"Free Android games"');
    expect(mobile).toContain('"Free iPhone and iPad games (EU only)"');
  });

  it("tells Firefox users to turn the sales switch on: it stays off there until they grant Epic's store", () => {
    const [sales] = whatsNewLines(firefox);
    expect(sales).toContain('turn on "Limited-time 100%-off sales"');
  });

  it('says sales are claimed on Chrome, where the switch is already on', () => {
    const [sales] = whatsNewLines(chrome);
    expect(sales).toContain('100%-off sales');
    expect(sales).not.toContain('turn on');
  });

  it('explains the captcha help', () => {
    const [, , captcha] = whatsNewLines(chrome);
    expect(captcha).toContain('captcha');
  });
});
