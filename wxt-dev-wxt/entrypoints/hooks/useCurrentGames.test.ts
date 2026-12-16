import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { Platforms } from '../enums/platforms';
import { setStorageItem } from './useStorage';
import { FreeGame } from '../types/freeGame';
import { ACCESS_GROUP_ORIGINS } from '../utils/optionalAccess';
import { useCurrentGames, useUpcomingGames } from './useCurrentGames';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let grantedOrigins: string[] = [];

function renderHook<R>(hook: () => R): { current: R } {
  const result = {} as { current: R };
  function Probe() {
    result.current = hook();
    return null;
  }
  root = createRoot(document.createElement('div'));
  act(() => root!.render(createElement(Probe)));
  return result;
}

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

const game = (title: string, platform: Platforms, extra: Partial<FreeGame> = {}): FreeGame =>
  ({ title, platform, link: `https://example.com/${title}`, img: '', ...extra });

beforeEach(async () => {
  fakeBrowser.reset();
  grantedOrigins = [];
  vi.spyOn(fakeBrowser.permissions, 'contains').mockImplementation((async (request: { origins?: string[] }) =>
      (request.origins ?? []).every((origin) => grantedOrigins.includes(origin))) as never);
  // fake-browser has no permissions events.
  const permissionEvent = { addListener: () => {}, removeListener: () => {} };
  vi.spyOn(fakeBrowser.permissions, 'onAdded', 'get').mockReturnValue(permissionEvent as never);
  vi.spyOn(fakeBrowser.permissions, 'onRemoved', 'get').mockReturnValue(permissionEvent as never);
  await setStorageItem('epicGames', [game('Alpha', Platforms.Epic)]);
  await setStorageItem('steamGames', [game('Gamma', Platforms.Steam)]);
  await setStorageItem('gogGames', [game('Omega', Platforms.GOG)]);
  await setStorageItem('futureGames', [game('Later', Platforms.Epic, { future: true })]);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.restoreAllMocks();
});

const titles = (games: FreeGame[]) => games.map((g) => g.title);

describe('useCurrentGames', () => {
  it('lists Epic and Steam by default, and no store that is off by default', async () => {
    const result = renderHook(useCurrentGames);
    await settle();

    expect(titles(result.current)).toEqual(['Alpha', 'Gamma']);
  });

  // Settings decide which stores the popup lists; the chips only pick among them.
  it('leaves out a store switched off in Settings', async () => {
    await setStorageItem('epicCheck', false);

    const result = renderHook(useCurrentGames);
    await settle();

    expect(titles(result.current)).toEqual(['Gamma']);
  });

  it('lists a store that needs site access only once it is granted', async () => {
    await setStorageItem('gogCheck', true);
    const withoutAccess = renderHook(useCurrentGames);
    await settle();
    expect(titles(withoutAccess.current)).not.toContain('Omega');
    act(() => root?.unmount());

    grantedOrigins = [...ACCESS_GROUP_ORIGINS.gog];
    const withAccess = renderHook(useCurrentGames);
    await settle();
    expect(titles(withAccess.current)).toContain('Omega');
  });
});

describe('useUpcomingGames', () => {
  it('leaves out a store switched off in Settings', async () => {
    const shown = renderHook(useUpcomingGames);
    await settle();
    expect(titles(shown.current)).toEqual(['Later']);
    act(() => root?.unmount());

    await setStorageItem('epicCheck', false);
    const hidden = renderHook(useUpcomingGames);
    await settle();
    expect(titles(hidden.current)).toEqual([]);
  });
});

describe('useCurrentGames with Fab', () => {
  const fabGames = [game('Asset1', Platforms.Fab), game('Asset2', Platforms.Fab), game('Asset3', Platforms.Fab)];

  it('lists Fab assets only while Epic and Fab are on with fab.com granted', async () => {
    await setStorageItem('fabGames', fabGames);

    const off = renderHook(useCurrentGames);
    await settle();
    expect(titles(off.current)).not.toContain('Asset1');
    act(() => root?.unmount());

    await setStorageItem('fabCheck', true);
    const withoutAccess = renderHook(useCurrentGames);
    await settle();
    expect(titles(withoutAccess.current)).not.toContain('Asset1');
    act(() => root?.unmount());

    grantedOrigins = [...ACCESS_GROUP_ORIGINS.fab];
    const on = renderHook(useCurrentGames);
    await settle();
    expect(titles(on.current).filter((title) => title.startsWith('Asset'))).toHaveLength(3);
    act(() => root?.unmount());

    await setStorageItem('epicCheck', false);
    const epicOff = renderHook(useCurrentGames);
    await settle();
    expect(titles(epicOff.current)).not.toContain('Asset1');
  });
});
