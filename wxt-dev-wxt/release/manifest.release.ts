import { describe, expect, it } from 'vitest';
import { builtManifest, CHROME_BUILD, FIREFOX_BUILD } from './browsers';
import { blockingChanges, unacceptedChanges } from './manifestGuard';
import { chromeStorePackage, firefoxStorePackage } from './storePackages';

describe('the built manifests ask current users for nothing new', () => {
  it('Chrome, against the Chrome Web Store version', async () => {
    const store = await chromeStorePackage();
    const changes = unacceptedChanges(blockingChanges(store.manifest, builtManifest(CHROME_BUILD), 'chrome'));
    expect(changes.map((change) => change.message), `against ${store.version}`).toEqual([]);
  });

  it('Firefox, against the Firefox Add-ons version', async () => {
    const store = await firefoxStorePackage();
    const changes = unacceptedChanges(blockingChanges(store.manifest, builtManifest(FIREFOX_BUILD), 'firefox'));
    expect(changes.map((change) => change.message), `against ${store.version}`).toEqual([]);
  });
});
