import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { useNewGames } from './useNewGames';
import { getStorageItem, setStorageItem } from './useStorage';
import { gameKey, SEEN_GAMES_KEY } from '../utils/newGames';
import { Platforms } from '../enums/platforms';
import { FreeGame } from '../types/freeGame';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

// The hook with the games the popup lists; rerender() swaps them.
function renderNewGames(initial: FreeGame[]) {
  const result = {} as { current: ReturnType<typeof useNewGames> };
  let games = initial;
  function Probe() {
    result.current = useNewGames(games);
    return null;
  }
  root = createRoot(document.createElement('div'));
  act(() => root!.render(createElement(Probe)));
  const rerender = (next: FreeGame[]) => {
    games = next;
    act(() => root!.render(createElement(Probe)));
  };
  return { result, rerender };
}

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

function game(id: string, overrides: Partial<FreeGame> = {}): FreeGame {
  return { title: id, platform: Platforms.Epic, link: `https://store.epicgames.com/p/${id}`, img: '', ...overrides };
}

beforeEach(() => {
  fakeBrowser.reset();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

describe('useNewGames', () => {
  it('tags nothing the first time, and remembers what it listed', async () => {
    const { result } = renderNewGames([game('a')]);
    await settle();

    expect(result.current.isNew(game('a'))).toBe(false);
    expect(result.current.count).toBe(0);
    expect(await getStorageItem(SEEN_GAMES_KEY)).toEqual([gameKey(game('a'))]);
  });

  it('tags a game the popup has not shown before, and only until it is opened again', async () => {
    await setStorageItem(SEEN_GAMES_KEY, [gameKey(game('a'))]);

    const first = renderNewGames([game('a'), game('b')]);
    await settle();
    expect(first.result.current.isNew(game('b'))).toBe(true);
    expect(first.result.current.isNew(game('a'))).toBe(false);
    expect(first.result.current.count).toBe(1);

    act(() => root!.unmount());
    const second = renderNewGames([game('a'), game('b')]);
    await settle();
    expect(second.result.current.count).toBe(0);
  });

  it('tags a game a check finds while the popup is open', async () => {
    await setStorageItem(SEEN_GAMES_KEY, [gameKey(game('a'))]);
    const { result, rerender } = renderNewGames([game('a')]);
    await settle();

    rerender([game('a'), game('c')]);
    await settle();

    expect(result.current.isNew(game('c'))).toBe(true);
    expect(await getStorageItem(SEEN_GAMES_KEY)).toEqual([gameKey(game('a')), gameKey(game('c'))]);
  });

  it('never tags an upcoming game', async () => {
    await setStorageItem(SEEN_GAMES_KEY, []);
    const { result } = renderNewGames([game('soon', { future: true })]);
    await settle();

    expect(result.current.isNew(game('soon', { future: true }))).toBe(false);
  });

  // The lists load one after another as the popup opens; a slower write of a
  // shorter list must not land last.
  it('keeps every game when the lists arrive in quick turns', async () => {
    await setStorageItem(SEEN_GAMES_KEY, []);
    const { rerender } = renderNewGames([]);
    await settle();

    rerender([game('a')]);
    rerender([game('a'), game('b')]);
    rerender([game('a'), game('b'), game('c')]);
    await settle();
    await settle();

    expect(await getStorageItem(SEEN_GAMES_KEY)).toEqual(['a', 'b', 'c'].map((id) => gameKey(game(id))));
  });
});
