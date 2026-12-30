import { describe, expect, it, type TestContext } from 'vitest';
import { EPIC_ACCOUNTS, EPIC_GAME, type EpicMode, epicStore } from './epicStore';
import { openWith, waitUntil } from './offlineChrome';

// A paid order is held for epic.content.ts's CHECKOUT_TIMEOUT_MS (120 s) before the claim gives up.
const PAID_ORDER_TIMEOUT_MS = 170_000;
const EPIC_KEY = `p/${EPIC_GAME.slug}`;

async function claimWith(test: TestContext, mode: EpicMode, settings: Record<string, unknown> = {}) {
  const store = epicStore(mode);
  const chrome = await openWith(test, store, 'epicCheck', settings);
  await chrome.claimNow();
  const waitForWarning = (problem: string) =>
    waitUntil(`the "${problem}" warning`, async () => (await chrome.stored()).epicClaimHealth?.lastError?.problem === problem);
  return { store, chrome, waitForWarning };
}

describe.concurrent('Epic', () => {
  it('orders a free game once and records it', async (test) => {
    const { store, chrome } = await claimWith(test, 'free');
    const stored = await chrome.runEnd();
    expect(store.orders).toEqual(['Add to library']);
    expect(stored.epicClaimed).toEqual([EPIC_KEY]);
    expect(await chrome.claims()).toEqual({ count: 1, titles: [EPIC_GAME.title] });

    await chrome.claimNow();
    await chrome.runEnd();
    expect(store.orders).toHaveLength(1);
  });

  it('checks the same giveaway in the second library after a store sign-out', async (test) => {
    const first = epicStore('free'), second = epicStore('free');
    let active = first;
    const chrome = await openWith(test, { hosts: first.hosts, answer: (request) => active.answer(request) }, 'epicCheck');
    await chrome.claimNow();
    await chrome.runEnd();
    expect(first.orders).toHaveLength(1);
    const page = await chrome.context.newPage();
    active = epicStore('signedOut');
    await page.goto('https://store.epicgames.com/en-US/');
    await waitUntil('the signed-out header', async () => (await chrome.stored()).epicLoggedIn === false);
    active = second;
    await page.reload();
    await waitUntil('the second signed-in header', async () => (await chrome.stored()).epicLoggedIn === true);

    await chrome.claimNow();
    await chrome.runEnd();
    await chrome.claimNow();
    await chrome.runEnd();
    expect(first.orders).toHaveLength(1);
    expect(second.orders).toHaveLength(1);
    expect(await chrome.claims()).toEqual({ count: 2, titles: [EPIC_GAME.title] });
  });

  it("orders in a language only the checkout's own messages name, EU consent included", async (test) => {
    const { store, chrome } = await claimWith(test, 'translated');
    const stored = await chrome.runEnd(PAID_ORDER_TIMEOUT_MS);
    expect(store.orders).toEqual(['Jag godkänner']);
    expect(stored.epicClaimed).toEqual([EPIC_KEY]);
    expect((await chrome.claims()).count).toBe(1);
  });

  it('never places a paid order', async (test) => {
    const { store, chrome } = await claimWith(test, 'paid');
    const stored = await chrome.runEnd(PAID_ORDER_TIMEOUT_MS);
    expect(store.orders).toEqual([]);
    expect(stored.epicClaimed ?? []).toEqual([]);
    expect(stored.epicClaimHealth.lastError.problem).toBe('notFree');
    expect((await chrome.claims()).count).toBe(0);
  });

  it('stops when the order asks for payment after "Add to library"', async (test) => {
    const { store, chrome } = await claimWith(test, 'repriced');
    const stored = await chrome.runEnd();
    expect(store.orders).toEqual([]);
    expect(stored.epicClaimHealth.lastError.problem).toBe('changed');
    expect((await chrome.claims()).count).toBe(0);
  });

  it("ends the claim with its own warning when Epic allows the account no more free games", async (test) => {
    const { store, chrome } = await claimWith(test, 'limit');
    const stored = await chrome.runEnd();
    expect(store.orders).toEqual([]);
    expect(stored.epicClaimHealth.lastError).toMatchObject({ problem: 'unfinished', detailKey: 'healthEpicFreeGameLimit' });
    expect(stored.epicClaimed ?? []).toEqual([]);
  });

  it('leaves a captcha to the user and finishes the claim after it', async (test) => {
    const { store, chrome, waitForWarning } = await claimWith(test, 'captcha');
    await waitForWarning('captcha');
    expect(await chrome.storeTab(EPIC_GAME.slug)?.title()).toContain('⚠');
    expect(store.orders).toEqual([]);

    store.solveCaptcha();
    const stored = await chrome.runEnd();
    expect(store.orders).toHaveLength(1);
    expect(stored.epicClaimed).toEqual([EPIC_KEY]);
  });

  it("goes on with the claim after Cloudflare's check", async (test) => {
    const { store, chrome, waitForWarning } = await claimWith(test, 'securityCheck');
    await waitForWarning('action');
    expect(store.orders).toEqual([]);

    store.passSecurityCheck();
    await chrome.storeTab(EPIC_GAME.slug)?.reload();
    await chrome.runEnd();
    expect(store.orders).toHaveLength(1);
  });

  it('orders nothing signed out, and says so', async (test) => {
    const { store, chrome } = await claimWith(test, 'signedOut');
    const stored = await chrome.runEnd();
    expect(store.orders).toEqual([]);
    expect(stored.epicLoggedIn).toBe(false);
    expect(stored.epicClaimed ?? []).toEqual([]);
  });

  it('signs in with the remembered account and claims, in the same run', async (test) => {
    const { store, chrome } = await claimWith(test, 'oneAccount', { epicAccountSelect: true });
    const stored = await chrome.runEnd();
    expect(store.signIns).toEqual([EPIC_ACCOUNTS[0]]);
    expect(store.orders).toEqual(['Add to library']);
    expect(stored.epicClaimed).toEqual([EPIC_KEY]);
    expect(chrome.storeTab('www.epicgames.com/id/')).toBeUndefined();
  });

  it('signs in with nothing while the setting is off', async (test) => {
    const { store, chrome } = await claimWith(test, 'oneAccount');
    await chrome.runEnd();
    expect(store.signIns).toEqual([]);
    expect(store.orders).toEqual([]);
  });

  it('picks none of two accounts until the user chose one, then that one', async (test) => {
    const { store, chrome } = await claimWith(test, 'twoAccounts', { epicAccountSelect: true });
    await chrome.runEnd();
    expect(store.signIns).toEqual([]);

    await chrome.store({ epicChosenAccount: EPIC_ACCOUNTS[1] });
    await chrome.claimNow();
    await chrome.runEnd();
    expect(store.signIns).toEqual([EPIC_ACCOUNTS[1]]);
    expect(store.orders).toHaveLength(1);
  });

  it('counts nothing for a game already in the library', async (test) => {
    const { store, chrome } = await claimWith(test, 'owned');
    const stored = await chrome.runEnd();
    expect(store.orders).toEqual([]);
    expect(stored.epicClaimed).toEqual([EPIC_KEY]);
    expect((await chrome.claims()).count).toBe(0);
  });
});
