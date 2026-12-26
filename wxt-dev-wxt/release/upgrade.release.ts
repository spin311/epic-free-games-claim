// The update current users get: the store's version with a long-time user's data, then this build over it.
// Firefox only: it runs a real update (onInstalled "update") when a temporary add-on is installed again,
// and Chrome's automation can't. The update code is the same for both.
import { describe, expect, it } from 'vitest';
import { shouldRecheckEpicClaims } from '@/entrypoints/utils/epicGames.ts';
import {
  backgroundCrashes,
  builtManifest,
  FIREFOX_BUILD,
  firefoxExtensionErrors,
  firefoxStorage,
  openFirefoxExtensionPage,
  setFirefoxStorage,
  settledStorage,
  startFirefox,
} from './browsers';
import { firefoxStorePackage } from './storePackages';
import { longTimeUserState } from './userState';

// Keys an update or the popup's opening may rewrite, and why. Any other stored key must come through the
// update exactly as it was. Add one here only when the new version means to change it, and migrate it.
const MAY_CHANGE_ON_UPDATE: Record<string, string> = {
  activityLog: 'the update adds its line',
  loginRecheckAt: 'the popup stamps it each time it opens',
  epicClaimed: "4.3.4 checks Firefox's claimed marks again (shouldRecheckEpicClaims)",
  badgeSeenCounter: 'the popup marks the claims on the badge seen when it opens',
};

const UPDATE_LOG_TIMEOUT_MS = 20_000;

describe('updating from the store version', () => {
  it("keeps everything a long-time user stored, and the popup shows it", async () => {
    const store = await firefoxStorePackage();
    const builtVersion = String(builtManifest(FIREFOX_BUILD).version);
    const driver = await startFirefox();
    try {
      await driver.installAddon(store.file, true);
      await openFirefoxExtensionPage(driver, 'popup.html');
      // Lets the store version's install steps (its first game listing) finish before the user's data goes in.
      await settledStorage(() => firefoxStorage(driver));
      await setFirefoxStorage(driver, longTimeUserState(new Date()), ['firstClaimAt']);
      const before = await settledStorage(() => firefoxStorage(driver));

      const updatedAt = Date.now();
      await driver.installAddon(FIREFOX_BUILD, true);
      await openFirefoxExtensionPage(driver, 'popup.html');
      const updateLine = `updated from ${store.version} to ${builtVersion}`;
      await driver.wait(async () => {
        const { activityLog } = await firefoxStorage(driver, ['activityLog']);
        return JSON.stringify(activityLog ?? []).includes(updateLine);
      }, UPDATE_LOG_TIMEOUT_MS, `no "${updateLine}" in the activity log`);
      const after = await settledStorage(() => firefoxStorage(driver));

      const changed = Object.keys(before)
        .filter((key) => !(key in MAY_CHANGE_ON_UPDATE))
        .filter((key) => JSON.stringify(after[key]) !== JSON.stringify(before[key]))
        .map((key) => `${key}: ${JSON.stringify(before[key])} became ${JSON.stringify(after[key])}`);
      expect(changed, `updating ${store.version} to ${builtVersion}`).toEqual([]);

      if (shouldRecheckEpicClaims(store.version, true)) expect(after.epicClaimed).toEqual([]);

      // The stored tab and game list, read by the new popup.
      expect(await driver.executeScript('return document.body.innerText')).toContain('Release Check Game');
      expect(await firefoxExtensionErrors(driver, updatedAt)).toEqual([]);
      expect(backgroundCrashes(after.activityLog)).toEqual([]);
    } finally {
      await driver.quit();
    }
  });
});
