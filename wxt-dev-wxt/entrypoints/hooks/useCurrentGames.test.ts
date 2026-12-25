import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import GamesList from '../components/GamesList';
import { useCurrentGames } from './useCurrentGames';
import { setStorageItem } from './useStorage';
import { Platforms } from '../enums/platforms';
import { FreeGame } from '../types/freeGame';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLElement;
let hasAccess: boolean;

// The Free Games tab as App shows it.
function FreeGamesTab() {
  return createElement(GamesList, { freeGames: useCurrentGames(), newGames: { isNew: () => false, count: 0 } });
}

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

async function openTab() {
  root = createRoot(container);
  act(() => root!.render(createElement(FreeGamesTab)));
  await settle();
}

const shownTitles = () => [...container.querySelectorAll('.game-title > [translate]')].map((title) => title.textContent);

function game(title: string, platform: Platforms, overrides: Partial<FreeGame> = {}): FreeGame {
  return { title, platform, link: `https://example.com/${title}`, img: '', ...overrides };
}

beforeEach(async () => {
  fakeBrowser.reset();
  container = document.createElement('div');
  hasAccess = true;
  // fake-browser has no `permissions`.
  const permissionEvent = { addListener: () => {}, removeListener: () => {} };
  vi.spyOn(fakeBrowser.permissions, 'contains').mockImplementation((async () => hasAccess) as never);
  vi.spyOn(fakeBrowser.permissions, 'onAdded', 'get').mockReturnValue(permissionEvent as never);
  vi.spyOn(fakeBrowser.permissions, 'onRemoved', 'get').mockReturnValue(permissionEvent as never);

  await setStorageItem('epicGames', [game('epic', Platforms.Epic)]);
  await setStorageItem('futureGames', [game('epic-soon', Platforms.Epic, { future: true })]);
  await setStorageItem('steamGames', [game('steam', Platforms.Steam)]);
  await setStorageItem('gogGames', [game('gog', Platforms.GOG)]);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.restoreAllMocks();
});

describe('Free Games tab', () => {
  // The background lists Epic and Steam even while they're off (#476).
  it("leaves out a store that's off, its upcoming games included", async () => {
    await setStorageItem('epicCheck', false);
    await openTab();

    expect(shownTitles()).toEqual(['steam']);
  });

  it('shows Epic and Steam by default, and follows a switch changed while the popup is open', async () => {
    await openTab();
    expect(shownTitles()).toEqual(['epic', 'steam', 'epic-soon']);

    await act(() => setStorageItem('epicCheck', false));
    expect(shownTitles()).toEqual(['steam']);

    await act(() => setStorageItem('epicCheck', true));
    expect(shownTitles()).toEqual(['epic', 'steam', 'epic-soon']);
  });

  it('shows a store that needs site access only with that access', async () => {
    await setStorageItem('gogCheck', true);
    await openTab();
    expect(shownTitles()).toContain('gog');

    act(() => root!.unmount());
    hasAccess = false;
    await openTab();
    expect(shownTitles()).toEqual(['epic', 'steam', 'epic-soon']);
  });
});
