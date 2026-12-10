// @vitest-environment node
import {beforeEach, describe, expect, it} from 'vitest';
import {fakeBrowser} from 'wxt/testing';
import {background} from '@/entrypoints/background';
import {getStorageItem, setStorageItem} from '@/entrypoints/hooks/useStorage';
import {Platforms} from '@/entrypoints/enums/platforms';
import type {FreeGame} from '@/entrypoints/types/freeGame';
import {getSkippedGames, setGameSkipped, skipKey, SKIPPED_GAMES_KEY} from '@/entrypoints/utils/skippedGames';
import {StoreChangedError} from '@/entrypoints/utils/network';

const a: FreeGame = {title: 'Same Game', platform: Platforms.Steam, link: 'https://store.steampowered.com/app/100/Same_Game/', img: ''};
const b: FreeGame = {...a, link: 'https://store.steampowered.com/app/200/Same_Game/'};
const html = (games: FreeGame[]) => `<div id="search_result_container">${games.map(g => `<a class="search_result_row" href="${g.link}"><span class="title">${g.title}</span></a>`).join('')}</div>`;
function runner(page: string) {
  const instance = Object.create(background) as typeof background;
  const opened: string[] = [];
  instance.fetchStore = async () => new Response(page);
  instance.loadSteamOwnedApps = async () => new Set<number>();
  instance.openTabAndSendActionToContent = async (url: string) => {opened.push(url);};
  instance.wait = async () => {};
  instance.setBadgeText = async () => {};
  return {instance, opened};
}
beforeEach(() => fakeBrowser.reset());
describe('Steam listing stable identity and trusted rows', () => {
  it('claims a distinct app sharing a seen title exactly once', async () => {
    await setStorageItem('steamGames', [a]);
    const {instance, opened} = runner(html([b]));
    await instance.getSteamGamesList(true);
    await instance.getSteamGamesList(true);
    expect(opened).toEqual([b.link]);
  });
  it('does not treat a renamed title or tracking query on the same app as a new game', async () => {
    await setStorageItem('steamGames', [a]);
    const renamed = {...a, title: 'A new title', link: `${a.link}?snr=new`};
    const {instance, opened} = runner(html([renamed]));
    await instance.getSteamGamesList(true);
    expect(opened).toEqual([]);
  });
  it('honors an old URL skip after Claim now clears seen games and the query changes', async () => {
    const old = {...a, link: `${a.link}?snr=old`};
    const current = {...a, link: `${a.link}?snr=new`};
    await setStorageItem('steamGames', [old]);
    await setStorageItem(SKIPPED_GAMES_KEY, {[`steam:${old.link}`]: '2026-12-01T00:00:00.000Z'});
    const {instance, opened} = runner(html([current]));
    instance.getFreeGamesList = async () => instance.getSteamGamesList(true);
    await instance.handleMessage({target: 'background', action: 'claim'});
    expect(opened).toEqual([]);
    expect(await getSkippedGames()).toEqual({'steam:app/100': '2026-12-01T00:00:00.000Z'});
  });
  it('keeps known ownership when its lookup fails and only a URL query changed', async () => {
    await setStorageItem('steamGames', [{...a, claimed: true}]);
    const current = {...a, title: 'Renamed', link: `${a.link}?snr=new`};
    const {instance, opened} = runner(html([current]));
    instance.loadSteamOwnedApps = async () => null;
    await instance.getSteamGamesList(true);
    expect(opened).toEqual([]);
    expect((await getStorageItem<FreeGame[]>('steamGames'))?.[0].claimed).toBe(true);
  });
  it('restores via a legacy popup URL key and consumes the canonical retry only once', async () => {
    const legacy = `steam:${a.link}?snr=old`;
    const current = {...a, link: `${a.link}?snr=new`};
    await setStorageItem('steamGames', [current]);
    await setStorageItem(SKIPPED_GAMES_KEY, {[legacy]: '2026-12-01T00:00:00.000Z'});
    const {instance, opened} = runner(html([current]));
    await instance.handleMessage({target: 'background', action: 'setGameSkipped', data: {key: legacy, skipped: false}});
    expect(await getSkippedGames()).toEqual({});
    expect((await getStorageItem<(FreeGame & {retryAfterSkip?: string})[]>('steamGames'))?.[0].retryAfterSkip).toBeTruthy();
    await instance.getSteamGamesList(true);
    await instance.getSteamGamesList(true);
    expect(opened).toEqual([current.link]);
  });
  it.each([false, true])('preserves old cards and skips on unreadable rows (mixed valid rows: %s)', async (mixed) => {
    await setStorageItem('steamGames', [a]);
    await setGameSkipped(skipKey(a)!, true);
    const before = await getSkippedGames();
    const broken = `<a class="search_result_row" href="${a.link}"><span class="renamed-title">Unreadable</span></a>`;
    const valid = mixed ? `<a class="search_result_row" href="${b.link}"><span class="title">Another game</span></a>` : '';
    const {instance, opened} = runner(`<div id="search_result_container">${valid}${broken}</div>`);
    await expect(instance.getSteamGamesList(true)).rejects.toBeInstanceOf(StoreChangedError);
    expect(await getStorageItem('steamGames')).toEqual([a]);
    expect(await getSkippedGames()).toEqual(before);
    expect(opened).toEqual([]);
  });
  it('clears its own old cards and skip on a genuinely empty result container', async () => {
    await setStorageItem('steamGames', [a]);
    await setGameSkipped(skipKey(a)!, true);
    await setGameSkipped('epic:p/a', true);
    const {instance, opened} = runner('<div id="search_result_container"></div>');
    await instance.getSteamGamesList(true);
    expect(await getStorageItem('steamGames')).toEqual([]);
    expect(Object.keys(await getSkippedGames())).toEqual(['epic:p/a']);
    expect(opened).toEqual([]);
  });
});
