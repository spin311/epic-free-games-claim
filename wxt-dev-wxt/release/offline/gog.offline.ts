import { describe, expect, it, type TestContext } from 'vitest';
import { GOG_GAME, type GogMode, gogStore } from './gogStore';
import { openWith, waitUntil } from './offlineChrome';

async function claimWith(test: TestContext, mode: GogMode) {
  const store = gogStore(mode);
  const chrome = await openWith(test, store, 'gogCheck');
  await chrome.claimNow();
  await chrome.runEnd();
  await chrome.tabClosed('www.gog.com');
  return { store, chrome };
}

describe.concurrent('GOG', () => {
  it('claims the giveaway once', async (test) => {
    const { store, chrome } = await claimWith(test, 'free');
    expect(store.claims).toBe(1);
    await waitUntil('the claim to be counted', async () => (await chrome.claims()).count === 1);
    expect((await chrome.claims()).titles).toEqual([GOG_GAME.title]);

    await chrome.claimNow();
    await chrome.runEnd();
    expect(store.claims).toBe(1);
  });

  async function expectNoClaim(test: TestContext, mode: GogMode) {
    const { store, chrome } = await claimWith(test, mode);
    expect(store.claims).toBe(0);
    expect((await chrome.stored()).gogLoggedIn).toBe(mode !== 'signedOut');
    expect((await chrome.claims()).count).toBe(0);
  }

  it('claims nothing without a giveaway', (test) => expectNoClaim(test, 'noGiveaway'));
  it('claims nothing signed out, and says so', (test) => expectNoClaim(test, 'signedOut'));
  it('claims nothing already owned', (test) => expectNoClaim(test, 'owned'));
});
