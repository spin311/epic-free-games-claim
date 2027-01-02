import { gogRedeemStore } from '@/release/offline/redeemStores.ts';
import { PRIME_OFFERS, primeStore } from '@/release/offline/primeStore.ts';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { Platforms } from '@/entrypoints/enums/platforms.ts';
import { EPIC_GAME, type EpicMode, epicStore } from '@/release/offline/epicStore';
import { GOG_GAME, type GogMode, gogStore } from '@/release/offline/gogStore';
import { INDIEGALA_GAME, type IndieGalaMode, indieGalaStore } from '@/release/offline/indieGalaStore';
import { STEAM_GAME, type SteamMode, steamStore } from '@/release/offline/steamStore';
import { toListedGame } from '../listing.ts';
import { claimInApp, claimInBackground, claimOnOpen, installApp, removeApp } from './emulatorApp';

const listed = (platform: Platforms, title: string, link: string) => toListedGame({ platform, title, link, img: '' });
const epicGame = listed(Platforms.Epic, EPIC_GAME.title, `https://store.epicgames.com/en-US/p/${EPIC_GAME.slug}`);
const steamGame = listed(Platforms.Steam, STEAM_GAME.title, `https://store.steampowered.com/app/${STEAM_GAME.appId}/`);
const gogGame = listed(Platforms.GOG, GOG_GAME.title, `https://www.gog.com/en/game/${GOG_GAME.slug}`);
const primeGame = listed(Platforms.PrimeGaming, PRIME_OFFERS.gog.title, `https://luna.amazon.com/claims/${PRIME_OFFERS.gog.slug}/dp/offline-item-${PRIME_OFFERS.gog.slug}`);
const indieGalaGame = listed(Platforms.IndieGala, INDIEGALA_GAME.title, `https://freebies.indiegala.com/${INDIEGALA_GAME.slug}`);

// Epic's script holds an order that reads paid for two minutes before it gives up.
const PAID_ORDER_TIMEOUT_MS = 170_000;

beforeAll(installApp, 300_000);
afterAll(removeApp);

describe('Epic', () => {
  async function claimWith(test: TestContext, mode: EpicMode) {
    const store = epicStore(mode);
    return { store, app: await claimInApp(test, [store], [epicGame]) };
  }

  it('orders a free game once and marks it claimed', async (test) => {
    const { store, app } = await claimWith(test, 'free');
    expect(await app.results()).toContain('Claimed');
    expect(store.orders).toEqual(['Add to library']);
    const { claimed, history } = await app.state();
    expect(claimed).toEqual([epicGame.id]);
    expect(history.map((claim) => claim.game.id)).toEqual([epicGame.id]);
  });

  it('never places a paid order', async (test) => {
    const { store, app } = await claimWith(test, 'paid');
    expect(await app.results(PAID_ORDER_TIMEOUT_MS)).toContain('Not free now');
    expect(store.orders).toEqual([]);
    expect((await app.state()).claimed).toEqual([]);
  });

  it('stops when the order asks for payment after "Add to library"', async (test) => {
    const { store, app } = await claimWith(test, 'repriced');
    expect(await app.results()).toContain("Didn't work");
    expect(store.orders).toEqual([]);
    expect((await app.state()).claimed).toEqual([]);
  });

  it('leaves a captcha to the user and finishes the claim after it', async (test) => {
    const { store, app } = await claimWith(test, 'captcha');
    await app.screenShows('Your turn');
    expect(store.orders).toEqual([]);
    store.solveCaptcha();
    expect(await app.results()).toContain('Claimed');
    expect(store.orders).toHaveLength(1);
  });

  it("goes on with the claim after Cloudflare's check", async (test) => {
    const { store, app } = await claimWith(test, 'securityCheck');
    await app.screenShows('Your turn');
    expect(store.orders).toEqual([]);
    store.passSecurityCheck();
    await app.reloadPage();
    expect(await app.results()).toContain('Claimed');
    expect(store.orders).toHaveLength(1);
  });

  it('orders nothing signed out, and says so', async (test) => {
    const { store, app } = await claimWith(test, 'signedOut');
    expect(await app.results()).toEqual(expect.arrayContaining(['Not logged in', 'Log in']));
    expect(store.orders).toEqual([]);
    expect((await app.state()).signedIn).toEqual({ [Platforms.Epic]: false });
  });

  it('marks a game already in the library without ordering it', async (test) => {
    const { store, app } = await claimWith(test, 'owned');
    expect(await app.results()).toContain('Claimed');
    expect(store.orders).toEqual([]);
    expect((await app.state()).claimed).toEqual([epicGame.id]);
  });

  it('stops when the user says so', async (test) => {
    const { store, app } = await claimWith(test, 'captcha');
    await app.screenShows('Your turn');
    await app.tap('Skip this game');
    expect(await app.results()).toContain('Skipped');
    expect(store.orders).toEqual([]);
  });
});

describe('Steam', () => {
  async function claimWith(test: TestContext, mode: SteamMode) {
    const store = steamStore(mode);
    return { store, app: await claimInApp(test, [store], [steamGame]) };
  }

  it("sends Steam's own free-license form", async (test) => {
    const { store, app } = await claimWith(test, 'free');
    expect(await app.results()).toContain('Claimed');
    expect(store.licenses.map(({ path }) => path)).toEqual([`/freelicense/addfreelicense/${STEAM_GAME.subId}`]);
    expect((await app.state()).claimed).toEqual([steamGame.id]);
  });

  it('sends nothing when the button leads to the cart', async (test) => {
    const { store, app } = await claimWith(test, 'paidForm');
    expect(await app.results()).toContain("Didn't work");
    expect(store.licenses).toEqual([]);
    expect(store.cartPosts).toEqual([]);
  });

  it('claims nothing once the -100% offer is gone', async (test) => {
    const { store, app } = await claimWith(test, 'offerGone');
    expect(await app.results()).toContain('Not free now');
    expect(store.licenses).toEqual([]);
  });

  it("says so when the store's page answers with an error", async (test) => {
    const down = { ...steamStore('free'), answer: () => ({ status: 503 }) };
    const app = await claimInApp(test, [down], [steamGame]);
    expect(await app.results()).toContain("Didn't work");
  });

  it('claims nothing signed out, and says so', async (test) => {
    const { store, app } = await claimWith(test, 'signedOut');
    expect(await app.results()).toContain('Not logged in');
    expect(store.licenses).toEqual([]);
  });
});

describe('GOG', () => {
  async function claimWith(test: TestContext, mode: GogMode) {
    const store = gogStore(mode);
    return { store, app: await claimInApp(test, [store], [gogGame]) };
  }

  it('claims the giveaway once', async (test) => {
    const { store, app } = await claimWith(test, 'free');
    expect(await app.results()).toContain('Claimed');
    expect(store.claims).toBe(1);
  });

  it('marks a giveaway the account already has as claimed', async (test) => {
    const { store, app } = await claimWith(test, 'owned');
    expect(await app.results()).toContain('Claimed');
    expect(store.claims).toBe(0);
  });

  it('claims nothing signed out, and says so', async (test) => {
    const { store, app } = await claimWith(test, 'signedOut');
    expect(await app.results()).toContain('Not logged in');
    expect(store.claims).toBe(0);
  });
});

describe('Prime Gaming', () => {
  it('marks an offer the account claimed earlier as claimed', async (test) => {
    const store = primeStore(['gog'], 'prime', true);
    const app = await claimInApp(test, [store], [primeGame]);
    expect(await app.results()).toContain('Claimed');
    expect(store.claims).toEqual([]);
  });
});

describe('a Prime Gaming code for GOG', () => {
  const loggedIn = { signedIn: { [Platforms.PrimeGaming]: true, [Platforms.GOG]: true } };
  const { code } = PRIME_OFFERS.gog;

  it('is redeemed on GOG right after the claim', async (test) => {
    const gog = gogRedeemStore();
    const app = await claimInApp(test, [primeStore(['gog']), gog], [primeGame], loggedIn);
    expect(await app.results(90_000)).toContain('Claimed');
    expect(gog.redeemed).toEqual([code]);
    expect((await app.state()).codes).toEqual([]);
  });

  it('is shown when GOG did not take it', async (test) => {
    const gog = gogRedeemStore('blocked');
    const app = await claimInApp(test, [primeStore(['gog']), gog], [primeGame], loggedIn);
    await app.tap('Skip this game');
    const results = await app.results();
    expect(results).toEqual(expect.arrayContaining([code, 'Redeem']));
    await app.pressBack();
    await app.screenShows('Codes to redeem: 1');
    await app.tap('Codes');
    await app.screenShows(String(code));
    expect(gog.redeemed).toEqual([]);
  });
});

describe('IndieGala', () => {
  async function claimWith(test: TestContext, mode: IndieGalaMode) {
    const store = indieGalaStore(mode);
    return { store, app: await claimInApp(test, [store], [indieGalaGame]) };
  }

  it("claims a freebie with the page's CSRF token", async (test) => {
    const { store, app } = await claimWith(test, 'free');
    expect(await app.results()).toContain('Claimed');
    expect(store.claims.map(({ csrf }) => csrf)).toEqual(['offline-csrf']);
  });

  it('says so when the session has ended', async (test) => {
    const { app } = await claimWith(test, 'signedOutAtClaim');
    expect(await app.results()).toContain('Not logged in');
    expect((await app.state()).claimed).toEqual([]);
  });

  it('sends nothing when the page lacks the token', async (test) => {
    const { store, app } = await claimWith(test, 'changedPage');
    expect(await app.results()).toContain("Didn't work");
    expect(store.claims).toEqual([]);
  });
});

describe('several games', () => {
  it('claims one store after another, and waits while the app is off the screen', async (test) => {
    const epic = epicStore('captcha');
    const steam = steamStore('free');
    const gog = gogStore('signedOut');
    const app = await claimInApp(test, [epic, steam, gog], [epicGame, steamGame, gogGame]);
    await app.screenShows('Your turn');
    await app.pressHome();
    epic.solveCaptcha();
    await new Promise((done) => setTimeout(done, 8_000));
    expect(steam.licenses).toEqual([]);
    await app.comeBack();
    expect(await app.results()).toEqual(expect.arrayContaining(['Claimed', 'Not logged in']));
    expect(epic.orders).toHaveLength(1);
    expect((await app.state()).claimed).toEqual([epicGame.id, steamGame.id]);
  });
});

describe('when the app is opened', () => {
  it('claims on the screen without a tap, and only once', async (test) => {
    const store = epicStore('free');
    const app = await claimOnOpen(test, [store], [epicGame]);
    expect(await app.results()).toContain('Claimed');
    expect(store.orders).toHaveLength(1);
    expect((await app.state()).claimed).toEqual([epicGame.id]);
  });

  it('leaves a claim the user stopped alone', async (test) => {
    const store = epicStore('securityCheck');
    const app = await claimOnOpen(test, [store], [epicGame]);
    await app.tap('Stop');
    await app.tap('Stop');
    await app.results();
    await app.pressHome();
    await app.comeBack();
    await app.pressBack();
    await app.screenShows('Settings');
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    await app.screenShows('Settings', 1_000);
    expect(store.orders).toEqual([]);
  });
});

describe('with the app closed', () => {
  it('claims one store after another', async (test) => {
    const [epic, steam, gog, indieGala] = [epicStore('free'), steamStore('free'), gogStore('free'), indieGalaStore('free')];
    const games = [epicGame, steamGame, gogGame, indieGalaGame];
    const state = await (await claimInBackground(test, [epic, steam, gog, indieGala], games)).ended();
    expect([...state.claimed].sort()).toEqual(games.map((game) => game.id).sort());
    expect(epic.orders).toHaveLength(1);
  });

  it('leaves a game to the user that a skip rule matches', async (test) => {
    const [epic, gog] = [epicStore('free'), gogStore('free')];
    const state = await (await claimInBackground(test, [epic, gog], [gogGame], [epicGame])).ended();
    expect(state.claimed).toEqual([gogGame.id]);
    expect(state.autoTried?.[epicGame.id]).toBeUndefined();
    expect(epic.orders).toEqual([]);
  });

  it('never places a paid order', async (test) => {
    const store = epicStore('paid');
    const state = await (await claimInBackground(test, [store], [epicGame])).ended();
    expect(store.orders).toEqual([]);
    expect(state.claimed).toEqual([]);
  });

  it('gives up on a captcha instead of waiting for the user', async (test) => {
    const store = epicStore('captcha');
    const state = await (await claimInBackground(test, [store], [epicGame])).ended();
    expect(store.orders).toEqual([]);
    expect(state.claimed).toEqual([]);
  });

  it('notices a login that has ended', async (test) => {
    const store = epicStore('signedOut');
    const state = await (await claimInBackground(test, [store], [epicGame])).ended();
    expect(store.orders).toEqual([]);
    expect(state.signedIn).toEqual({ [Platforms.Epic]: false });
  });

  it('orders once when the user claims the game the background is ordering', async (test) => {
    const store = epicStore('captcha');
    const { app } = await claimInBackground(test, [store], [epicGame]);
    await app.comeBack();
    await app.tap('Claim');
    store.solveCaptcha();
    // A checkout that was only just opening stalls behind the app: the user's claim waits until it is given up.
    expect(await app.results(240_000)).toContain('Claimed');
    expect(store.orders).toHaveLength(1);
  }, 270_000);

  it('stops at once when the user turns claiming off, and leaves the game for later', async (test) => {
    const store = epicStore('securityCheck');
    const { app } = await claimInBackground(test, [store], [epicGame]);
    await app.comeBack();
    await app.tap('Settings');
    await app.tap('Only when I tap Claim');
    await app.backgroundClaimEnds(10_000);
    expect(store.orders).toEqual([]);
    // One that ran into its own time limit would count as tried.
    expect((await app.state()).autoTried).toEqual({});
  });
});
