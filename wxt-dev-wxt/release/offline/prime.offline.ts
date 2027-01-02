import { describe, expect, it, type TestContext } from 'vitest';
import { openWith, type Stored, waitUntil } from './offlineChrome';
import { PRIME_OFFERS, type PrimeMode, primeStore } from './primeStore';
import { gogRedeemStore, legacyRedeemStore, microsoftRedeemStore } from './redeemStores';
import type { FakeStore } from './storeServer';

const { amazon, epic, gog, microsoft, legacy } = PRIME_OFFERS;
const EMAIL = 'player@example.com';
// Longer than the claim script takes to see that its page changed, and to close a tab.
const TAB_SETTLE_MS = 2_000;

// The claims page can stand in for a broken API lookup, so the lookup's own result is checked too.
async function run(test: TestContext, stores: FakeStore[], settings: Stored = {}, lookupProblem?: string) {
  const chrome = await openWith(test, stores, 'primeGamingCheck', settings);
  await chrome.claimNow();
  const { primeGamingHealth } = await chrome.runEnd();
  expect(primeGamingHealth?.lastError?.problem).toBe(lookupProblem);
  return chrome;
}

type Chrome = Awaited<ReturnType<typeof run>>;

const claimed = async (chrome: Chrome) => ((await chrome.stored()).claimHistory ?? [])
  .map(({ title, store }: { title: string; store?: string }) => `${title} (${store})`).sort();

async function expectClaimed(chrome: Chrome, expected: string[]) {
  await waitUntil('the claims to be counted', async () => (await chrome.claims()).count === expected.length);
  expect(await claimed(chrome)).toEqual(expected);
}

const pendingCodes = async (chrome: Chrome) => ((await chrome.stored()).pendingRedemptions ?? [])
  .map(({ code, platform, title }: Record<string, string>) => ({ code, platform, title }));

describe.concurrent('Prime Gaming', () => {
  it('claims into the Amazon and Epic libraries once', async (test) => {
    const luna = primeStore(['amazon', 'epic']);
    const chrome = await run(test, [luna], { primeGamingClaimEpic: true });
    await expectClaimed(chrome, [`${amazon.title} (Amazon Games App)`, `${epic.title} (Epic Games Store)`]);
    await chrome.tabClosed('luna.amazon.com');
    expect(await chrome.stored()).toMatchObject({ primeGamingLoggedIn: true, primeGamingHasPrime: true });
    const { lastOkAt, lastError } = (await chrome.stored()).primeGamingClaimHealth;
    expect({ hasOk: !!lastOkAt, lastError }).toEqual({ hasOk: true, lastError: null });

    await chrome.claimNow();
    await chrome.runEnd();
    expect(luna.claims.toSorted()).toEqual([amazon.slug, epic.slug]);
    expect(luna.offerPagesOpened).toHaveLength(2);
  });

  it('leaves offers for stores that are switched off', async (test) => {
    const luna = primeStore(['amazon', 'epic', 'gog', 'microsoft', 'legacy']);
    const chrome = await run(test, [luna]);
    await expectClaimed(chrome, [`${amazon.title} (Amazon Games App)`]);
    expect(luna.offerPagesOpened).toEqual([amazon.slug]);
  });

  it('redeems a GOG code on GOG', async (test) => {
    const store = gogRedeemStore();
    const chrome = await run(test, [primeStore(['gog']), store], { primeGamingClaimGog: true });
    await expectClaimed(chrome, [`${gog.title} (GOG)`]);
    await chrome.tabClosed('www.gog.com');
    expect(store.redeemed).toEqual([gog.code]);
    expect(await pendingCodes(chrome)).toEqual([]);
  });

  it('redeems a Microsoft code in the frame on its redeem page', async (test) => {
    const store = microsoftRedeemStore();
    const chrome = await run(test, [primeStore(['microsoft']), store], { primeGamingClaimWindows: true });
    await expectClaimed(chrome, [`${microsoft.title} (Microsoft Store)`]);
    await chrome.tabClosed('account.microsoft.com');
    expect(store.redeemed).toEqual([microsoft.code]);
    expect(await pendingCodes(chrome)).toEqual([]);
  });

  it('redeems a Legacy Games code with the saved email and no newsletter', async (test) => {
    const store = legacyRedeemStore();
    const settings = { primeGamingClaimLegacy: true, primeGamingLegacyEmail: EMAIL };
    const chrome = await run(test, [primeStore(['legacy']), store], settings);
    await expectClaimed(chrome, [`${legacy.title} (Legacy Games)`]);
    await chrome.tabClosed('legacygames.com');
    expect(store.submissions).toEqual([{ coupon_code: legacy.code, email: EMAIL, email_validate: EMAIL }]);
    expect(await pendingCodes(chrome)).toEqual([]);
  });

  // On the old code each planted link was redeemed; the last page redeems a handed-over code, so the script does run.
  it.for([
    ['GOG', 'https://www.gog.com/en/redeem', () => gogRedeemStore(), gog.code],
    ['Windows', 'https://account.microsoft.com/billing/redeem', () => microsoftRedeemStore(), microsoft.code],
    ['Legacy', 'https://promo.legacygames.com/offline-manor-luna/', () => legacyRedeemStore(), legacy.code],
  ] as const)('redeems nothing from a link another site made (%s)', async ([platform, page, makeStore, code], test) => {
    const store = makeStore();
    const chrome = await openWith(test, [store], 'primeGamingCheck', { primeGamingLegacyEmail: EMAIL });
    const redeemed = () => ('submissions' in store ? store.submissions.map((form) => form.coupon_code) : store.redeemed);
    const visit = async (search: string, onSubmit = () => {}) => {
      const tab = await chrome.context.newPage();
      tab.on('request', (request) => { if (request.method() === 'POST') onSubmit(); });
      await tab.goto(`${page}?${search}`);
    };
    let plantedSubmits = 0;
    const countSubmit = () => { plantedSubmits += 1; };

    await visit('extCode=PLANTED', countSubmit);
    await visit('extRedeem=PLANTED', countSubmit);
    await new Promise((done) => setTimeout(done, TAB_SETTLE_MS));
    await chrome.store({ pendingRedemptions: [{ code, platform, title: 'A game', redeemUrl: `${page}?extRedeem=known`, addedAt: new Date().toISOString() }] });
    await visit('extRedeem=known');

    await waitUntil('the listed code to be redeemed', () => redeemed().includes(code));
    // The planted tabs are still open, and a second submit can come after the first.
    await new Promise((done) => setTimeout(done, TAB_SETTLE_MS));
    expect(redeemed()).toEqual([code]);
    expect(plantedSubmits).toBe(0);
  });

  async function expectCodeKept(chrome: Chrome, entry: Record<string, string>) {
    await waitUntil('the code to be kept', async () => (await pendingCodes(chrome)).length === 1);
    expect(await pendingCodes(chrome)).toEqual([entry]);
    expect((await chrome.claims()).count).toBe(0);
  }

  it('keeps a code GOG did not take', async (test) => {
    const store = gogRedeemStore('blocked');
    const chrome = await run(test, [primeStore(['gog']), store], { primeGamingClaimGog: true });
    await expectCodeKept(chrome, { code: gog.code, platform: 'GOG', title: gog.title });
    expect(store.redeemed).toEqual([]);
    expect(chrome.storeTab('www.gog.com')).toBeDefined();
  });

  it('says why GOG refused a code', async (test) => {
    const store = gogRedeemStore('used');
    const chrome = await run(test, [primeStore(['gog']), store], { primeGamingClaimGog: true });
    await waitUntil('the reason to be kept with the code', async () =>
      (await chrome.stored()).pendingRedemptions?.[0]?.reasonKey === 'pendingReasonGogUsed', 40_000);
    expect(store.redeemed).toEqual([]);
  });

  it('redeems a GOG code once the user has signed in there', async (test) => {
    const store = gogRedeemStore('signedOut');
    const chrome = await run(test, [primeStore(['gog']), store], { primeGamingClaimGog: true });
    await waitUntil('the code to be redeemed', async () => store.redeemed.length === 1
      && (await chrome.stored()).pendingRedemptions?.length === 0, 40_000);
    expect(store.redeemed).toEqual([gog.code]);
  });

  it('keeps a code Legacy Games rejects', async (test) => {
    const store = legacyRedeemStore('rejects');
    const settings = { primeGamingClaimLegacy: true, primeGamingLegacyEmail: EMAIL };
    const chrome = await run(test, [primeStore(['legacy']), store], settings);
    // Emptied once the outcome is read; until then the code is kept whatever the outcome.
    await waitUntil('the rejection to be read', async () => store.submissions.length === 1
      && (await chrome.stored()).pendingLegacyRedeemSubmissions?.length === 0);
    await expectCodeKept(chrome, { code: legacy.code, platform: 'Legacy', title: legacy.title });
  });

  it('keeps the page of a claim that showed no code', async (test) => {
    const luna = primeStore(['gog'], 'codeMissing');
    const chrome = await run(test, [luna, gogRedeemStore()], { primeGamingClaimGog: true });
    await expectCodeKept(chrome, { code: '', platform: 'GOG', title: gog.title });
    expect(chrome.storeTab(`${gog.slug}/dp/`)?.url()).toMatch(/\/details$/);
  });

  it("leaves Amazon's page open when the store isn't linked", async (test) => {
    const luna = primeStore(['epic'], 'storeNotLinked');
    const chrome = await run(test, [luna], { primeGamingClaimEpic: true });
    await waitUntil('the linking page', () => chrome.storeTab('/offline/link-account'));
    await new Promise((done) => setTimeout(done, TAB_SETTLE_MS));
    expect(chrome.storeTab('/offline/link-account')).toBeDefined();
    expect(luna.claims).toEqual([]);
    expect((await chrome.claims()).count).toBe(0);
    expect((await chrome.stored()).primeGamingClaimHealth.lastError)
      .toMatchObject({ problem: 'action', detailKey: 'healthPrimeLinkAccount', game: `${epic.slug}/dp/offline-item-${epic.slug}` });
  });

  it('reports a claim Amazon does not answer, and closes its tab', async (test) => {
    const luna = primeStore(['amazon'], 'claimIgnored');
    const chrome = await run(test, [luna]);
    await waitUntil('the report', async () => (await chrome.stored()).primeGamingClaimHealth?.lastError);
    await chrome.tabClosed('luna.amazon.com');
    expect((await chrome.stored()).primeGamingClaimHealth.lastError)
      .toMatchObject({ problem: 'unfinished', detail: 'Get game had no effect; showing: no dialog open', game: `${amazon.slug}/dp/offline-item-${amazon.slug}` });
    expect((await chrome.claims()).count).toBe(0);
  });

  async function expectNothingOpened(test: TestContext, mode: PrimeMode, alreadyClaimed: boolean, expected: Stored) {
    const luna = primeStore(['amazon'], mode, alreadyClaimed);
    const chrome = await run(test, [luna]);
    await chrome.tabClosed('luna.amazon.com');
    expect(luna.offerPagesOpened).toEqual([]);
    expect(luna.claims).toEqual([]);
    expect(await chrome.stored()).toMatchObject(expected);
    expect((await chrome.claims()).count).toBe(0);
  }

  it('opens nothing for an offer already claimed', (test) =>
    expectNothingOpened(test, 'prime', true, { primeGamingLoggedIn: true, primeGamingGames: [{ title: amazon.title, claimed: true }] }));
  it('claims nothing signed out, and says so', (test) =>
    expectNothingOpened(test, 'signedOut', false, { primeGamingLoggedIn: false }));
  it('claims nothing without Prime, and says so', (test) =>
    expectNothingOpened(test, 'noPrime', false, { primeGamingLoggedIn: true, primeGamingHasPrime: false }));

  it("claims from Luna's page when its API shows no claim state", async (test) => {
    const luna = primeStore(['amazon'], 'noClaimState');
    const chrome = await run(test, [luna], {}, 'changed');
    await expectClaimed(chrome, [`${amazon.title} (Amazon Games App)`]);
    await chrome.tabClosed('luna.amazon.com');
    expect(luna.claims).toEqual([amazon.slug]);
  });

  it("claims on a country's own Luna site", async (test) => {
    const luna = primeStore(['amazon'], 'regional');
    const chrome = await run(test, [luna]);
    await expectClaimed(chrome, [`${amazon.title} (Amazon Games App)`]);
    await chrome.tabClosed('luna.amazon.de');
    expect(luna.claims).toEqual([amazon.slug]);
    expect((await chrome.stored()).primeGamingRegionalHost).toBe('luna.amazon.de');
  });
});
