import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import SiteAccessNotice from '@/entrypoints/components/SiteAccessNotice.tsx';
import backgroundDefinition from '@/entrypoints/background.ts';
import { Platforms } from '@/entrypoints/enums/platforms.ts';
import { setStorageItem } from '@/entrypoints/hooks/useStorage.ts';
import * as safari from '@/entrypoints/utils/safari.ts';
import { choosePrompt, hidesDonateButton, whatsNewHasDonate } from '@/entrypoints/utils/sponsorPrompt.ts';
import { setUninstallPage } from '@/entrypoints/utils/uninstallPage.ts';
import { WHATS_NEW_VERSION } from '@/entrypoints/utils/whatsNew.ts';

const { INSTALL_STORE_ORIGINS, storesWithoutAccess } = safari;
const background = backgroundDefinition as unknown as {
  listGamesAfterInstall(): Promise<void>;
  handleEpicSiteGranted(added: { origins: string[] }): Promise<void>;
};
const EPIC = INSTALL_STORE_ORIGINS[Platforms.Epic];
const STEAM = INSTALL_STORE_ORIGINS[Platforms.Steam];
const event = () => ({ addListener: vi.fn(), removeListener: vi.fn() });

let granted: Set<string>;
const request = vi.fn(async (_permissions: { origins: string[] }) => true);

beforeEach(() => {
  fakeBrowser.reset();
  request.mockClear();
  granted = new Set();
  vi.spyOn(safari, 'isSafari').mockReturnValue(true);
  Object.assign(fakeBrowser.permissions, {
    contains: async ({ origins = [] }: { origins?: string[] }) => origins.every((origin) => granted.has(origin)),
    request, onAdded: event(), onRemoved: event(),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('storesWithoutAccess', () => {
  it('names a store until every one of its sites is allowed', async () => {
    granted = new Set([EPIC[0], ...STEAM]);

    expect(await storesWithoutAccess([Platforms.Epic, Platforms.Steam], fakeBrowser.permissions as never)).toEqual([Platforms.Epic]);
  });
});

describe('SiteAccessNotice', () => {
  let root: Root;
  let host: HTMLElement;
  const show = async () => {
    host = document.createElement('div');
    root = createRoot(host);
    await act(async () => root.render(createElement(SiteAccessNotice)));
    await act(async () => { await new Promise((done) => setTimeout(done, 10)); });
  };
  afterEach(() => act(() => root.unmount()));

  it('asks for the sites of every store that is on, in one request', async () => {
    await show();
    act(() => host.querySelector('button')!.click());

    expect(request).toHaveBeenCalledWith({ origins: [...EPIC, ...STEAM] });
  });

  it('leaves out a store that is off', async () => {
    await setStorageItem('steamCheck', false);
    await show();
    act(() => host.querySelector('button')!.click());

    expect(request).toHaveBeenCalledWith({ origins: [...EPIC] });
  });

  it('shows nothing once the sites are allowed', async () => {
    granted = new Set([...EPIC, ...STEAM]);
    await show();

    expect(host.innerHTML).toBe('');
  });
});

describe('the Safari build', () => {
  const state = {
    claimedCount: 50, reviewAnswer: 'rated', reviewAnsweredAt: 0, sponsorAnswer: null, sponsorAnsweredAt: null,
    sponsorClaimed: null, firstShown: null, whatsNewSeen: WHATS_NEW_VERSION, welcomePending: false,
    now: Date.UTC(2026, 11, 29), env: { isFirefox: false, extensionId: 'x' },
  };

  it('never asks for a donation', () => {
    expect([choosePrompt(state), whatsNewHasDonate(50), hidesDonateButton(null, 50)]).toEqual([null, false, true]);

    vi.mocked(safari.isSafari).mockReturnValue(false);
    expect([choosePrompt(state), whatsNewHasDonate(50), hidesDonateButton(null, 50)]).toEqual(['sponsor', true, false]);
  });

  it('has no uninstall page', async () => {
    const setUninstallURL = vi.fn();
    Object.assign(fakeBrowser.runtime, { setUninstallURL });
    await setUninstallPage();

    expect(setUninstallURL).not.toHaveBeenCalled();
  });

  it("lists Epic's games once its site is allowed, not for another store's", async () => {
    const list = vi.spyOn(background, 'listGamesAfterInstall').mockResolvedValue();
    await background.handleEpicSiteGranted({ origins: [...STEAM] });
    expect(list).not.toHaveBeenCalled();

    await background.handleEpicSiteGranted({ origins: [...EPIC] });
    expect(list).toHaveBeenCalledOnce();
  });
});
