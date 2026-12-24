import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHROME_BUILD, POPUP_WIDTH, startChrome } from './browsers';

const LANGUAGES = readdirSync(join(CHROME_BUILD, '_locales'));
const HOUR_MS = 3600_000;

// Chromium on macOS takes its language from the system, so the catalog is put in English's place instead.
function buildIn(language: string): string {
  const dir = mkdtempSync(join(tmpdir(), `popup-${language}-`));
  cpSync(CHROME_BUILD, dir, { recursive: true });
  if (language !== 'en') cpSync(join(CHROME_BUILD, '_locales', language), join(dir, '_locales', 'en'), { recursive: true });
  return dir;
}

// What fills the popup most: games, a store signed out, a warning on another, and a finished check.
function busyPopup() {
  const at = (ms: number) => new Date(Date.now() + ms).toISOString();
  const game = (platform: string, title: string, start: number, end: number) => (
    { platform, title, link: `https://example.test/${encodeURIComponent(title)}`, img: '', description: 'About the game.', startDate: at(start), endDate: at(end) });
  return {
    welcomePending: false, active: true, claimFrequency: 'daily', lastOpened: at(-HOUR_MS), lastCheckAt: at(-HOUR_MS), counter: 12,
    epicCheck: true, steamCheck: true, showFutureGames: true, epicLoggedIn: false, steamLoggedIn: true,
    epicGames: [game('Epic Games', 'A Fairly Long Game Title: Definitive Edition', -HOUR_MS, 90 * HOUR_MS)],
    futureGames: [game('Epic Games', 'Mystery Game', 90 * HOUR_MS, 200 * HOUR_MS)],
    steamGames: [game('Steam', 'Another Game', -HOUR_MS, 48 * HOUR_MS)],
    steamClaimHealth: { lastError: { at: at(-HOUR_MS), since: at(-HOUR_MS), problem: 'changed' } },
  };
}

describe.concurrent('the popup in every language', () => {
  it.each(LANGUAGES)('opens and fits in %s', { timeout: 60_000 }, async (language) => {
    const build = buildIn(language);
    const { context, extensionId } = await startChrome(build);
    try {
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(String(error)));
      await page.setViewportSize({ width: POPUP_WIDTH, height: 600 });
      await page.goto(`chrome-extension://${extensionId}/popup.html`);
      await page.evaluate((stored) => (globalThis as unknown as { chrome: { storage: { local: { set(values: object): Promise<void> } } } }).chrome.storage.local.set(stored), busyPopup());
      await page.reload();
      const tabs = page.locator('.tabs button');
      await tabs.first().waitFor();
      expect(await tabs.count()).toBe(3);
      for (let index = 0; index < 3; index++) {
        await tabs.nth(index).click();
        await page.waitForTimeout(500);
        const text = await page.locator('#root').innerText();
        expect(text.trim(), `tab ${index + 1}`).not.toBe('');
        expect(text, `tab ${index + 1}`).not.toMatch(/undefined|NaN|__MSG_|\$\d|\{\w+\}/);
        const cutOff = await page.evaluate((width) => Array.from(document.querySelectorAll<HTMLElement>('#root *'))
          .filter((element) => element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && element.getClientRects().length > 0)
          .filter((element) => { const { left, right } = element.getBoundingClientRect(); return left < -1 || right > width + 1; })
          .map((element) => `${element.className || element.tagName}: ${element.textContent?.trim().slice(0, 60)}`), POPUP_WIDTH);
        expect(cutOff, `tab ${index + 1}`).toEqual([]);
      }
      await tabs.first().click();
      await page.locator('#fab-assets ~ .info-tip button').focus();
      const tip = await page.locator('#fab-assets ~ .info-tip .info-tip__text').boundingBox();
      expect(tip && tip.x >= 0 && tip.x + tip.width <= POPUP_WIDTH, 'the Fab tip fits').toBe(true);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
      rmSync(build, { recursive: true, force: true });
    }
  });
});
