import { describe, expect, it, type TestContext } from 'vitest';
import { openWith, waitUntil } from './offlineChrome';
import { STEAM_GAME, type SteamMode, steamStore } from './steamStore';

async function claimWith(test: TestContext, mode: SteamMode) {
  const store = steamStore(mode);
  const chrome = await openWith(test, store, 'steamCheck');
  await chrome.claimNow();
  await chrome.runEnd();
  await chrome.tabClosed('store.steampowered.com');
  return { store, chrome };
}

describe.concurrent('Steam', () => {
  it("sends Steam's own free-license form", async (test) => {
    const { store, chrome } = await claimWith(test, 'free');
    expect(store.licenses.map(({ path }) => path)).toEqual([`/freelicense/addfreelicense/${STEAM_GAME.subId}`]);
    expect(new URLSearchParams(store.licenses[0].body).get('sessionid')).toBe('offline-session');
    await waitUntil('the claim to be counted', async () => (await chrome.claims()).count === 1);
    expect((await chrome.claims()).titles).toEqual([STEAM_GAME.title]);
  });

  it('sends nothing when the button leads to the cart', async (test) => {
    const { store, chrome } = await claimWith(test, 'paidForm');
    expect(store.licenses).toEqual([]);
    expect(store.cartPosts).toEqual([]);
    expect((await chrome.stored()).steamClaimHealth.lastError.problem).toBe('changed');
    expect((await chrome.claims()).count).toBe(0);
  });

  it('claims nothing once the -100% offer is gone', async (test) => {
    const { store, chrome } = await claimWith(test, 'offerGone');
    expect(store.gamePageViews).toBeGreaterThan(0);
    expect(store.licenses).toEqual([]);
    expect(store.cartPosts).toEqual([]);
    expect((await chrome.claims()).count).toBe(0);
  });

  it('claims nothing signed out, and says so', async (test) => {
    const { store, chrome } = await claimWith(test, 'signedOut');
    expect(store.licenses).toEqual([]);
    expect((await chrome.stored()).steamLoggedIn).toBe(false);
    expect((await chrome.claims()).count).toBe(0);
  });

  it('opens no claim tab for an owned game', async (test) => {
    const { store, chrome } = await claimWith(test, 'owned');
    expect(store.gamePageViews).toBe(0);
    expect((await chrome.stored()).steamGames).toMatchObject([{ title: STEAM_GAME.title, claimed: true }]);
  });

  it('sends Steam nothing while its switch is off', async (test) => {
    const store = steamStore('free');
    const chrome = await openWith(test, store, 'steamCheck', { steamCheck: false });
    await chrome.claimNow();
    await chrome.runEnd();
    await chrome.scheduledCheck();
    await chrome.runEnd();
    expect(store.requests).toEqual([]);
  });

  it('asks a Steam that refuses once, not on every scheduled check, and opens no tab', async (test) => {
    const store = steamStore('refused');
    const chrome = await openWith(test, store, 'steamCheck');
    await chrome.scheduledCheck();
    await chrome.runEnd();
    await chrome.scheduledCheck();
    await chrome.runEnd();
    expect(store.requests).toEqual(['/search/']);
    expect((await chrome.stored()).steamHealth.lastError.problem).toBe('network');
    await chrome.claimNow();
    await chrome.runEnd();
    expect(store.requests).toEqual(['/search/', '/search/']);
  });
});
