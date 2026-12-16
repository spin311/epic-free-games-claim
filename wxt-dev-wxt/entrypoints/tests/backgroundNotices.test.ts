// @vitest-environment node
// Node env avoids the esbuild/jsdom clash from importing background.ts.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { background } from '../background';
import { Platforms } from '../enums/platforms';
import { getStorageItem, setStorageItem } from '../hooks/useStorage';
import { FreeGame } from '../types/freeGame';
import { gameKey } from '../utils/newGames';
import { NOTIFIED_GAMES_KEY, NOTIFY_NEW_GAMES_KEY, PENDING_NOTIFICATIONS_REQUEST_KEY } from '../utils/newGameNotice';

function epicGame(title: string, extra: Partial<FreeGame> = {}): FreeGame {
  return { title, platform: Platforms.Epic, link: `https://store.epicgames.com/en-US/p/${title.toLowerCase()}`, img: '', ...extra };
}

const KNOWN = epicGame('Known');
const FRESH = epicGame('Fresh');

let create: ReturnType<typeof vi.fn>;
let mayNotify: boolean;

function runner() {
  const r = Object.create(background);
  r.readGrantedAccess = async () => new Set();
  return r;
}

beforeEach(async () => {
  fakeBrowser.reset();
  mayNotify = true;
  vi.spyOn(fakeBrowser.permissions, 'contains').mockImplementation((async (request: { permissions?: string[] }) =>
      request.permissions?.includes('notifications') ? mayNotify : true) as never);
  vi.spyOn(fakeBrowser.action, 'setBadgeText' as never).mockResolvedValue(undefined as never);
  vi.spyOn(fakeBrowser.action, 'setBadgeBackgroundColor' as never).mockResolvedValue(undefined as never);
  vi.spyOn(fakeBrowser.i18n, 'getMessage').mockImplementation(((key: string, subs?: string[]) =>
      key === 'catalogLocale' || key.startsWith('@@') ? 'en' : `${key}:${(subs ?? []).join(',')}`) as never);
  create = vi.fn(async () => 'id');
  vi.spyOn(fakeBrowser.notifications, 'create').mockImplementation(create as never);
  await setStorageItem('epicCheck', true);
  await setStorageItem(NOTIFY_NEW_GAMES_KEY, true);
  await setStorageItem(NOTIFIED_GAMES_KEY, [gameKey(KNOWN)]);
  await setStorageItem('epicGames', [KNOWN, FRESH]);
});

describe('notifyNewGames', () => {
  it('names the games listed since the last notice, and remembers them', async () => {
    await runner().notifyNewGames();

    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      type: 'basic',
      iconUrl: expect.stringContaining('icon/128.png'),
      title: 'newGamesNoticeTitle_one:1',
      message: 'Fresh (Epic Games)',
    }));
    expect(await getStorageItem(NOTIFIED_GAMES_KEY)).toEqual([gameKey(KNOWN), gameKey(FRESH)]);
  });

  it('names nothing on the next check when nothing new is listed', async () => {
    await runner().notifyNewGames();
    await runner().notifyNewGames();

    expect(create).toHaveBeenCalledTimes(1);
  });

  it('names nothing while the switch is off', async () => {
    await setStorageItem(NOTIFY_NEW_GAMES_KEY, false);

    await runner().notifyNewGames();

    expect(create).not.toHaveBeenCalled();
    expect(await getStorageItem(NOTIFIED_GAMES_KEY)).toEqual([gameKey(KNOWN)]);
  });

  // Revoked from the browser's own settings: the switch alone is not enough, and a later grant
  // names only what is new by then.
  it('names nothing without the notifications permission, but keeps the record going', async () => {
    mayNotify = false;

    await runner().notifyNewGames();

    expect(create).not.toHaveBeenCalled();
    expect(await getStorageItem(NOTIFIED_GAMES_KEY)).toEqual([gameKey(KNOWN), gameKey(FRESH)]);
  });

  it('names a game again on the next check when the browser refused the notice', async () => {
    create.mockRejectedValueOnce(new Error('blocked'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await runner().notifyNewGames();
    await runner().notifyNewGames();

    expect(create).toHaveBeenCalledTimes(2);
    expect(create).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'Fresh (Epic Games)' }));
  });

  it('starts the record from what is listed when there is none, naming nothing', async () => {
    await setStorageItem(NOTIFIED_GAMES_KEY, null);

    await runner().notifyNewGames();

    expect(create).not.toHaveBeenCalled();
    expect(await getStorageItem(NOTIFIED_GAMES_KEY)).toEqual([gameKey(KNOWN), gameKey(FRESH)]);
  });

  const MATURE: FreeGame = {
    title: 'Mature', platform: Platforms.Steam, link: 'https://store.steampowered.com/app/1/', img: '',
    traits: { contentDescriptorIds: [2] },
  };

  it('leaves out games the skip rules skip', async () => {
    await setStorageItem('skipMature', true);
    await setStorageItem('steamCheck', true);
    await setStorageItem('epicGames', [KNOWN]);
    await setStorageItem('steamGames', [MATURE]);

    await runner().notifyNewGames();

    expect(create).not.toHaveBeenCalled();
  });

  it("leaves out stores that are off", async () => {
    await setStorageItem('steamCheck', false);
    await setStorageItem('epicGames', [KNOWN]);
    await setStorageItem('steamGames', [{ ...MATURE, title: 'Clean', traits: {} }]);

    await runner().notifyNewGames();

    expect(create).not.toHaveBeenCalled();
  });

  // Settings decide the stores; the chips only pick what the Free Games list shows.
  it('names a game from a store hidden by the Free Games chips', async () => {
    await setStorageItem('visiblePlatforms', [Platforms.Steam]);

    await runner().notifyNewGames();

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ message: 'Fresh (Epic Games)' }));
  });

  it("leaves out Epic's region-blocked games", async () => {
    await setStorageItem('epicGames', [KNOWN, epicGame('Blocked', { unavailable: true })]);

    await runner().notifyNewGames();

    expect(create).not.toHaveBeenCalled();
  });

  it('counts every new game in the title', async () => {
    await setStorageItem('epicGames', [KNOWN, FRESH, epicGame('Other')]);

    await runner().notifyNewGames();

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      title: 'newGamesNoticeTitle_other:2',
      message: 'Fresh (Epic Games)\nOther (Epic Games)',
    }));
  });

  it('never throws when the browser refuses the notice', async () => {
    create.mockRejectedValue(new Error('blocked'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(runner().notifyNewGames()).resolves.toBeUndefined();
  });
});

describe('getFreeGamesList', () => {
  it('sends the notice once the run has ended', async () => {
    const r = runner();
    const notify = vi.spyOn(r, 'notifyNewGames');

    await r.getFreeGamesList(false, async () => {}, 'test');

    expect(notify).toHaveBeenCalledTimes(1);
    expect(r.isRunInProgress).toBe(false);
  });
});

describe('handleNotifySwitch', () => {
  // A game listed between switching on and the next check is no news either.
  it('starts the record from what is listed when the switch goes on', async () => {
    await setStorageItem(NOTIFIED_GAMES_KEY, null);

    await runner().handleNotifySwitch(true);

    expect(await getStorageItem(NOTIFIED_GAMES_KEY)).toEqual([gameKey(KNOWN), gameKey(FRESH)]);
    expect(create).not.toHaveBeenCalled();
  });

  // "Claim now" empties the lists and refills them store by store: the run's end starts the record.
  it('leaves the record to the end of a run that is going', async () => {
    await setStorageItem(NOTIFIED_GAMES_KEY, null);
    const r = runner();
    r.isRunInProgress = true;
    await setStorageItem('epicGames', []);

    await r.handleNotifySwitch(true);
    expect(await getStorageItem(NOTIFIED_GAMES_KEY)).toBeNull();

    r.isRunInProgress = false;
    await setStorageItem('epicGames', [KNOWN, FRESH]);
    await r.notifyNewGames();

    expect(create).not.toHaveBeenCalled();
    expect(await getStorageItem(NOTIFIED_GAMES_KEY)).toEqual([gameKey(KNOWN), gameKey(FRESH)]);
  });

  it('drops the record when the switch goes off', async () => {
    await runner().handleNotifySwitch(false);

    expect(await getStorageItem(NOTIFIED_GAMES_KEY)).toBeNull();
  });
});

describe('completePendingNotificationsRequest', () => {
  it('switches notices on when a fresh request was granted after the popup closed', async () => {
    await setStorageItem(NOTIFY_NEW_GAMES_KEY, false);
    await setStorageItem(PENDING_NOTIFICATIONS_REQUEST_KEY, { requestedAt: new Date().toISOString() });

    await runner().completePendingNotificationsRequest();

    expect(await getStorageItem(NOTIFY_NEW_GAMES_KEY)).toBe(true);
    expect(await getStorageItem(PENDING_NOTIFICATIONS_REQUEST_KEY)).toBeNull();
  });

  it('leaves the switch alone without a request', async () => {
    await setStorageItem(NOTIFY_NEW_GAMES_KEY, false);

    await runner().completePendingNotificationsRequest();

    expect(await getStorageItem(NOTIFY_NEW_GAMES_KEY)).toBe(false);
  });
});
