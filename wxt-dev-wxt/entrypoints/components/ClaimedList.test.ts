import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { Platforms } from '../enums/platforms';
import { setStorageItem } from '../hooks/useStorage';
import { claimHistoryCsv, type ClaimRecord } from '../utils/claimHistory';
import ClaimedList from './ClaimedList';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLElement;

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

async function renderList() {
  container = document.createElement('div');
  root = createRoot(container);
  act(() => root!.render(createElement(ClaimedList)));
  await settle();
}

const record = (title: string, platform = Platforms.Steam): ClaimRecord => ({
  title,
  platform,
  link: `https://example.com/${title}`,
  claimedAt: '2026-12-10T10:00:00.000Z',
});

const hiding = (title: string, platform = Platforms.Steam) =>
  ({ platform, link: `https://example.com/${title}`, title });

const button = (label: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent === label);

const chip = (name: string) =>
  [...container.querySelectorAll<HTMLButtonElement>('.platform-filter .chip')]
    .find((e) => e.querySelector('[translate="no"]')?.textContent === name);

const iconButton = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) ?? undefined;

const toggle = () => container.querySelector<HTMLButtonElement>('.section-toggle');

const hiddenTitles = () => [...container.querySelectorAll('.folded-section .game-title')].map((e) => e.textContent);

beforeEach(() => fakeBrowser.reset());

afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

describe('ClaimedList hidden entries', () => {
  it('moves a hidden claim to the Hidden section and keeps it in the export', async () => {
    const history = [record('A'), record('B')];
    await setStorageItem('claimHistory', history);
    await setStorageItem('hiddenGames', [hiding('B')]);

    await renderList();
    const months = () => [...container.querySelectorAll('.claimed-month .game-title')].map((e) => e.textContent);
    expect(months()).toEqual(['A']);
    expect(iconButton('Unhide')).toBeUndefined();

    act(() => toggle()!.click());
    expect(container.textContent).toContain('Hidden (1)');
    const hiddenRows = [...container.querySelectorAll('.folded-section .game-title')].map((e) => e.textContent);
    expect(hiddenRows).toEqual(['B']);
    expect(iconButton('Unhide')).toBeDefined();
    expect(months()).toEqual(['A']);

    expect(claimHistoryCsv(history)).toContain('A');
    expect(claimHistoryCsv(history)).toContain('B');
  });

  it('keeps counting a hidden claim in the store total', async () => {
    await setStorageItem('claimHistory', [record('A'), record('B'), record('C', Platforms.Epic)]);
    await setStorageItem('hiddenGames', [hiding('B')]);

    await renderList();

    expect(chip('Steam')?.querySelector('.chip-total')?.textContent?.trim()).toBe('2');
    expect(chip('Epic')?.querySelector('.chip-total')?.textContent?.trim()).toBe('1');
  });

  it('applies the store chips to the Hidden section', async () => {
    await setStorageItem('claimHistory', [record('A'), record('B'), record('C', Platforms.Epic), record('D', Platforms.Epic)]);
    await setStorageItem('hiddenGames', [hiding('B'), hiding('C', Platforms.Epic)]);
    await setStorageItem('claimedVisiblePlatforms', [Platforms.Epic]);

    await renderList();
    act(() => toggle()!.click());

    expect(container.textContent).toContain('Hidden (1)');
    expect(hiddenTitles()).toEqual(['C']);

    act(() => chip('Steam')!.click());
    await settle();

    expect(container.textContent).toContain('Hidden (2)');
    expect(hiddenTitles()).toEqual(['B', 'C']);
  });

  it('hides a claim with the row button and brings it back with Unhide', async () => {
    await setStorageItem('claimHistory', [record('A'), record('B')]);

    await renderList();
    act(() => iconButton('Hide')!.click());
    await settle();
    expect(container.textContent).toContain('Hidden (1)');

    act(() => toggle()!.click());
    act(() => iconButton('Unhide')!.click());
    await settle();
    expect(container.textContent).not.toContain('Hidden (');
  });

  it('applies the title search to the Hidden section', async () => {
    const many = Array.from({ length: 20 }, (_, i) => record(`Game${i}`));
    await setStorageItem('claimHistory', [...many, record('Zeta')]);
    await setStorageItem('hiddenGames', [hiding('Zeta'), hiding('Game1')]);

    await renderList();
    expect(container.textContent).toContain('Hidden (2)');

    const search = container.querySelector('input[type="search"]') as HTMLInputElement;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      setValue.call(search, 'zet');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });

    expect(container.textContent).toContain('Hidden (1)');
  });
});
