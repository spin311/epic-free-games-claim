// @vitest-environment node
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {fakeBrowser} from 'wxt/testing';
import {background} from '@/entrypoints/background';
import {getStorageItem, setStorageItem} from '@/entrypoints/hooks/useStorage';
import {Platforms} from '@/entrypoints/enums/platforms';
import type {FreeGame} from '@/entrypoints/types/freeGame';
import {getSkippedGames, setGameSkipped, skipKey} from '@/entrypoints/utils/skippedGames';
import {serializeSkippedGameMessage} from '@/entrypoints/utils/skippedGameMessages';

const a: FreeGame = {title: 'Game A', platform: Platforms.Steam, link: 'https://store.steampowered.com/app/100/Game_A/', img: ''};
const b: FreeGame = {title: 'Game B', platform: Platforms.Steam, link: 'https://store.steampowered.com/app/200/Game_B/', img: ''};
const keyA = skipKey(a)!;
const keyB = skipKey(b)!;
const search = `<div id="search_result_container">${[a,b].map(game => `<a class="search_result_row" href="${game.link}"><span class="title">${game.title}</span></a>`).join('')}</div>`;
function barrier() {
  let resolve!: () => void;
  const promise = new Promise<void>(r => {resolve = r;});
  return {promise, resolve};
}
function runner() {
  const instance = Object.create(background) as typeof background;
  const opened: string[] = [];
  instance.fetchStore = async () => new Response(search, {status: 200});
  instance.loadSteamOwnedApps = async () => new Set<number>();
  instance.openTabAndSendActionToContent = async (url: string) => {opened.push(url);};
  instance.wait = async () => {};
  instance.setBadgeText = async () => {};
  return {instance, opened};
}
function blockFirstSteamWrite() {
  const entered = barrier();
  const release = barrier();
  const originalSet = fakeBrowser.storage.local.set.bind(fakeBrowser.storage.local);
  let blocked = false;
  const set = vi.spyOn(fakeBrowser.storage.local, 'set').mockImplementation(async (items: Record<string, unknown>) => {
    if (!blocked && Object.hasOwn(items, 'steamGames')) {
      blocked = true;
      entered.resolve();
      await release.promise;
    }
    await originalSet(items);
  });
  return {entered, release, set};
}
// Yield one event-loop turn: existing storage promises drain, while the
// deliberately blocked Steam write cannot finish. No timing-dependent sleep.
const drain = () => new Promise<void>(resolve => setImmediate(resolve));
beforeEach(() => {fakeBrowser.reset();});

describe('skip/restore message ordering', () => {
  it('keeps a newer Skip when bulk restore is waiting on its Steam retry write', async () => {
    await setStorageItem('steamGames', [a,b]);
    await setGameSkipped(keyA, true);
    const {instance, opened} = runner();
    const {entered, release, set} = blockFirstSteamWrite();
    const restoring = instance.handleMessage({target: 'background', action: 'clearSkippedGames'});
    let newer: Promise<unknown> | undefined;
    try {
      await entered.promise;
      newer = instance.handleMessage({target: 'background', action: 'setGameSkipped', data: {key: keyB, skipped: true}});
      await drain();
      release.resolve();
      await Promise.all([restoring, newer]);
      expect(Object.keys(await getSkippedGames())).toEqual([keyB]);
      const stored = await getStorageItem<(FreeGame & {retryAfterSkip?: string})[]>('steamGames');
      expect(stored?.find(game => game.link === a.link)?.retryAfterSkip).toBeTruthy();
      expect(stored?.find(game => game.link === b.link)?.retryAfterSkip).toBeUndefined();
      await instance.getSteamGamesList(true);
      expect(opened).toEqual([a.link]);
      expect(Object.keys(await getSkippedGames())).toEqual([keyB]);
    } finally {release.resolve(); await Promise.allSettled([restoring, newer]); set.mockRestore();}
  });

  it('applies the newer single-game Skip after the older restore completes', async () => {
    await setStorageItem('steamGames', [a]);
    await setGameSkipped(keyA, true);
    const {instance, opened} = runner();
    const {entered, release, set} = blockFirstSteamWrite();
    const restoring = instance.handleMessage({target: 'background', action: 'setGameSkipped', data: {key: keyA, skipped: false}});
    let newer: Promise<unknown> | undefined;
    try {
      await entered.promise;
      newer = instance.handleMessage({target: 'background', action: 'setGameSkipped', data: {key: keyA, skipped: true}});
      await drain();
      release.resolve();
      await Promise.all([restoring, newer]);
      expect(Object.keys(await getSkippedGames())).toEqual([keyA]);
      instance.fetchStore = async () => new Response(`<div id="search_result_container"><a class="search_result_row" href="${a.link}"><span class="title">${a.title}</span></a></div>`);
      await instance.getSteamGamesList(true);
      expect(opened).toEqual([]);
      expect(Object.keys(await getSkippedGames())).toEqual([keyA]);
    } finally {release.resolve(); await Promise.allSettled([restoring, newer]); set.mockRestore();}
  });

  it('lets a later command proceed after the Steam retry write of a restore fails', async () => {
    await setStorageItem('steamGames', [a,b]);
    await setGameSkipped(keyA, true);
    const {instance} = runner();
    const originalSet = fakeBrowser.storage.local.set.bind(fakeBrowser.storage.local);
    let failed = false;
    const set = vi.spyOn(fakeBrowser.storage.local, 'set').mockImplementation(async (items: Record<string, unknown>) => {
      if (!failed && Object.hasOwn(items, 'steamGames')) {failed = true; throw new Error('steam write unavailable');}
      await originalSet(items);
    });
    try {
      const result = await Promise.allSettled([
        instance.handleMessage({target: 'background', action: 'clearSkippedGames'}),
        instance.handleMessage({target: 'background', action: 'setGameSkipped', data: {key: keyB, skipped: true}}),
      ]);
      expect(result.map(item => item.status)).toEqual(['rejected', 'fulfilled']);
      expect(Object.keys(await getSkippedGames()).sort()).toEqual([keyA, keyB].sort());
      await instance.handleMessage({target: 'background', action: 'clearSkippedGames'});
      expect(await getSkippedGames()).toEqual({});
    } finally {set.mockRestore();}
  });
});

describe('skip/restore transaction snapshots', () => {
  it('does not consume a Steam retry without claiming when a refresh starts before the restore clears its skip', async () => {
    await setStorageItem('steamGames', [a,b]);
    await setGameSkipped(keyA, true);
    const {instance, opened} = runner();
    const entered = barrier();
    const release = barrier();
    const originalSet = fakeBrowser.storage.local.set.bind(fakeBrowser.storage.local);
    let blocked = false;
    const set = vi.spyOn(fakeBrowser.storage.local, 'set').mockImplementation(async (items: Record<string, unknown>) => {
      if (!blocked && Object.hasOwn(items, 'skippedGames') && Object.keys(items.skippedGames as object).length === 0) {
        blocked = true;
        entered.resolve();
        await release.promise;
      }
      await originalSet(items);
    });
    const restoring = instance.handleMessage({target: 'background', action: 'setGameSkipped', data: {key: keyA, skipped: false}});
    await entered.promise;
    const claim = instance.claimGames.bind(instance);
    instance.claimGames = async (...args) => {await claim(...args); release.resolve(); await restoring;};
    const refresh = instance.getSteamGamesList(true);
    try {
      // Drain all unblocked work before finishing the restore. The refresh
      // either waits for its snapshot or reaches a claim that still sees Skip.
      await drain();
      release.resolve();
      await Promise.all([restoring, refresh]);
      await instance.getSteamGamesList(true);
      expect(opened).toEqual([a.link]);
      expect(await getSkippedGames()).toEqual({});
      expect((await getStorageItem<(FreeGame & {retryAfterSkip?: string})[]>('steamGames'))?.some(game => game.retryAfterSkip)).toBe(false);
    } finally {release.resolve(); await Promise.allSettled([restoring, refresh]); set.mockRestore();}
  });

  it('keeps a later region-locked skip while bulk restore is waiting for its Steam write', async () => {
    await setStorageItem('steamGames', [a]);
    await setGameSkipped(keyA, true);
    const {instance} = runner();
    const {entered, release, set} = blockFirstSteamWrite();
    const restoring = instance.handleMessage({target: 'background', action: 'clearSkippedGames'});
    await entered.promise;
    const region = instance.handleMessage({target: 'background', action: 'epicClaimRegionLocked'}, {url: 'https://store.epicgames.com/en-US/p/region-locked'});
    try {
      await drain();
      release.resolve();
      await Promise.all([restoring, region]);
      expect(Object.keys(await getSkippedGames())).toEqual(['epic:p/region-locked']);
    } finally {release.resolve(); await Promise.allSettled([restoring, region]); set.mockRestore();}
  });
});

describe('serializeSkippedGameMessage', () => {
  it('keeps invocation order and returns each result without poisoning the queue on failure', async () => {
    const entered = barrier();
    const release = barrier();
    const events: string[] = [];
    const first = serializeSkippedGameMessage(async () => {events.push('first'); entered.resolve(); await release.promise; throw new Error('storage unavailable');});
    const firstResult = first.catch(error => error.message);
    await entered.promise;
    const second = serializeSkippedGameMessage(async () => {events.push('second'); return 42;});
    await drain();
    expect(events).toEqual(['first']);
    release.resolve();
    expect(await firstResult).toBe('storage unavailable');
    expect(await second).toBe(42);
    expect(events).toEqual(['first', 'second']);
  });
});
