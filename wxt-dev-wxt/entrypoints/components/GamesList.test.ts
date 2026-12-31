import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { Platforms } from '../enums/platforms';
import { setStorageItem } from '../hooks/useStorage';
import type { NewGames } from '../hooks/useNewGames';
import type { FreeGame } from '../types/freeGame';
import GamesList from './GamesList';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLElement;

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

const noNewGames: NewGames = { isNew: () => false, count: 0 };

const game = (title: string, platform = Platforms.Steam, extra: Partial<FreeGame> = {}): FreeGame =>
  ({ title, platform, link: `https://example.com/${title}`, img: '', ...extra });

const hiding = (title: string, platform = Platforms.Steam) => ({ platform, link: `https://example.com/${title}`, title });

async function renderList(freeGames: FreeGame[]) {
  container = document.createElement('div');
  root = createRoot(container);
  act(() => root!.render(createElement(GamesList, { freeGames, newGames: noNewGames })));
  await settle();
}

const button = (label: string, scope: ParentNode = container) => scope.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

const titlesIn = (scope: ParentNode | null | undefined) =>
  [...(scope?.querySelectorAll('.game-title') ?? [])].map((e) => e.textContent);

const mainTitles = () => titlesIn(container.querySelector(':scope > .tab-content > .game-list'));

const section = (heading: RegExp) =>
  [...container.querySelectorAll('.folded-section')].find((e) => heading.test(e.querySelector('h2')?.textContent ?? ''));

const toggle = (heading: RegExp) => section(heading)!.querySelector<HTMLButtonElement>('.section-toggle')!;

const chip = (name: string) =>
  [...container.querySelectorAll<HTMLButtonElement>('.platform-filter .chip')]
    .find((e) => e.querySelector('[translate="no"]')?.textContent === name);

beforeEach(() => {
  fakeBrowser.reset();
  vi.spyOn(fakeBrowser.permissions, 'contains').mockResolvedValue(true as never);
  // fake-browser has no permissions events.
  const permissionEvent = { addListener: () => {}, removeListener: () => {} };
  vi.spyOn(fakeBrowser.permissions, 'onAdded', 'get').mockReturnValue(permissionEvent as never);
  vi.spyOn(fakeBrowser.permissions, 'onRemoved', 'get').mockReturnValue(permissionEvent as never);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.restoreAllMocks();
});

describe('GamesList hidden games', () => {
  it('moves a card to Hidden with Hide and back with Unhide', async () => {
    await renderList([game('A'), game('B'), game('C', Platforms.Epic)]);
    expect(mainTitles()).toEqual(['A', 'B', 'C']);
    expect(section(/^Hidden/)).toBeUndefined();

    const cardB = [...container.querySelectorAll('.game-card')].find((card) => titlesIn(card)[0] === 'B')!;
    act(() => button('Hide', cardB)!.click());
    await settle();

    expect(mainTitles()).toEqual(['A', 'C']);
    expect(section(/^Hidden \(1\)$/)).toBeDefined();
    act(() => toggle(/^Hidden/).click());
    expect(titlesIn(section(/^Hidden/))).toEqual(['B']);

    act(() => button('Unhide', section(/^Hidden/))!.click());
    await settle();

    expect(mainTitles()).toEqual(['A', 'B', 'C']);
    expect(section(/^Hidden/)).toBeUndefined();
  });

  it('takes a hidden upcoming game out of Coming next into Hidden', async () => {
    await setStorageItem('futureGames', [game('Later', Platforms.Epic, { future: true }), game('Soon', Platforms.Epic, { future: true })]);
    await setStorageItem('hiddenGames', [hiding('Later', Platforms.Epic)]);

    await renderList([game('A')]);

    expect(titlesIn(section(/^Coming next/))).toEqual(['Soon']);
    expect(button('Hide', section(/^Coming next/))).toBeNull();
    act(() => toggle(/^Hidden/).click());
    expect(titlesIn(section(/^Hidden/))).toEqual(['Later']);
  });

  it('filters the Hidden section with the store chips', async () => {
    await setStorageItem('hiddenGames', [hiding('B'), hiding('C', Platforms.Epic)]);
    await setStorageItem('visiblePlatforms', [Platforms.Epic]);

    await renderList([game('A'), game('B'), game('C', Platforms.Epic), game('D', Platforms.Epic)]);
    act(() => toggle(/^Hidden/).click());

    expect(mainTitles()).toEqual(['D']);
    expect(section(/^Hidden \(1\)$/)).toBeDefined();
    expect(titlesIn(section(/^Hidden/))).toEqual(['C']);

    act(() => chip('Steam')!.click());
    await settle();

    expect(mainTitles()).toEqual(['A', 'D']);
    expect(section(/^Hidden \(2\)$/)).toBeDefined();
    expect(titlesIn(section(/^Hidden/))).toEqual(['B', 'C']);
  });

  it('keeps a skipped game\'s reason on its hidden card', async () => {
    await setStorageItem('skipMature', true);
    await setStorageItem('hiddenGames', [hiding('Mature')]);

    await renderList([game('A'), game('Mature', Platforms.Steam, { traits: { contentDescriptorIds: [3] } })]);
    act(() => toggle(/^Hidden/).click());

    const hiddenCard = section(/^Hidden/)!.querySelector('.game-card')!;
    expect(hiddenCard.querySelector('.game-skipped')?.textContent).toBe('Skipped: mature content');
  });
});

describe('GamesList cards', () => {
  it('leaves the store\'s description out', async () => {
    await renderList([game('A', Platforms.Epic, { description: 'A long store description.' })]);
    expect(container.textContent).not.toContain('A long store description.');
  });

  it('folds Coming next with its heading', async () => {
    await setStorageItem('futureGames', [game('Soon', Platforms.Epic, { future: true })]);
    await renderList([game('A')]);
    expect(toggle(/^Coming next/).getAttribute('aria-expanded')).toBe('true');

    act(() => toggle(/^Coming next/).click());
    await settle();

    expect(titlesIn(section(/^Coming next/))).toEqual([]);
  });
});

describe('GamesList without a Steam game', () => {
  const LINE = 'No paid Steam game is free to keep right now.';
  const steamLine = () => container.querySelector('.steam-none')?.textContent ?? '';
  const checkedOk = { lastOkAt: '2026-12-31T08:00:00.000Z', lastError: null };

  it('says Steam has nothing to claim, and which games count, beside other stores\' games', async () => {
    await setStorageItem('steamHealth', checkedOk);
    await renderList([game('A', Platforms.Epic)]);
    expect(steamLine()).toContain(LINE);
    expect(container.querySelector('.steam-none .info-tip__button')?.getAttribute('aria-label')).toContain('Games that are always free, demos and DLC');
  });

  it('says it when no store has a game', async () => {
    await setStorageItem('steamHealth', checkedOk);
    await renderList([]);
    expect(steamLine()).toContain(LINE);
  });

  it('stays away while Steam lists a game, a hidden one included', async () => {
    await setStorageItem('steamHealth', checkedOk);
    await setStorageItem('hiddenGames', [hiding('A')]);
    await renderList([game('A')]);
    expect(steamLine()).toBe('');
  });

  it('stays away before Steam\'s first good check', async () => {
    await renderList([game('A', Platforms.Epic)]);
    expect(steamLine()).toBe('');
  });

  it('stays away when Steam\'s last check failed, even before the warning shows', async () => {
    await setStorageItem('steamHealth', { ...checkedOk, lastError: { problem: 'network', detail: '', at: '2026-12-31T09:00:00.000Z', since: '2026-12-31T09:00:00.000Z' } });
    await renderList([game('A', Platforms.Epic)]);
    expect(steamLine()).toBe('');
  });

  it('stays away while Steam is switched off or filtered out', async () => {
    await setStorageItem('steamHealth', checkedOk);
    await setStorageItem('steamCheck', false);
    await renderList([game('A', Platforms.Epic)]);
    expect(steamLine()).toBe('');

    await setStorageItem('steamCheck', true);
    await setStorageItem('visiblePlatforms', [Platforms.Epic]);
    await settle();
    expect(steamLine()).toBe('');
  });
});
