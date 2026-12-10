// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {fakeBrowser} from 'wxt/testing';
import {background} from '../background';
import {getStorageItem, setStorageItem} from '../hooks/useStorage';
import {EPIC_CLAIMED_KEY} from '../utils/epicGames';
import {INDIEGALA_CLAIMED_KEY, INDIEGALA_CLAIM_ATTEMPTS_KEY} from '../utils/indieGalaGiveaway';
import {Platforms} from '../enums/platforms';
import type {FreeGame} from '../types/freeGame';

beforeEach(() => fakeBrowser.reset());
afterEach(() => vi.restoreAllMocks());
const epic = (slug: string): FreeGame => ({title: slug, platform: Platforms.Epic, link: `https://store.epicgames.com/en-US/p/${slug}`, img: ''});
const indie = (slug: string): FreeGame => ({title: slug, platform: Platforms.IndieGala, link: `https://freebies.indiegala.com/${slug}`, img: ''});
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>(yes => {resolve = yes;});
  return {promise, resolve};
};
async function flush() { for (let i = 0; i < 50; i++) await Promise.resolve(); }
function runner() {
  const value = Object.create(background) as typeof background;
  value.openEpicProductKeys = async () => new Set<string>();
  value.wait = async () => {};
  value.setBadgeText = async () => {};
  const opened: string[] = [];
  value.openTabAndSendActionToContent = async (url) => {opened.push(url);};
  return {value, opened};
}
function blockFirstWrite(key: string) {
  const started = deferred();
  const release = deferred();
  const original = fakeBrowser.storage.local.set.bind(fakeBrowser.storage.local);
  let used = false;
  vi.spyOn(fakeBrowser.storage.local, 'set').mockImplementation(async (items: Record<string, unknown>) => {
    if (!used && Object.hasOwn(items, key)) {
      used = true;
      started.resolve();
      await release.promise;
    }
    return original(items);
  });
  return {started: started.promise, release: release.resolve};
}
const epicReport = (value: typeof background, slug: string, data = {}) => value.receiveMessage(
  {target: 'background', action: 'epicClaimResult', data}, {url: epic(slug).link}
);
const indieReport = (value: typeof background, slug: string, outcome = 'claimed') => value.receiveMessage(
  {target: 'background', action: 'indieGalaClaimResult', data: {outcome}}, {url: indie(slug).link}
);

describe('confirmed claim records', () => {
  it('records two Epic success messages together using their sender identities', async () => {
    const {value, opened} = runner();
    await Promise.all([epicReport(value, 'a', {key: 'p/forged'}), epicReport(value, 'b')]);
    expect((await getStorageItem<string[]>(EPIC_CLAIMED_KEY))?.sort()).toEqual(['p/a', 'p/b']);
    await value.claimEpicGames([epic('a'), epic('b')], true);
    expect(opened).toEqual([]);
  });

  it.each([undefined, 'https://example.com/p/a', 'http://store.epicgames.com/p/a', 'https://store.epicgames.com/free-games', 'https://store.epicgames.com.evil.test/p/a', 'https://store.epicgames.com:8443/p/a', 'https://www.epicgames.com/p/a'])(
    'ignores an Epic confirmation from an invalid sender: %s', async (url) => {
      const {value} = runner();
      await value.receiveMessage({target: 'background', action: 'epicClaimResult', data: {key: 'p/a', link: epic('a').link}}, url ? {url} : undefined);
      expect(await getStorageItem(EPIC_CLAIMED_KEY)).toBeNull();
    });

  it('accepts the supported www Epic product URL and makes repeated success idempotent', async () => {
    const {value} = runner();
    await value.receiveMessage({target: 'background', action: 'epicClaimResult'}, {url: 'https://www.epicgames.com/store/en-US/p/a?lang=en-US'});
    await epicReport(value, 'a');
    expect(await getStorageItem(EPIC_CLAIMED_KEY)).toEqual(['p/a']);
  });

  it('keeps a new Epic confirmation when pruning a previous listing concurrently', async () => {
    const {value, opened} = runner();
    await setStorageItem(EPIC_CLAIMED_KEY, ['p/old']);
    await setStorageItem('epicLoggedIn', false);
    const barrier = blockFirstWrite(EPIC_CLAIMED_KEY);
    const listing = value.claimEpicGames([epic('a')], false);
    await barrier.started;
    const report = epicReport(value, 'a');
    await flush();
    barrier.release();
    await Promise.all([listing, report]);
    expect(await getStorageItem(EPIC_CLAIMED_KEY)).toEqual(['p/a']);
    await value.claimEpicGames([epic('a')], true);
    expect(opened).toEqual([]);
  });

  it('does not rewrite Epic claimed storage when the listing is incomplete or unchanged', async () => {
    const {value} = runner();
    await setStorageItem(EPIC_CLAIMED_KEY, ['p/a', 'p/missing-source']);
    await setStorageItem('epicLoggedIn', false);
    const set = vi.spyOn(fakeBrowser.storage.local, 'set');
    await value.claimEpicGames([epic('a')], false, false);
    expect(set.mock.calls.filter(([items]: [Record<string, unknown>]) => Object.hasOwn(items, EPIC_CLAIMED_KEY))).toHaveLength(0);
    expect(await getStorageItem(EPIC_CLAIMED_KEY)).toEqual(['p/a', 'p/missing-source']);
  });

  it('preserves both concurrent IndieGala success messages and avoids repeat claims', async () => {
    const {value, opened} = runner();
    await Promise.all([indieReport(value, 'a'), indieReport(value, 'b', 'already-claimed')]);
    expect((await getStorageItem<string[]>(INDIEGALA_CLAIMED_KEY))?.sort()).toEqual(['a', 'b']);
    await value.claimIndieGalaFreebies([indie('a'), indie('b')], true);
    expect(opened).toEqual([]);
  });

  it('keeps an IndieGala confirmation arriving during removal of a stale claimed slug', async () => {
    const {value, opened} = runner();
    await setStorageItem(INDIEGALA_CLAIMED_KEY, ['old']);
    await setStorageItem('indieGalaLoggedIn', false);
    const barrier = blockFirstWrite(INDIEGALA_CLAIMED_KEY);
    const listing = value.claimIndieGalaFreebies([indie('a')]);
    await barrier.started;
    const report = indieReport(value, 'a');
    await flush();
    barrier.release();
    await Promise.all([listing, report]);
    expect(await getStorageItem(INDIEGALA_CLAIMED_KEY)).toEqual(['a']);
    await value.claimIndieGalaFreebies([indie('a')], true);
    expect(opened).toEqual([]);
  });

  it('rechecks Epic confirmations received while querying existing tabs', async () => {
    const {value, opened} = runner();
    const started = deferred();
    const release = deferred();
    value.openEpicProductKeys = async () => {
      started.resolve();
      await release.promise;
      return new Set<string>();
    };
    const listing = value.claimEpicGames([epic('a')], true);
    await started.promise;
    await epicReport(value, 'a');
    release.resolve();
    await listing;
    expect(opened).toEqual([]);
    expect(await getStorageItem(EPIC_CLAIMED_KEY)).toEqual(['p/a']);
  });

  it('does not hold the Epic record queue while a claim tab is finishing', async () => {
    const {value} = runner();
    const started = deferred();
    const release = deferred();
    value.openTabAndSendActionToContent = async () => {
      started.resolve();
      await release.promise;
    };
    const listing = value.claimEpicGames([epic('a')], true);
    await started.promise;
    try {
      await epicReport(value, 'a');
      expect(await getStorageItem(EPIC_CLAIMED_KEY)).toEqual(['p/a']);
    } finally {
      release.resolve();
      await listing;
    }
  });

  it('lets later Epic writes continue after a failed confirmation write', async () => {
    const {value} = runner();
    vi.spyOn(fakeBrowser.storage.local, 'set').mockRejectedValueOnce(new Error('claim storage unavailable'));
    await expect(epicReport(value, 'a')).rejects.toThrow('claim storage unavailable');
    await epicReport(value, 'b');
    expect(await getStorageItem(EPIC_CLAIMED_KEY)).toEqual(['p/b']);
  });
});

describe('signed-out attempt updates', () => {
  it('forgets both Epic attempts when two tabs report signed-out together', async () => {
    const games = [epic('a'), epic('b')];
    await setStorageItem('epicClaimAttempts', Object.fromEntries(games.map(game => [game.link, new Date().toISOString()])));
    const {value, opened} = runner();
    await Promise.all(games.map(game => value.receiveMessage({target: 'background', action: 'epicClaimSignedOut'}, {url: game.link})));
    expect(await getStorageItem('epicClaimAttempts')).toEqual({});
    await setStorageItem('epicLoggedIn', true);
    await value.claimEpicGames(games, false);
    expect(opened).toHaveLength(2);
  });

  it.each(['Epic', 'IndieGala'] as const)('does not resurrect %s attempts over an in-flight signed-out reset', async (platform) => {
    const isEpic = platform === 'Epic';
    const games = isEpic ? [epic('a'), epic('b')] : [indie('a'), indie('b')];
    const attemptsKey = isEpic ? 'epicClaimAttempts' : INDIEGALA_CLAIM_ATTEMPTS_KEY;
    const loginKey = isEpic ? 'epicLoggedIn' : 'indieGalaLoggedIn';
    await setStorageItem(loginKey, true);
    const {value, opened} = runner();
    const barrier = blockFirstWrite(attemptsKey);
    const listing = isEpic ? value.claimEpicGames(games, false) : value.claimIndieGalaFreebies(games);
    await barrier.started;
    const report = isEpic
      ? Promise.all(games.map(game => value.receiveMessage({target: 'background', action: 'epicClaimSignedOut'}, {url: game.link})))
      : indieReport(value, 'a', 'signed-out');
    await flush();
    barrier.release();
    await Promise.all([listing, report]);
    expect(await getStorageItem(attemptsKey)).toEqual({});
    expect(opened).toEqual([]);
    await setStorageItem(loginKey, true);
    if (isEpic) await value.claimEpicGames(games, false);
    else await value.claimIndieGalaFreebies(games);
    expect(opened).toHaveLength(2);
  });

  it.each(['Epic', 'IndieGala'] as const)('keeps manual force semantics while %s is recorded signed-out', async (platform) => {
    const {value, opened} = runner();
    if (platform === 'Epic') {
      await setStorageItem('epicLoggedIn', false);
      await value.claimEpicGames([epic('a')], true);
    } else {
      await setStorageItem('indieGalaLoggedIn', false);
      await value.claimIndieGalaFreebies([indie('a')], true);
    }
    expect(opened).toHaveLength(1);
  });
});
