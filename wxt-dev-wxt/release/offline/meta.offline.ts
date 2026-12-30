import { describe, expect, it, type TestContext } from 'vitest';
import { META_GAME, type MetaMode, metaStore } from './metaStore';
import { openWith, waitUntil } from './offlineChrome';

async function checkWith(test: TestContext, mode: MetaMode) {
  const store = metaStore(mode);
  const chrome = await openWith(test, store, 'metaCheck');
  await chrome.claimNow();
  await chrome.runEnd();
  await waitUntil('the list to be stored', async () => (await chrome.stored()).metaGames);
  return { store, chrome };
}

describe.concurrent('Meta Horizon+', () => {
  it('redeems the monthly game once and reads as signed in', async (test) => {
    const { store, chrome } = await checkWith(test, 'unredeemed');
    await waitUntil('the claim to be counted', async () => (await chrome.claims()).count === 1);
    expect(store.redeems).toBe(1);
    expect((await chrome.claims()).titles).toEqual([META_GAME.title]);
    expect((await chrome.stored()).metaLoggedIn).toBe(true);
    await chrome.tabClosed('www.meta.com');
  });

  it('claims nothing already redeemed, and reads as signed in', async (test) => {
    const { store, chrome } = await checkWith(test, 'redeemed');
    await waitUntil('the sign-in to be recorded', async () => (await chrome.stored()).metaLoggedIn === true);
    expect(store.redeems).toBe(0);
  });

  it('records no sign-in from a page without Redeem labels', async (test) => {
    const { store, chrome } = await checkWith(test, 'signedOut');
    await chrome.tabClosed('www.meta.com');
    expect(store.redeems).toBe(0);
    expect((await chrome.stored()).metaLoggedIn).toBeUndefined();
  });

  it('reads the sign-in from a visit of the user\'s own', async (test) => {
    const chrome = await openWith(test, metaStore('redeemed'), 'metaCheck');
    // The script is registered once the switch is on.
    await waitUntil('a visit to record the sign-in', async () => {
      const page = await chrome.context.newPage();
      await page.goto('https://www.meta.com/en-gb/experiences/meta-horizon-plus/');
      await page.waitForTimeout(3000);
      await page.close();
      return (await chrome.stored()).metaLoggedIn === true;
    });
  });
});
