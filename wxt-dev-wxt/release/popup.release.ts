import { describe, expect, it } from 'vitest';
import { By } from 'selenium-webdriver';
import {
  backgroundCrashes,
  FIREFOX_BUILD,
  firefoxExtensionErrors,
  firefoxStorage,
  openFirefoxExtensionPage,
  POPUP_WIDTH,
  startChrome,
  startFirefox,
} from './browsers';

const TABS = ['Free Games', 'Settings'];
// The popup's width is fixed; anything wider than it is cut off in the real toolbar popup.
const OVERFLOW_SCRIPT = 'return document.body.scrollWidth - document.body.clientWidth';
const INSTALL_SETTLE_MS = 3000;

describe('a fresh install opens the popup without errors', () => {
  it('in Chrome', async () => {
    const { context, worker, extensionId } = await startChrome();
    try {
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(String(error)));
      // A store image that doesn't load says nothing about the extension.
      page.on('console', (message) => {
        if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text());
      });
      await page.setViewportSize({ width: POPUP_WIDTH, height: 600 });
      await page.waitForTimeout(INSTALL_SETTLE_MS);
      await page.goto(`chrome-extension://${extensionId}/popup.html`);
      for (const tab of TABS) {
        await page.getByText(tab, { exact: true }).first().click();
        await page.waitForTimeout(500);
        expect((await page.locator('#root').innerText()).trim(), `${tab} tab`).not.toBe('');
      }
      expect(await page.evaluate(() => document.body.scrollWidth - document.body.clientWidth)).toBeLessThanOrEqual(1);
      const { activityLog } = await worker.evaluate('chrome.storage.local.get("activityLog")') as { activityLog?: unknown };
      expect(errors).toEqual([]);
      expect(backgroundCrashes(activityLog)).toEqual([]);
    } finally {
      await context.close();
    }
  });

  it('in Firefox', async () => {
    const driver = await startFirefox();
    try {
      const startedAt = Date.now();
      await driver.installAddon(FIREFOX_BUILD, true);
      await driver.sleep(INSTALL_SETTLE_MS);
      await openFirefoxExtensionPage(driver, 'popup.html');
      for (const tab of TABS) {
        await driver.findElement(By.xpath(`//*[normalize-space(text())='${tab}']`)).click();
        await driver.sleep(500);
        expect((await driver.findElement(By.id('root')).getText()).trim(), `${tab} tab`).not.toBe('');
      }
      expect(await driver.executeScript(OVERFLOW_SCRIPT)).toBeLessThanOrEqual(1);
      const { activityLog } = await firefoxStorage(driver, ['activityLog']);
      expect(await firefoxExtensionErrors(driver, startedAt)).toEqual([]);
      expect(backgroundCrashes(activityLog)).toEqual([]);
    } finally {
      await driver.quit();
    }
  });
});
