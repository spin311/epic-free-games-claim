import { describe, expect, it, type TestContext } from 'vitest';
import { INDIEGALA_GAME, type IndieGalaMode, indieGalaStore } from './indieGalaStore';
import { openWith, waitUntil } from './offlineChrome';

async function claimWith(test: TestContext, mode: IndieGalaMode) {
  const store = indieGalaStore(mode);
  const chrome = await openWith(test, store, 'indieGalaCheck');
  await chrome.claimNow();
  await chrome.runEnd();
  await chrome.tabClosed('indiegala.com');
  return { store, chrome };
}

describe.concurrent('IndieGala', () => {
  it("claims a freebie with the page's CSRF token", async (test) => {
    const { store, chrome } = await claimWith(test, 'free');
    expect(store.claims).toEqual([{
      path: `/developers/ajax/add-to-library/${INDIEGALA_GAME.productId}/${INDIEGALA_GAME.slug}/freebies`,
      csrf: 'offline-csrf',
    }]);
    expect((await chrome.stored()).indieGalaClaimed).toEqual([INDIEGALA_GAME.slug]);
    await waitUntil('the claim to be counted', async () => (await chrome.claims()).count === 1);
    expect((await chrome.claims()).titles).toEqual([INDIEGALA_GAME.title]);
  });

  it('lists the freebies without the account once it is known to be signed in', async (test) => {
    const { store, chrome } = await claimWith(test, 'alreadyInLibrary');
    expect((await chrome.stored()).indieGalaLoggedIn).toBe(true);
    const before = store.listedWithSession.length;

    await chrome.claimNow();
    await chrome.runEnd();
    expect(store.listedWithSession.slice(before)).toEqual([false]);

    // Signed out, the page is asked with the account again: only its header shows a new sign-in.
    await chrome.store({ indieGalaLoggedIn: false });
    await chrome.claimNow();
    await chrome.runEnd();
    expect(store.listedWithSession.slice(before)).toEqual([false, true]);
  });

  it('records a freebie already in the library without counting it', async (test) => {
    const { store, chrome } = await claimWith(test, 'alreadyInLibrary');
    expect(store.claims).toHaveLength(1);
    expect((await chrome.stored()).indieGalaClaimed).toEqual([INDIEGALA_GAME.slug]);
    expect((await chrome.claims()).count).toBe(0);
  });

  it('keeps a freebie for later when the session has ended', async (test) => {
    const { store, chrome } = await claimWith(test, 'signedOutAtClaim');
    const stored = await chrome.stored();
    expect(store.claims).toHaveLength(1);
    expect(stored.indieGalaLoggedIn).toBe(false);
    expect(stored.indieGalaClaimed ?? []).toEqual([]);
    expect(stored.indieGalaClaimAttempts).toEqual({});
  });

  it('sends nothing when the page lacks the token', async (test) => {
    const { store, chrome } = await claimWith(test, 'changedPage');
    expect(store.claims).toEqual([]);
    expect((await chrome.stored()).indieGalaClaimed ?? []).toEqual([]);
  });
});
