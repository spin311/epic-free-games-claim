// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { Platforms } from '@/entrypoints/enums/platforms';
import { FreeGame } from '@/entrypoints/types/freeGame';
import {
  gamesToNotify,
  NOTICE_LINES,
  noticeMessage,
  noticeableGames,
  nextNotifiedRecord,
  notificationsRequestToComplete,
  toggleNotifications,
} from './newGameNotice';
import { gameKey } from './newGames';

const NOW = new Date('2026-12-13T18:00:00Z');

function game(title: string, extra: Partial<FreeGame> = {}): FreeGame {
  return { title, platform: Platforms.Epic, link: `https://store.epicgames.com/en-US/p/${title.toLowerCase()}`, img: '', ...extra };
}

const notSkipped = () => false;

describe('noticeableGames', () => {
  it('keeps the games free now, available here and not skipped', () => {
    const games = [
      game('Free'),
      game('Claimed', { claimed: true }),
      game('Upcoming', { future: true }),
      game('Ended', { endDate: '2026-12-12T16:00:00Z' }),
      game('Blocked', { unavailable: true }),
      game('Skipped'),
    ];

    const kept = noticeableGames(games, (g) => g.title === 'Skipped', NOW);

    expect(kept.map((g) => g.title)).toEqual(['Free', 'Claimed']);
  });
});

describe('gamesToNotify', () => {
  // The record starts from what's listed when notices go on: those games are no news.
  it('names nothing while there is no record yet', () => {
    expect(gamesToNotify([game('A')], undefined)).toEqual([]);
    expect(gamesToNotify([game('A')], 'garbage')).toEqual([]);
  });

  it('names the games the record does not have, each once', () => {
    const known = game('Known');
    const fresh = game('Fresh');

    expect(gamesToNotify([known, fresh, fresh], [gameKey(known)])).toEqual([fresh]);
  });

  it('names nothing when every game is known', () => {
    const known = game('Known');
    expect(gamesToNotify([known], [gameKey(known)])).toEqual([]);
  });
});

describe('nextNotifiedRecord', () => {
  it('starts from the listed games, an empty list included', () => {
    expect(nextNotifiedRecord(undefined, [game('A')])).toEqual([gameKey(game('A'))]);
    expect(nextNotifiedRecord(undefined, [])).toEqual([]);
  });

  // A game that comes back must not be named again.
  it('keeps games that left the list and adds new ones after them', () => {
    const old = gameKey(game('Old'));
    expect(nextNotifiedRecord([old, 7], [game('New'), game('New')])).toEqual([old, gameKey(game('New'))]);
  });

  it('drops the oldest past 300', () => {
    const known = Array.from({ length: 300 }, (_, i) => `key-${i}`);
    const next = nextNotifiedRecord(known, [game('New')]);

    expect(next).toHaveLength(300);
    expect(next[0]).toBe('key-1');
    expect(next.at(-1)).toBe(gameKey(game('New')));
  });
});

describe('noticeMessage', () => {
  it('lists each game with its store, one per line', () => {
    const steam = game('Zi', { platform: Platforms.Steam });
    expect(noticeMessage([game('Horn'), steam])).toBe('Horn (Epic Games)\nZi (Steam)');
  });

  it(`names at most ${NOTICE_LINES} games`, () => {
    const games = Array.from({ length: NOTICE_LINES + 2 }, (_, i) => game(`Game ${i}`));
    expect(noticeMessage(games).split('\n')).toHaveLength(NOTICE_LINES);
  });
});

describe('toggleNotifications', () => {
  function permissions(answer: Promise<boolean>) {
    return { request: vi.fn(() => answer) };
  }

  it('turns off without asking', async () => {
    const setFlag = vi.fn();
    const api = permissions(Promise.resolve(true));

    expect(await toggleNotifications(false, setFlag, api, vi.fn(), false)).toBe('off');
    expect(setFlag).toHaveBeenCalledWith(false);
    expect(api.request).not.toHaveBeenCalled();
  });

  it('does nothing before the popup knows whether it may notify', async () => {
    const setFlag = vi.fn();
    expect(await toggleNotifications(true, setFlag, permissions(Promise.resolve(true)), vi.fn(), null)).toBe('notReady');
    expect(setFlag).not.toHaveBeenCalled();
  });

  it('turns on at once when the browser already allows notifications', async () => {
    const setFlag = vi.fn();
    const api = permissions(Promise.resolve(true));

    expect(await toggleNotifications(true, setFlag, api, vi.fn(), true)).toBe('granted');
    expect(setFlag).toHaveBeenCalledWith(true);
    expect(api.request).not.toHaveBeenCalled();
  });

  // Firefox may close the popup on its prompt: the background finishes a remembered request.
  it('asks for the permission, remembers the request and turns on once granted', async () => {
    const setFlag = vi.fn();
    const remember = vi.fn();
    const api = permissions(Promise.resolve(true));

    expect(await toggleNotifications(true, setFlag, api, remember, false)).toBe('granted');
    expect(api.request).toHaveBeenCalledWith({ permissions: ['notifications'] });
    expect(remember).toHaveBeenNthCalledWith(1, { requestedAt: expect.any(String) });
    expect(remember).toHaveBeenLastCalledWith(null);
    expect(setFlag).toHaveBeenCalledWith(true);
  });

  it('stays off when the user refuses', async () => {
    const setFlag = vi.fn();
    const remember = vi.fn();

    expect(await toggleNotifications(true, setFlag, permissions(Promise.resolve(false)), remember, false)).toBe('denied');
    expect(setFlag).not.toHaveBeenCalled();
    expect(remember).toHaveBeenLastCalledWith(null);
  });

  it('reports a request the browser would not make', async () => {
    const setFlag = vi.fn();
    const api = { request: vi.fn(() => { throw new Error('not declared'); }) };
    vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(await toggleNotifications(true, setFlag, api, vi.fn(), false)).toBe('failed');
    expect(setFlag).not.toHaveBeenCalled();
  });
});

describe('notificationsRequestToComplete', () => {
  const fresh = { requestedAt: '2026-12-13T17:59:00Z' };

  it('completes a fresh request once the browser allows notifications', () => {
    expect(notificationsRequestToComplete(fresh, true, NOW)).toBe(true);
  });

  it('leaves a request the browser did not grant', () => {
    expect(notificationsRequestToComplete(fresh, false, NOW)).toBe(false);
  });

  // More likely one refused while the popup was closed, which a later grant must not revive.
  it('leaves a request older than two minutes, and anything that is no request', () => {
    expect(notificationsRequestToComplete({ requestedAt: '2026-12-13T17:57:00Z' }, true, NOW)).toBe(false);
    expect(notificationsRequestToComplete(null, true, NOW)).toBe(false);
    expect(notificationsRequestToComplete({ requestedAt: 5 }, true, NOW)).toBe(false);
  });
});
