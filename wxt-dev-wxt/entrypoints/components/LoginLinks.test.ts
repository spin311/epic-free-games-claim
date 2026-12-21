import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { Platforms } from '@/entrypoints/enums/platforms.ts';
import { getStorageItem, setStorageItem } from '@/entrypoints/hooks/useStorage.ts';
import { LOGIN_LINK_OPENED_KEY } from '@/entrypoints/utils/loginState.ts';
import LoginStatus from './LoginStatus';
import SignInNotice from './SignInNotice';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

async function render(element: ReturnType<typeof createElement>) {
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(element));
  await settle();
  return container;
}

async function clickLogIn(container: HTMLElement) {
  const link = container.querySelector<HTMLAnchorElement>('a[target="_blank"]')!;
  // jsdom doesn't open tabs: only the click handler matters here.
  link.addEventListener('click', (event) => event.preventDefault());
  act(() => link.click());
  await settle();
}

beforeEach(() => {
  fakeBrowser.reset();
  vi.spyOn(fakeBrowser.permissions, 'contains').mockResolvedValue(true as never);
  // fake-browser has no permissions events.
  const permissionEvent = { addListener: vi.fn(), removeListener: vi.fn() };
  vi.spyOn(fakeBrowser.permissions, 'onAdded', 'get').mockReturnValue(permissionEvent as never);
  vi.spyOn(fakeBrowser.permissions, 'onRemoved', 'get').mockReturnValue(permissionEvent as never);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-21T15:00:00.000Z'));
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a Log in link', () => {
  it('stamps when it was opened, from Settings', async () => {
    const container = await render(createElement(LoginStatus, { state: false, loginUrl: 'https://www.fab.com/', platform: Platforms.Fab }));

    await clickLogIn(container);

    expect(await getStorageItem(LOGIN_LINK_OPENED_KEY)).toEqual({ platform: Platforms.Fab, at: '2026-12-21T15:00:00.000Z' });
  });

  it('stamps when it was opened, from the notice above the tabs', async () => {
    await setStorageItem('epicLoggedIn', false);
    const container = await render(createElement(SignInNotice));

    await clickLogIn(container);

    expect(await getStorageItem(LOGIN_LINK_OPENED_KEY)).toEqual({ platform: Platforms.Epic, at: '2026-12-21T15:00:00.000Z' });
  });
});
