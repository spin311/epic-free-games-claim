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

// List-only mode lists without signing in: a recorded sign-out is no warning there (Dec 21 2026).
describe('in list-only mode', () => {
  it('shows no sign-in notice above the tabs', async () => {
    await setStorageItem('epicLoggedIn', false);
    await setStorageItem('listOnly', true);

    const container = await render(createElement(SignInNotice));

    expect(container.querySelector('.sign-in-notice')).toBeNull();
  });

  it("keeps a store's Log in link in Settings, without the warning colour", async () => {
    await setStorageItem('listOnly', true);

    const container = await render(createElement(LoginStatus, { state: false, loginUrl: 'https://www.fab.com/', platform: Platforms.Fab }));

    const link = container.querySelector('a.login-status')!;
    expect(link.classList.contains('logged-out')).toBe(false);
    expect(link.classList.contains('unchecked')).toBe(true);
  });

  it("shows both for a store whose card was claimed in the last day, since that claim needs the sign-in", async () => {
    await setStorageItem('fabLoggedIn', false);
    await setStorageItem('fabCheck', true);
    await setStorageItem('listOnly', true);
    await setStorageItem('cardClaimAt', { [Platforms.Fab]: new Date().toISOString() });

    const notice = await render(createElement(SignInNotice));
    expect(notice.querySelector('.sign-in-notice')?.textContent).toContain('Fab');
    act(() => root?.unmount());

    const status = await render(createElement(LoginStatus, { state: false, loginUrl: 'https://www.fab.com/', platform: Platforms.Fab }));
    expect(status.querySelector('a.login-status')!.classList.contains('logged-out')).toBe(true);
  });

  it('shows the notice as before with list-only mode off', async () => {
    await setStorageItem('epicLoggedIn', false);

    const notice = await render(createElement(SignInNotice));
    expect(notice.querySelector('.sign-in-notice')).not.toBeNull();
  });
});


describe('while Epic keeps signing the user out', () => {
  beforeEach(async () => {
    await setStorageItem('epicLoggedIn', false);
    await setStorageItem('epicSignOuts', ['2026-12-19T15:00:00.000Z', '2026-12-20T15:00:00.000Z']);
  });

  it('offers to sign in automatically, and says so once it is on', async () => {
    const notice = await render(createElement(SignInNotice));

    act(() => notice.querySelector<HTMLButtonElement>('.sign-in-notice__hint button')!.click());
    await settle();

    expect(await getStorageItem('epicAccountSelect')).toBe(true);
    expect(notice.querySelector('.sign-in-notice__hint button')).toBeNull();
    expect(notice.querySelector('.sign-in-notice__hint')?.textContent).toContain('Automatic sign-in is on');
  });

  it('asks for access to the sign-in page first, and stays off when refused', async () => {
    vi.spyOn(fakeBrowser.permissions, 'contains').mockResolvedValue(false as never);
    const request = vi.spyOn(fakeBrowser.permissions, 'request').mockResolvedValue(false as never);
    const notice = await render(createElement(SignInNotice));

    act(() => notice.querySelector<HTMLButtonElement>('.sign-in-notice__hint button')!.click());
    await settle();

    expect(request).toHaveBeenCalledWith({ origins: ['https://www.epicgames.com/id/*'] });
    expect(await getStorageItem('epicAccountSelect')).not.toBe(true);
  });
});
