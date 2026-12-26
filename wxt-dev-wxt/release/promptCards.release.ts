import type { WebElement } from 'selenium-webdriver';
import type firefox from 'selenium-webdriver/firefox.js';
import { describe, expect, it } from 'vitest';
import { WHATS_NEW_VERSION } from '../entrypoints/utils/whatsNew';
import { FIREFOX_BUILD, firefoxStorage, openFirefoxExtensionPage, startFirefox } from './browsers';

const DAY_MS = 24 * 60 * 60 * 1000;

function store(driver: firefox.Driver, values: object): Promise<void> {
  return driver.executeAsyncScript('const done = arguments[1]; browser.storage.local.set(arguments[0]).then(() => done(null));', values);
}

// The cards and the header's Donate button, once the popup has read which to show.
async function reopenPopup(driver: firefox.Driver): Promise<string[]> {
  await driver.navigate().refresh();
  await driver.wait(async () => (await driver.findElements({ css: '.tabs button' })).length > 0, 10_000);
  await driver.sleep(700);
  const shown: WebElement[] = await driver.findElements({ css: '.prompt-card, .sponsor-button' });
  return Promise.all(shown.map((element) => element.getAttribute('class').then(String)));
}

// Firefox, because an unpacked Chrome build has no store page to review on.
describe('the review and donation cards', () => {
  it('a review card nobody answers makes way for the donation card, and waits after its answer', { timeout: 60_000 }, async () => {
    const driver = await startFirefox();
    try {
      await driver.installAddon(FIREFOX_BUILD, true);
      await openFirefoxExtensionPage(driver, 'popup.html');
      await driver.wait(async () => 'welcomePending' in await firefoxStorage(driver, ['welcomePending']), 10_000);
      await store(driver, { welcomePending: false, whatsNewSeen: WHATS_NEW_VERSION, counter: 12 });

      expect(await reopenPopup(driver)).toEqual(['prompt-card']);
      expect((await firefoxStorage(driver, ['promptFirstShown'])).promptFirstShown).toEqual({ review: expect.any(Number) });

      await store(driver, { promptFirstShown: { review: Date.now() - 4 * DAY_MS } });
      expect(await reopenPopup(driver)).toEqual(['prompt-card sponsor-card']);

      await driver.findElement({ css: '.sponsor-card .btn-quiet' }).click();
      await driver.wait(async () => 'sponsorPrompt' in await firefoxStorage(driver, ['sponsorPrompt']), 5_000);
      expect(await firefoxStorage(driver, ['sponsorPrompt', 'sponsorPromptAnsweredAt']))
        .toEqual({ sponsorPrompt: 'dismissed', sponsorPromptAnsweredAt: expect.any(Number) });
      expect(await reopenPopup(driver)).toEqual(['sponsor-button']);
    } finally {
      await driver.quit();
    }
  });
});
