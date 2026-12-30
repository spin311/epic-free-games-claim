// @vitest-environment node
// Kept out of entrypoints/ so WXT doesn't take it for a second "background" entrypoint.
// Node env avoids the esbuild/jsdom clash from importing background.ts.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { background, LOGIN_RECHECK_AT_KEY } from '../background';
import { LOGIN_LINK_OPENED_KEY } from '../utils/loginState';
import { areDatesDifferent } from '../utils/scheduling';
import { Platforms } from '../enums/platforms';
import { getStorageItem, setStorageItem } from '../hooks/useStorage';
import { INDIEGALA_WHEEL_URL } from '../utils/indieGalaWheel';
import { ExternalPlatform, PRIME_GAMING_HOME_URL } from '../utils/primeGamingGiveaway';
import { GOG_HOME_URL, fetchGiveaway } from '../utils/gogGiveaway';
import { fetchFreebiesPage, INDIEGALA_FREEBIES_URL } from '../utils/indieGalaGiveaway';
import { AccessGroup } from '../utils/optionalAccess';
import { fetchWithRetry } from '../utils/network';
import * as health from '../utils/health';
import { activeProblem, HEALTH_KEYS, healthKey, PlatformHealth, recordHealthError, recordHealthOk, setAsideHealth } from '../utils/health';
import type { FreeGame } from '../types/freeGame';
import { NetworkError, StoreChangedError, StoreRefusedError } from '../utils/network';
import { LUNA_REGION_CHECKED_AT_KEY, PRIME_REGIONAL_HOST_KEY } from '../utils/primeGamingApi';
import { WHATS_NEW_SEEN_KEY, WHATS_NEW_VERSION } from '../utils/whatsNew';
import { readActivityLog } from '../utils/activityLog';
import { storage } from '#imports';
import { t } from '../utils/i18n';
import { LAST_CHECK_AT_KEY } from '../utils/newGames';
import { CLAIM_PROGRESS_KEY, EPIC_NEXT_CLAIM_AT_KEY } from '../utils/claimProgress';
import { FAB_BLADE_URL, FAB_FREE_PAGE_URL, fabListingUid } from '../utils/fabGiveaway';
import { FAB_CHECKOUT_FLAG } from '../utils/fabCheckout';
import { epicExtraSources, type EpicExtras } from '../utils/epicExtras';
import { fabRequestInMainWorld, type FabPageRequest, type FabPageResponse } from '../utils/fabPageRequest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Passthrough spies: only the recheckLogins suite swaps in answers.
vi.mock('../utils/gogGiveaway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/gogGiveaway')>();
  return { ...actual, fetchGiveaway: vi.fn(actual.fetchGiveaway) };
});
vi.mock('../utils/indieGalaGiveaway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/indieGalaGiveaway')>();
  return { ...actual, fetchFreebiesPage: vi.fn(actual.fetchFreebiesPage) };
});

// fake-browser has no `permissions`, `scripting` or toolbar badge. Every optional host
// reads as granted by default; the access tests narrow it per runner via readGrantedAccess.
beforeEach(() => {
  // Not in fake-browser either; the lifecycle suites below read what it was given.
  vi.spyOn(fakeBrowser.runtime, 'setUninstallURL' as never).mockResolvedValue(undefined as never);
  // getManifest throws in fake-browser; the uninstall address reads the version from it.
  vi.spyOn(fakeBrowser.runtime, 'getManifest' as never).mockReturnValue({ version: '4.1.0' } as never);
  vi.spyOn(fakeBrowser.permissions, 'contains').mockResolvedValue(true as never);
  vi.spyOn(fakeBrowser.action, 'setBadgeText' as never).mockResolvedValue(undefined as never);
  vi.spyOn(fakeBrowser.action, 'setBadgeBackgroundColor' as never).mockResolvedValue(undefined as never);
});

function withAccess(runner: { readGrantedAccess: () => Promise<ReadonlySet<AccessGroup>> }, groups: AccessGroup[]) {
  runner.readGrantedAccess = async () => new Set(groups);
}

describe('handleInstall', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    // The install opens a tab; calls and stubs from one test must not leak into the next.
    vi.spyOn(fakeBrowser.tabs, 'create').mockReset().mockResolvedValue({} as never);
  });

  // A fresh install claims nothing: the user logs in to the stores first, and
  // the first claim is a one-shot alarm 30 minutes later.
  it("leaves Epic's other 100%-off games off on a new install, before anything is listed", async () => {
    fakeBrowser.reset();
    vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({} as never);
    const runner = Object.create(background);
    let atListing: unknown;
    runner.listGamesAfterInstall = async () => { atListing = await getStorageItem('epicSalesCheck'); };

    await runner.handleInstall({ reason: 'install' });

    expect(atListing).toBe(false);
  });

  // Safari keeps an extension's data through a reinstall.
  it("keeps a stored choice about Epic's other 100%-off games on a reinstall", async () => {
    fakeBrowser.reset();
    vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({} as never);
    await setStorageItem('epicSalesCheck', true);
    const runner = Object.create(background);
    runner.listGamesAfterInstall = async () => {};

    await runner.handleInstall({ reason: 'install' });

    expect(await getStorageItem('epicSalesCheck')).toBe(true);
  });

  it("leaves Epic's other 100%-off games on for someone who updates", async () => {
    fakeBrowser.reset();

    await Object.create(background).handleInstall({ reason: 'update', previousVersion: '4.4.1' });

    expect(await getStorageItem('epicSalesCheck')).toBeNull();
  });

  it('claims nothing at install', async () => {
    const runner = Object.create(background);
    let claims = 0;
    runner.getFreeGamesAndSetOpenedFlag = async () => { claims++; };
    runner.getFreeGamesList = async () => { claims++; };
    runner.listGamesAfterInstall = async () => {};

    await runner.handleInstall({ reason: 'install' });

    expect(claims).toBe(0);
    expect(await getStorageItem('lastOpened')).toBeNull();
    // The version stub reaches setUninstallPage's success path, not its catch.
    expect(fakeBrowser.runtime.setUninstallURL).toHaveBeenCalledWith(expect.stringContaining('&v=4.1.0&'));
  });

  it('waits 30 minutes from install', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-04T10:00:00Z'));
    const runner = Object.create(background);
    runner.listGamesAfterInstall = async () => {};

    await runner.handleInstall({ reason: 'install' });
    vi.useRealTimers();

    expect(await getStorageItem('firstClaimAt')).toBe('2026-12-04T10:30:00.000Z');
    expect((await fakeBrowser.alarms.get('firstClaim'))?.scheduledTime).toBe(Date.parse('2026-12-04T10:30:00.000Z'));
    expect(await getStorageItem('welcomePending')).toBe(true);
  });

  it('opens the setup section of the website', async () => {
    const create = vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({} as never);
    const runner = Object.create(background);
    runner.listGamesAfterInstall = async () => {};

    await runner.handleInstall({ reason: 'install' });

    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({ url: 'https://svitspindler.com/free-game-claimer?welcome=1#setup', active: true });
  });

  it("opens the setup section in the popup's language when it has a translation", async () => {
    const englishGetMessage = fakeBrowser.i18n.getMessage;
    const getMessage = vi.spyOn(fakeBrowser.i18n, 'getMessage').mockImplementation(((name: string, substitutions?: string | string[]) =>
      name === 'catalogLocale' ? 'zh_CN' : englishGetMessage(name, substitutions)) as typeof englishGetMessage);
    const create = vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({} as never);
    const runner = Object.create(background);
    runner.listGamesAfterInstall = async () => {};

    try {
      await runner.handleInstall({ reason: 'install' });
    } finally {
      getMessage.mockRestore();
    }

    expect(create).toHaveBeenCalledWith({ url: 'https://svitspindler.com/free-game-claimer?welcome=1&lang=zh-CN#setup', active: true });
  });

  it('still lists and schedules when the tab cannot open', async () => {
    vi.spyOn(fakeBrowser.tabs, 'create').mockRejectedValue(new Error('no window') as never);
    const runner = Object.create(background);
    let listed = 0;
    runner.listGamesAfterInstall = async () => { listed++; };

    await runner.handleInstall({ reason: 'install' });

    expect(listed).toBe(1);
    expect(await getStorageItem('firstClaimAt')).not.toBeNull();
  });

  describe('uninstall address', () => {
    const uninstallUrl = (installed?: string) =>
      'https://svitspindler.com/uninstall?extension=Free+Game+Claimer&v=4.1.0&browser=chrome&lang=en-US' +
      (installed ? `&installed=${installed}` : '');

    beforeEach(() => {
      // One spy per test: calls from the global stub must not count.
      vi.mocked(fakeBrowser.runtime.setUninstallURL).mockClear();
    });

    it('is set on install with today as the install date, before the welcome tab opens', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-04T23:30:00Z'));
      const order: string[] = [];
      const set = vi.spyOn(fakeBrowser.runtime, 'setUninstallURL' as never).mockImplementation((async () => { order.push('uninstall'); }) as never);
      vi.spyOn(fakeBrowser.tabs, 'create').mockImplementation((async () => { order.push('tab'); return {}; }) as never);
      const runner = Object.create(background);
      runner.listGamesAfterInstall = async () => {};

      await runner.handleInstall({ reason: 'install' });
      vi.useRealTimers();

      expect(set).toHaveBeenCalledExactlyOnceWith(uninstallUrl('2026-12-04'));
      expect(order).toEqual(['uninstall', 'tab']);
      expect(await getStorageItem('installedOn')).toBe('2026-12-04');
    });

    it('is set again on an update with the saved date, and opens no tab', async () => {
      await setStorageItem('installedOn', '2026-11-20');
      const set = vi.spyOn(fakeBrowser.runtime, 'setUninstallURL' as never).mockResolvedValue(undefined as never);
      const create = vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({} as never);
      const runner = Object.create(background);

      await runner.handleInstall({ reason: 'update', previousVersion: '4.0.0' });

      expect(set).toHaveBeenCalledExactlyOnceWith(uninstallUrl('2026-11-20'));
      expect(create).not.toHaveBeenCalled();
    });

    it('leaves installed out for a user who updated from before the date was saved', async () => {
      const set = vi.spyOn(fakeBrowser.runtime, 'setUninstallURL' as never).mockResolvedValue(undefined as never);
      const runner = Object.create(background);

      await runner.handleInstall({ reason: 'update', previousVersion: '3.6.0' });

      expect(set).toHaveBeenCalledExactlyOnceWith(uninstallUrl());
      expect(String(set.mock.calls[0][0])).not.toContain('undefined');
    });

    it('is set again when the browser starts', async () => {
      await setStorageItem('installedOn', '2026-11-20');
      const set = vi.spyOn(fakeBrowser.runtime, 'setUninstallURL' as never).mockResolvedValue(undefined as never);
      const create = vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({} as never);
      const runner = Object.create(background);
      runner.checkIfActiveAndDue = async () => {};

      await runner.handleStartup();

      expect(set).toHaveBeenCalledExactlyOnceWith(uninstallUrl('2026-11-20'));
      expect(create).not.toHaveBeenCalled();
    });

    it('still lists, schedules and opens the tab when the browser refuses the address', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(fakeBrowser.runtime, 'setUninstallURL' as never).mockRejectedValue(new Error('not supported') as never);
      const create = vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({} as never);
      const runner = Object.create(background);
      let listed = 0;
      runner.listGamesAfterInstall = async () => { listed++; };

      await expect(runner.handleInstall({ reason: 'install' })).resolves.toBeUndefined();

      expect(listed).toBe(1);
      expect(create).toHaveBeenCalledTimes(1);
      expect(errors).toHaveBeenCalled();
      errors.mockRestore();
    });
  });

  it('lists the games after install', async () => {
    const runner = Object.create(background);
    let listed = 0;
    runner.listGamesAfterInstall = async () => { listed++; };

    await runner.handleInstall({ reason: 'install' });

    expect(listed).toBe(1);
  });

  it('opens nothing on an update', async () => {
    vi.spyOn(fakeBrowser.action, 'setBadgeText').mockResolvedValue(undefined as never);
    vi.spyOn(fakeBrowser.action, 'setBadgeBackgroundColor').mockResolvedValue(undefined as never);
    const create = vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({} as never);
    const runner = Object.create(background);

    await runner.handleInstall({ reason: 'update', previousVersion: '4.0.0' });

    expect(create).not.toHaveBeenCalled();
    expect(await getStorageItem('firstClaimAt')).toBeNull();
  });

  it('only sets the update badge on an update, never triggers a check', async () => {
    // fake-browser doesn't implement action.setBadgeText/setBadgeBackgroundColor.
    vi.spyOn(fakeBrowser.action, 'setBadgeText').mockResolvedValue(undefined as never);
    vi.spyOn(fakeBrowser.action, 'setBadgeBackgroundColor').mockResolvedValue(undefined as never);

    const runner = Object.create(background);
    let calls = 0;
    runner.getFreeGamesAndSetOpenedFlag = async () => { calls++; };

    runner.handleInstall({ reason: 'update' });
    await new Promise(process.nextTick);

    expect(calls).toBe(0);
  });

  // A new user has nothing to compare with: "what's new" is for updates.
  it("marks this release's notes as seen on a fresh install, before the games are listed", async () => {
    const runner = Object.create(background);
    let seenAtCheck: unknown = 'not checked';
    runner.listGamesAfterInstall = async () => {
      seenAtCheck = await getStorageItem(WHATS_NEW_SEEN_KEY);
    };

    await runner.handleInstall({ reason: 'install' });

    expect(await getStorageItem(WHATS_NEW_SEEN_KEY)).toBe(WHATS_NEW_VERSION);
    // The listing can run for minutes; the popup may open meanwhile.
    expect(seenAtCheck).toBe(WHATS_NEW_VERSION);
  });

  it('still schedules the first claim when the notes cannot be marked seen', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const set = vi.spyOn(fakeBrowser.storage.local, 'set').mockRejectedValueOnce(new Error('quota') as never);
    const runner = Object.create(background);
    let listed = 0;
    runner.listGamesAfterInstall = async () => { listed++; };

    await runner.handleInstall({ reason: 'install' });

    expect(listed).toBe(1);
    expect(await fakeBrowser.alarms.get('firstClaim')).toBeDefined();
    expect(errors).toHaveBeenCalled();
    set.mockRestore();
    errors.mockRestore();
  });

  // So a report shows when an update happened, next to what went wrong after it.
  it('logs an install and an update with their versions', async () => {
    vi.spyOn(fakeBrowser.action, 'setBadgeText').mockResolvedValue(undefined as never);
    vi.spyOn(fakeBrowser.action, 'setBadgeBackgroundColor').mockResolvedValue(undefined as never);
    vi.spyOn(fakeBrowser.runtime, 'getManifest' as never).mockReturnValue({ version: '4.0.1' } as never);
    const runner = Object.create(background);
    runner.listGamesAfterInstall = async () => {};

    await runner.handleInstall({ reason: 'install' });
    await runner.handleInstall({ reason: 'update', previousVersion: '4.0.0' });

    const firstClaimAt = await getStorageItem('firstClaimAt');
    expect((await readActivityLog()).map((entry) => entry.text)).toEqual([`installed 4.0.1; first claim ${firstClaimAt}`, 'updated from 4.0.0 to 4.0.1']);
  });

  it("leaves the notes unseen on an update, so an existing user is told what's new", async () => {
    vi.spyOn(fakeBrowser.action, 'setBadgeText').mockResolvedValue(undefined as never);
    vi.spyOn(fakeBrowser.action, 'setBadgeBackgroundColor').mockResolvedValue(undefined as never);
    const runner = Object.create(background);
    runner.getFreeGamesAndSetOpenedFlag = async () => {};

    await runner.handleInstall({ reason: 'update' });

    expect(await getStorageItem(WHATS_NEW_SEEN_KEY)).toBeNull();
  });
});

describe('first claim wait', () => {
  const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60 * 1000).toISOString();

  beforeEach(() => {
    fakeBrowser.reset();
  });

  function countingRunner() {
    const runner = Object.create(background);
    const state = { claims: 0 };
    runner.getFreeGamesAndSetOpenedFlag = async () => { state.claims++; };
    return { runner, state };
  }

  it('skips a due check during the wait', async () => {
    await setStorageItem('firstClaimAt', minutesFromNow(20));
    const { runner, state } = countingRunner();

    await runner.checkAndClaimIfDue('daily');

    expect(state.claims).toBe(0);
  });

  it('claims once the wait is over', async () => {
    await setStorageItem('firstClaimAt', minutesFromNow(-1));
    const { runner, state } = countingRunner();

    await runner.checkAndClaimIfDue('daily');

    expect(state.claims).toBe(1);
  });

  it('the first-claim alarm claims without comparing the time', async () => {
    await setStorageItem('firstClaimAt', new Date(Date.now() + 1000).toISOString());
    const { runner, state } = countingRunner();

    await runner.handleFirstClaimAlarm();

    expect(await getStorageItem('firstClaimAt')).toBeNull();
    expect(state.claims).toBe(1);
  });

  it('the first-claim alarm waits 5 minutes while a run is going', async () => {
    const firstClaimAt = minutesFromNow(1);
    await setStorageItem('firstClaimAt', firstClaimAt);
    const { runner, state } = countingRunner();
    runner.isRunInProgress = true;

    await runner.handleFirstClaimAlarm();

    expect(state.claims).toBe(0);
    const alarm = await fakeBrowser.alarms.get('firstClaim');
    expect(alarm).toBeDefined();
    expect(Math.abs(alarm!.scheduledTime - (Date.now() + 5 * 60 * 1000))).toBeLessThan(5000);
    expect(await getStorageItem('firstClaimAt')).toBe(firstClaimAt);
  });

  it('recreates the first-claim alarm on start while waiting', async () => {
    const firstClaimAt = minutesFromNow(20);
    await setStorageItem('firstClaimAt', firstClaimAt);
    const runner = Object.create(background);

    await runner.initializeAlarms();

    expect((await fakeBrowser.alarms.get('firstClaim'))?.scheduledTime).toBe(Date.parse(firstClaimAt));
  });

  it('creates no first-claim alarm on start without a firstClaimAt', async () => {
    const runner = Object.create(background);

    await runner.initializeAlarms();

    expect(await fakeBrowser.alarms.get('firstClaim')).toBeUndefined();
  });

  it('creates no first-claim alarm on start once a run has stamped lastOpened', async () => {
    await setStorageItem('firstClaimAt', minutesFromNow(-5));
    await setStorageItem('lastOpened', new Date().toISOString());
    const runner = Object.create(background);

    await runner.initializeAlarms();

    expect(await fakeBrowser.alarms.get('firstClaim')).toBeUndefined();
  });

  it('recreates a lost first-claim alarm whose time has passed, a minute out', async () => {
    await setStorageItem('firstClaimAt', minutesFromNow(-5));
    const runner = Object.create(background);

    await runner.initializeAlarms();

    const alarm = await fakeBrowser.alarms.get('firstClaim');
    expect(alarm).toBeDefined();
    expect(Math.abs(alarm!.scheduledTime - (Date.now() + 60 * 1000))).toBeLessThan(5000);
  });

  it('claims when Auto-claim is switched on after the wait', async () => {
    await setStorageItem('active', false);
    await setStorageItem('firstClaimAt', minutesFromNow(1));
    const { runner, state } = countingRunner();

    await runner.handleFirstClaimAlarm();
    expect(state.claims).toBe(0);

    await setStorageItem('active', true);
    await runner.checkIfActiveAndDue();
    expect(state.claims).toBe(1);
  });
});

describe('the unlock check', () => {
  const minute = 60_000;
  const startInHours = (hours: number) => new Date(Date.now() + hours * 60 * minute).toISOString();
  const futureGame = (startDate: string) => ({ title: 'Game', platform: 'epic', link: 'https://example.com', startDate });

  beforeEach(() => {
    fakeBrowser.reset();
  });

  function countingRunner() {
    const runner = Object.create(background);
    const state = { claims: 0 };
    runner.getFreeGamesAndSetOpenedFlag = async () => { state.claims++; };
    return { runner, state };
  }

  it('is set after a run for the upcoming game start plus 1 to 6 minutes', async () => {
    const start = startInHours(2);
    await setStorageItem('futureGames', [futureGame(start)]);
    const runner = Object.create(background);

    await runner.getFreeGamesList(true, async () => {});

    const alarm = await fakeBrowser.alarms.get('epicUnlock');
    expect(alarm).toBeDefined();
    expect(alarm!.scheduledTime).toBeGreaterThanOrEqual(Date.parse(start) + minute);
    expect(alarm!.scheduledTime).toBeLessThanOrEqual(Date.parse(start) + 6 * minute);
  });

  it('is recreated on start, since Firefox keeps no alarms', async () => {
    const start = startInHours(3);
    await setStorageItem('futureGames', [futureGame(start)]);
    const runner = Object.create(background);

    await runner.initializeAlarms();

    expect((await fakeBrowser.alarms.get('epicUnlock'))?.scheduledTime).toBeGreaterThanOrEqual(Date.parse(start) + minute);
  });

  it('is cleared when Auto-claim is off', async () => {
    await setStorageItem('futureGames', [futureGame(startInHours(3))]);
    await setStorageItem('active', false);
    await fakeBrowser.alarms.create('epicUnlock', { when: Date.now() + 60 * minute });
    const runner = Object.create(background);

    await runner.initializeAlarms();

    expect(await fakeBrowser.alarms.get('epicUnlock')).toBeUndefined();
  });

  it('is cleared and not set on "On browser start"', async () => {
    await setStorageItem('futureGames', [futureGame(startInHours(3))]);
    await setStorageItem('claimFrequency', 'browser_start');
    await fakeBrowser.alarms.create('epicUnlock', { when: Date.now() + 60 * minute });
    const runner = Object.create(background);

    await runner.initializeAlarms();

    expect(await fakeBrowser.alarms.get('epicUnlock')).toBeUndefined();
  });

  it('is cleared when no upcoming game is left', async () => {
    await fakeBrowser.alarms.create('epicUnlock', { when: Date.now() + 60 * minute });
    const runner = Object.create(background);

    await runner.initializeAlarms();

    expect(await fakeBrowser.alarms.get('epicUnlock')).toBeUndefined();
  });

  it('firing runs a check without comparing times when a game is in its unlock window', async () => {
    await setStorageItem('futureGames', [futureGame(minutesAgo(2))]);
    const { runner, state } = countingRunner();

    await runner.handleUnlockAlarm();

    expect(state.claims).toBe(1);
  });

  it('firing waits 5 minutes while a run is going', async () => {
    const { runner, state } = countingRunner();
    runner.isRunInProgress = true;

    await runner.handleUnlockAlarm();

    expect(state.claims).toBe(0);
    const alarm = await fakeBrowser.alarms.get('epicUnlock');
    expect(Math.abs(alarm!.scheduledTime - (Date.now() + 5 * minute))).toBeLessThan(5000);
  });

  function blockedRunner() {
    const runner = Object.create(background);
    const state = { claims: 0, release: () => {} };
    runner.getFreeGamesAndSetOpenedFlag = async () => {
      state.claims++;
      await new Promise<void>((resolve) => { state.release = resolve; });
    };
    return { runner, state };
  }

  it('firing while a scheduled check runs starts nothing and retries in 5 minutes', async () => {
    await setStorageItem('futureGames', [futureGame(minutesAgo(2))]);
    const { runner, state } = blockedRunner();
    const scheduled = runner.checkIfActiveAndDue();
    await vi.waitFor(() => expect(state.claims).toBe(1));

    await runner.handleUnlockAlarm();
    state.release();
    await scheduled;

    expect(state.claims).toBe(1);
    const alarm = await fakeBrowser.alarms.get('epicUnlock');
    expect(Math.abs(alarm!.scheduledTime - (Date.now() + 5 * minute))).toBeLessThan(5000);
  });

  it('a scheduled check started during the unlock check starts no second run', async () => {
    await setStorageItem('futureGames', [futureGame(minutesAgo(2))]);
    const { runner, state } = blockedRunner();
    const unlock = runner.handleUnlockAlarm();
    await vi.waitFor(() => expect(state.claims).toBe(1));

    await runner.checkIfActiveAndDue();
    state.release();
    await unlock;

    expect(state.claims).toBe(1);
  });

  it('firing during the first-claim wait runs nothing', async () => {
    await setStorageItem('futureGames', [futureGame(minutesAgo(2))]);
    await setStorageItem('firstClaimAt', new Date(Date.now() + 20 * minute).toISOString());
    const { runner, state } = countingRunner();

    await runner.handleUnlockAlarm();

    expect(state.claims).toBe(0);
  });

  it('firing with Auto-claim off runs nothing', async () => {
    await setStorageItem('futureGames', [futureGame(minutesAgo(2))]);
    await setStorageItem('active', false);
    const { runner, state } = countingRunner();

    await runner.handleUnlockAlarm();

    expect(state.claims).toBe(0);
  });

  it('firing after a run already listed the game runs nothing and keeps next week\'s alarm', async () => {
    const nextStart = startInHours(24 * 7);
    await setStorageItem('futureGames', [futureGame(nextStart)]);
    const { runner, state } = countingRunner();

    await runner.handleUnlockAlarm();

    expect(state.claims).toBe(0);
    expect((await fakeBrowser.alarms.get('epicUnlock'))?.scheduledTime).toBeGreaterThanOrEqual(Date.parse(nextStart) + minute);
  });

  it('firing after a run listed the game with no other game ahead runs nothing and sets no alarm', async () => {
    const { runner, state } = countingRunner();

    await runner.handleUnlockAlarm();

    expect(state.claims).toBe(0);
    expect(await fakeBrowser.alarms.get('epicUnlock')).toBeUndefined();
  });

  it('firing with Epic claiming off runs nothing and clears the alarm', async () => {
    await setStorageItem('futureGames', [futureGame(minutesAgo(2))]);
    await setStorageItem('epicCheck', false);
    await fakeBrowser.alarms.create('epicUnlock', { when: Date.now() + 5 * minute });
    const { runner, state } = countingRunner();

    await runner.handleUnlockAlarm();

    expect(state.claims).toBe(0);
    expect(await fakeBrowser.alarms.get('epicUnlock')).toBeUndefined();
  });

  it('firing in a lagging-feed window still runs', async () => {
    await setStorageItem('futureGames', [futureGame(minutesAgo(40))]);
    const { runner, state } = countingRunner();

    await runner.handleUnlockAlarm();

    expect(state.claims).toBe(1);
  });

  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * minute).toISOString();
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * minute).toISOString();

  it('a schedule alarm during a Claim now run starts no second run', async () => {
    await setStorageItem('lastOpened', hoursAgo(3));
    await setStorageItem('claimFrequency', 'hourly');
    const { runner, state } = countingRunner();
    runner.isRunInProgress = true;

    await runner.checkIfActiveAndDue();

    expect(state.claims).toBe(0);
  });

  it('the unlock alarm during a Claim now run starts no second run', async () => {
    const { runner, state } = countingRunner();
    runner.isRunInProgress = true;

    await runner.handleUnlockAlarm();

    expect(state.claims).toBe(0);
  });

  it('Claim now arriving while a schedule check reads storage leaves one run', async () => {
    await setStorageItem('lastOpened', hoursAgo(3));
    const { runner, state } = countingRunner();

    const scheduled = runner.checkAndClaimIfDue('hourly');
    runner.isRunInProgress = true;
    await scheduled;

    expect(state.claims).toBe(0);
  });

  it('Claim now arriving while the unlock alarm reads storage leaves one run and retries in 5 minutes', async () => {
    await setStorageItem('futureGames', [futureGame(minutesAgo(2))]);
    const { runner, state } = countingRunner();

    const unlock = runner.handleUnlockAlarm();
    runner.isRunInProgress = true;
    await unlock;

    expect(state.claims).toBe(0);
    const alarm = await fakeBrowser.alarms.get('epicUnlock');
    expect(Math.abs(alarm!.scheduledTime - (Date.now() + 5 * minute))).toBeLessThan(5000);
  });

  it('keeps a pending alarm that is later than a worker start would make it', async () => {
    const start = Date.now() - minute;
    await setStorageItem('futureGames', [futureGame(new Date(start).toISOString())]);
    const pending = start + 3 * minute;
    await fakeBrowser.alarms.create('epicUnlock', { when: pending });
    const runner = Object.create(background);

    await runner.initializeAlarms();

    expect((await fakeBrowser.alarms.get('epicUnlock'))?.scheduledTime).toBe(pending);
  });

  it('replaces a pending alarm with an earlier time', async () => {
    const start = startInHours(1);
    await setStorageItem('futureGames', [futureGame(start)]);
    await fakeBrowser.alarms.create('epicUnlock', { when: Date.parse(start) + 3 * 60 * minute });
    const runner = Object.create(background);

    await runner.initializeAlarms();

    expect((await fakeBrowser.alarms.get('epicUnlock'))!.scheduledTime).toBeLessThanOrEqual(Date.parse(start) + 6 * minute);
  });

  it('sets no alarm while Epic claiming is off', async () => {
    await setStorageItem('futureGames', [futureGame(startInHours(3))]);
    await setStorageItem('epicCheck', false);
    const runner = Object.create(background);

    await runner.initializeAlarms();

    expect(await fakeBrowser.alarms.get('epicUnlock')).toBeUndefined();
  });

  it('is not made due by an unlock while Epic claiming is off', async () => {
    await setStorageItem('lastOpened', minutesAgo(10));
    await setStorageItem('claimFrequency', 'hourly');
    await setStorageItem('futureGames', [futureGame(minutesAgo(5))]);
    const { runner, state } = countingRunner();

    await runner.checkIfActiveAndDue();
    expect(state.claims).toBe(1);

    await setStorageItem('epicCheck', false);
    await runner.checkIfActiveAndDue();
    expect(state.claims).toBe(1);
  });
});

describe('ending the first claim wait', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  // The failure test rejects alarms.clear and silences console.error.
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const firstClaimAt = new Date(Date.now() + 20 * 60 * 1000).toISOString();

  async function startWaiting() {
    await setStorageItem('firstClaimAt', firstClaimAt);
    await setStorageItem('welcomePending', true);
    await fakeBrowser.alarms.create('firstClaim', { when: Date.parse(firstClaimAt) });
  }

  it('a run that reached a store ends the wait', async () => {
    await startWaiting();
    const runner = Object.create(background);

    await runner.getFreeGamesList(true, async () => { runner.storeChecksThisRun = 1; });

    expect(await getStorageItem('firstClaimAt')).toBeNull();
    expect(await getStorageItem('welcomePending')).toBe(false);
    expect(await fakeBrowser.alarms.get('firstClaim')).toBeUndefined();
    expect(await getStorageItem('lastOpened')).toBeTruthy();
  });

  it('lists in Claimed the games a run found claimed', async () => {
    const runner = Object.create(background);
    await setStorageItem('steamGames', [{ title: 'Owned', platform: Platforms.Steam, link: 'https://store.steampowered.com/app/1/', img: '', claimed: true }]);

    await runner.getFreeGamesList(true, async () => { runner.storeChecksThisRun = 1; });

    expect((await getStorageItem<{ title: string }[]>('claimHistory'))?.map((r) => r.title)).toEqual(['Owned']);
  });

  it('keeps the wait when the run reached no store', async () => {
    await startWaiting();
    const runner = Object.create(background);

    await runner.getFreeGamesList(true, async () => {
      runner.storeChecksThisRun = 2;
      runner.unreachableStoresThisRun = 2;
    });

    expect(await getStorageItem('firstClaimAt')).toBe(firstClaimAt);
    expect(await getStorageItem('welcomePending')).toBe(true);
    expect(await fakeBrowser.alarms.get('firstClaim')).toBeDefined();
    expect(await getStorageItem('lastOpened')).toBeFalsy();
  });

  it('leaves an existing user alone: no lastOpened stamp, no alarm cleared', async () => {
    const clear = vi.spyOn(fakeBrowser.alarms, 'clear');
    const runner = Object.create(background);

    await runner.getFreeGamesList(true, async () => { runner.storeChecksThisRun = 1; });

    expect(await getStorageItem('lastOpened')).toBeNull();
    expect(clear).not.toHaveBeenCalledWith('firstClaim');
  });

  it('ends the wait after the alarm already cleared firstClaimAt', async () => {
    await setStorageItem('welcomePending', true);
    const runner = Object.create(background);

    await runner.getFreeGamesList(true, async () => { runner.storeChecksThisRun = 1; });

    expect(await getStorageItem('welcomePending')).toBe(false);
  });

  it('does not move an existing lastOpened', async () => {
    await startWaiting();
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    await setStorageItem('lastOpened', yesterday);
    const runner = Object.create(background);

    await runner.getFreeGamesList(true, async () => { runner.storeChecksThisRun = 1; });

    expect(await getStorageItem('lastOpened')).toBe(yesterday);
  });

  it('a failed write does not break the run', async () => {
    await startWaiting();
    const runner = Object.create(background);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(fakeBrowser.alarms, 'clear').mockRejectedValue(new Error('boom'));

    await runner.getFreeGamesList(true, async () => { runner.storeChecksThisRun = 1; });

    expect(runner.isRunInProgress).toBe(false);
    expect(await getStorageItem('isClaiming')).toBe(false);
    expect((await readActivityLog()).some((entry) => entry.text.includes('error in endFirstClaimWait'))).toBe(true);
  });
});

describe('power button', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  function powerRunner() {
    const runner = Object.create(background);
    runner.initializeAlarms = async () => {};
    let checks = 0;
    runner.getFreeGamesAndSetOpenedFlag = async () => { checks++; };
    return { runner, checks: () => checks };
  }

  it('checks right away when switched on', async () => {
    await setStorageItem('active', true);
    const { runner, checks } = powerRunner();

    await runner.handleMessage({ target: 'background', action: 'updateActive' });

    expect(checks()).toBe(1);
  });

  it('does not check when switched off', async () => {
    await setStorageItem('active', false);
    const { runner, checks } = powerRunner();

    await runner.handleMessage({ target: 'background', action: 'updateActive' });

    expect(checks()).toBe(0);
  });

  it('still respects the frequency when switched on again the same day', async () => {
    await setStorageItem('active', true);
    await setStorageItem('lastOpened', new Date().toISOString());
    const { runner, checks } = powerRunner();

    await runner.handleMessage({ target: 'background', action: 'updateActive' });

    expect(checks()).toBe(0);
  });
});

describe('claim hour (Once Daily)', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.useFakeTimers({ toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function dueRunner() {
    const runner = Object.create(background);
    let checks = 0;
    runner.getFreeGamesAndSetOpenedFlag = async () => { checks++; };
    return { runner, checks: () => checks };
  }

  it('waits for the chosen hour before the day\'s claim', async () => {
    await setStorageItem('claimFrequency', 'daily');
    await setStorageItem('claimHour', 18);
    await setStorageItem('lastOpened', new Date(2026, 10, 5, 20).toISOString());
    const { runner, checks } = dueRunner();

    vi.setSystemTime(new Date(2026, 10, 6, 9));
    await runner.checkIfActiveAndDue();
    expect(checks()).toBe(0);

    vi.setSystemTime(new Date(2026, 10, 6, 18, 0, 5));
    await runner.checkIfActiveAndDue();
    expect(checks()).toBe(1);
  });

  it('an hourly check runs 59 minutes after the last run and not after 54', async () => {
    const lastRun = (minutes: number) => new Date(Date.now() - minutes * 60 * 1000).toISOString();
    await setStorageItem('claimFrequency', 'hourly');
    const { runner, checks } = dueRunner();

    await setStorageItem('lastOpened', lastRun(54));
    await runner.checkIfActiveAndDue();
    expect(checks()).toBe(0);

    await setStorageItem('lastOpened', lastRun(59));
    await runner.checkIfActiveAndDue();
    expect(checks()).toBe(1);
  });

  // An hourly alarm on the hour, so the chosen hour is caught on time and a
  // laptop asleep at that hour claims within the hour it wakes up in.
  it('checks every hour on the hour once an hour is chosen', async () => {
    await setStorageItem('claimFrequency', 'daily');
    await setStorageItem('claimHour', 18);
    vi.setSystemTime(new Date(2026, 10, 6, 9, 41));
    const runner = Object.create(background);

    await runner.initializeAlarms();

    const alarm = await fakeBrowser.alarms.get('checkFreeGames');
    expect(alarm?.periodInMinutes).toBe(60);
    expect(alarm?.scheduledTime).toBe(new Date(2026, 10, 6, 10).getTime());
  });

  it('moves an hourly alarm that isn\'t on the hour once an hour is chosen', async () => {
    await setStorageItem('claimFrequency', 'daily');
    await setStorageItem('claimHour', 18);
    vi.setSystemTime(new Date(2026, 10, 6, 9, 41));
    await fakeBrowser.alarms.create('checkFreeGames', { when: new Date(2026, 10, 6, 10, 17).getTime(), periodInMinutes: 60 });
    const runner = Object.create(background);

    await runner.initializeAlarms();

    expect((await fakeBrowser.alarms.get('checkFreeGames'))?.scheduledTime).toBe(new Date(2026, 10, 6, 10).getTime());
  });

  it('keeps the plain daily alarm with no hour chosen', async () => {
    await setStorageItem('claimFrequency', 'daily');
    const runner = Object.create(background);

    await runner.initializeAlarms();

    expect((await fakeBrowser.alarms.get('checkFreeGames'))?.periodInMinutes).toBe(1440);
  });
});

describe('found-issue fixes', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  // A tab whose content script never takes the message has nothing driving
  // it: left open, it just sits there.
  it('closes a tab whose content script never answered', async () => {
    const create = vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({ id: 5 } as never);
    const remove = vi.spyOn(fakeBrowser.tabs, 'remove').mockResolvedValue(undefined as never);
    const runner = Object.create(background);
    runner.waitForTabToLoad = async () => {};
    runner.sendMessageWithRetry = async () => { throw new Error('Could not establish connection'); };

    await expect(runner.openTabAndSendActionToContent('https://www.indiegala.com/', 'spinWheel')).rejects.toThrow();

    expect(remove).toHaveBeenCalledWith(5);
    create.mockRestore();
    remove.mockRestore();
  });

  // Luna sent a claims-page tab from luna.amazon.se on to luna.amazon.co.uk after it loaded, and the
  // message ran out before the script on the new page listened (#172).
  it("asks a tab again once its page moved on, adding the store's script there", async () => {
    vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({ id: 7 } as never);
    vi.spyOn(fakeBrowser.tabs, 'get').mockResolvedValue({ id: 7, status: 'complete', url: 'https://luna.amazon.co.uk/claims/home' } as never);
    const remove = vi.spyOn(fakeBrowser.tabs, 'remove').mockResolvedValue(undefined as never);
    const executeScript = vi.spyOn(fakeBrowser.scripting, 'executeScript').mockResolvedValue([] as never);
    const runner = Object.create(background);
    runner.waitForTabToLoad = async () => {};
    let sent = 0;
    runner.sendMessageWithRetry = async () => {
      sent += 1;
      if (executeScript.mock.calls.length === 0) throw new Error('Could not establish connection. Receiving end does not exist.');
    };

    try {
      expect(await runner.openTabAndSendActionToContent('https://luna.amazon.se/claims/home', 'getFreeGames')).toBe(7);

      expect(executeScript).toHaveBeenCalledWith({ target: { tabId: 7, allFrames: false }, files: ['content-scripts/primegaming.js'] });
      expect(sent).toBe(2);
      expect(remove).not.toHaveBeenCalled();
      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBe('luna.amazon.co.uk');
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('adds no script to a page none of its stores runs on, and closes the tab', async () => {
    vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({ id: 8 } as never);
    vi.spyOn(fakeBrowser.tabs, 'get').mockResolvedValue({ id: 8, status: 'complete', url: 'https://www.amazon.com/ap/signin' } as never);
    const remove = vi.spyOn(fakeBrowser.tabs, 'remove').mockResolvedValue(undefined as never);
    const executeScript = vi.spyOn(fakeBrowser.scripting, 'executeScript').mockResolvedValue([] as never);
    const runner = Object.create(background);
    runner.waitForTabToLoad = async () => {};
    runner.sendMessageWithRetry = async () => { throw new Error('Could not establish connection. Receiving end does not exist.'); };

    try {
      await expect(runner.openTabAndSendActionToContent('https://luna.amazon.com/claims/home', 'getFreeGames')).rejects.toThrow(/Receiving end/);

      expect(executeScript).not.toHaveBeenCalled();
      expect(remove).toHaveBeenCalledWith(8);
    } finally {
      vi.restoreAllMocks();
    }
  });

  // claimGames waits on an Epic claim tab with it.
  it('gives back the id of the tab it opened, once its content script has the message', async () => {
    const create = vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({ id: 9 } as never);
    const runner = Object.create(background);
    runner.waitForTabToLoad = async () => {};
    runner.sendMessageWithRetry = async () => undefined;

    try {
      expect(await runner.openTabAndSendActionToContent('https://store.epicgames.com/en-US/p/a', 'claimGames')).toBe(9);
    } finally {
      create.mockRestore();
    }
  });

  // A signed-out visit finds no Spin button; counting the day as done would
  // leave a sign-in later that day without a spin until tomorrow.
  it('frees the day again when the wheel tab found the account signed out', async () => {
    await setStorageItem('indieGalaWheelLastCheck', new Date().toISOString());
    const runner = Object.create(background);

    await runner.handleMessage({ target: 'background', action: 'wheelSignedOut' });

    expect(await getStorageItem('indieGalaWheelLastCheck')).toBeNull();
    expect(await getStorageItem('indieGalaLoggedIn')).toBe(false);
  });

  // ...and opens no wheel tab while signed out, until a check sees the session.
  it('opens no wheel tab while IndieGala is known to be signed out', async () => {
    await setStorageItem('indieGalaLoggedIn', false);
    const runner = Object.create(background);
    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };

    await runner.checkIndieGalaWheel(true);

    expect(opened).toEqual([]);
  });
});

// The background lookup opens no tab; these stand in for it.
const apiFails = async () => { throw new Error('Luna GraphQL responded 403'); };

function primeOffer(title: string, isClaimed: boolean | null, externalPlatform: ExternalPlatform | null) {
  return {
    game: { title, platform: Platforms.PrimeGaming, link: `https://luna.amazon.com/claims/${title}/dp/x`, img: '' },
    isClaimed,
    isLive: true,
    canClaim: null,
    needsAccountLink: false,
    externalPlatform,
  };
}

const okLookup = async () => ({ status: 'ok' as const, offers: [] });

describe('checkPrimeGaming', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  // The whole point of the API lookup: like Epic/Steam, a check opens no tab
  // at all unless something is actually claimable.
  it('checks via the background lookup without opening the claims page', async () => {
    const runner = Object.create(background);
    let lookups = 0;
    runner.loadPrimeLookup = okLookup;
    runner.claimPrimeOffers = async () => { lookups++; };
    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };

    await runner.checkPrimeGaming(true);

    expect(lookups).toBe(1);
    expect(opened).toEqual([]);
  });

  // A tab-free lookup costs two requests, so the Thu/Fri throttle (which
  // exists to limit opened tabs) doesn't apply to it.
  it('runs the background lookup even on a day the claims-page fallback would skip', async () => {
    await setStorageItem('primeGamingLastCheck', new Date('2026-09-18T12:00:00Z').toISOString()); // Friday
    const runner = Object.create(background);
    let lookups = 0;
    runner.loadPrimeLookup = okLookup;
    runner.claimPrimeOffers = async () => { lookups++; };

    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-19T12:00:00Z')); // Saturday
    try {
      await runner.checkPrimeGaming(true);
    } finally {
      vi.useRealTimers();
    }

    expect(lookups).toBe(1);
  });

  // Only a failed *lookup* means "use the claims page instead"; a failure
  // after claim tabs may already have opened must not open another one.
  it('does not fall back to the claims page when claiming fails after a successful lookup', async () => {
    const runner = Object.create(background);
    runner.loadPrimeLookup = okLookup;
    runner.claimPrimeOffers = async () => { throw new Error('storage quota'); };
    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };

    await expect(runner.checkPrimeGaming(true)).rejects.toThrow('storage quota');
    expect(opened).toEqual([]);
  });

  it('passes force through so a manual claim skips the retry cooldown', async () => {
    const runner = Object.create(background);
    runner.loadPrimeLookup = okLookup;
    const forced: boolean[] = [];
    runner.claimPrimeOffers = async (_offers: unknown, force: boolean) => { forced.push(force); };

    await runner.checkPrimeGaming(true, true);
    await runner.checkPrimeGaming(true);

    expect(forced).toEqual([true, false]);
  });

  // Signed out, Luna says so directly: no claims-page tab is needed to find out.
  it('records a signed-out account without opening any tab', async () => {
    const runner = Object.create(background);
    runner.loadPrimeLookup = async () => ({ status: 'signed-out', offers: [] });
    runner.claimPrimeOffers = async () => { throw new Error('must not claim'); };
    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };

    await runner.checkPrimeGaming(true);

    expect(opened).toEqual([]);
    expect(await getStorageItem<boolean>('primeGamingLoggedIn')).toBe(false);
  });

  // List-only mode shows what's free whether or not the user is signed in.
  it('lists the offers a signed-out lookup carries, opening no tab', async () => {
    const runner = Object.create(background);
    const offer = (id: string) => ({
      game: { title: `Offer ${id}`, platform: Platforms.PrimeGaming, link: `https://luna.amazon.com/claims/${id}/dp/x`, img: '' },
      isClaimed: null, isLive: true, canClaim: null, needsAccountLink: false, externalPlatform: null,
    });
    runner.loadPrimeLookup = async () => ({ status: 'signed-out', offers: [offer('a'), offer('b')] });
    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };

    await runner.checkPrimeGaming(true, false, false);

    expect((await getStorageItem<{ title: string }[]>('primeGamingGames'))?.map((game) => game.title)).toEqual(['Offer a', 'Offer b']);
    expect(opened).toEqual([]);
  });

  // The worker's cookie jar can differ from the tabs' (e.g. first-party
  // isolation), so an explicit user action still gets the page's verdict.
  it('still checks the claims page for a signed-out answer on a manual claim', async () => {
    const runner = Object.create(background);
    runner.loadPrimeLookup = async () => ({ status: 'signed-out', offers: [] });
    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };

    await runner.checkPrimeGaming(true, true);

    expect(opened).toEqual([PRIME_GAMING_HOME_URL]);
  });

  // "Get game" on a non-Prime account only leads to Prime sign-up, so no
  // claim tab may open, and neither may the claims-page fallback.
  it('claims nothing and opens no tab for a signed-in account without Prime', async () => {
    const runner = Object.create(background);
    runner.loadPrimeLookup = async () => ({ status: 'no-prime' });
    runner.claimPrimeOffers = async () => { throw new Error('must not claim'); };
    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };

    await runner.checkPrimeGaming(true, true);

    expect(opened).toEqual([]);
    expect(await getStorageItem<boolean>('primeGamingLoggedIn')).toBe(true);
    // Signed in alone would read "Logged in" in the popup, as if all were fine.
    expect(await getStorageItem<boolean>('primeGamingHasPrime')).toBe(false);
  });

  // The lookup carries no offers without Prime: last week's must not stay listed.
  it('empties the Prime Gaming list for a signed-in account without Prime', async () => {
    await setStorageItem('primeGamingGames', [{ title: 'Old offer', platform: Platforms.PrimeGaming, link: PRIME_GAMING_HOME_URL, img: '' }]);
    const runner = Object.create(background);
    runner.loadPrimeLookup = async () => ({ status: 'no-prime' });
    runner.openTabAndSendActionToContent = async () => {};

    await runner.checkPrimeGaming(true, false);

    expect(await getStorageItem('primeGamingGames')).toEqual([]);
  });

  // A different account may sign in next; its membership isn't known yet.
  it('forgets the Prime membership once signed out', async () => {
    await setStorageItem('primeGamingHasPrime', false);
    const runner = Object.create(background);
    runner.loadPrimeLookup = async () => ({ status: 'signed-out', offers: [] });

    await runner.checkPrimeGaming(true, false);

    expect(await getStorageItem<boolean>('primeGamingHasPrime')).toBeNull();
  });

  it('records Prime membership once the lookup returns per-user offers', async () => {
    await setStorageItem('primeGamingHasPrime', false);
    const runner = Object.create(background);
    runner.loadPrimeLookup = async () => ({ status: 'ok', offers: [primeOffer('Hue', true, 'Epic')] });
    runner.claimGames = async () => {};

    await runner.checkPrimeGaming(true, true);

    expect(await getStorageItem<boolean>('primeGamingHasPrime')).toBe(true);
  });
});

describe('claimPrimeOffers', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('claims only offers Amazon reports as not yet claimed, on enabled platforms', async () => {
    await setStorageItem('primeGamingClaimGog', true);
    await setStorageItem('primeGamingClaimEpic', false);
    await setStorageItem('primeGamingClaimAmazonGames', false);
    const runner = Object.create(background);
    const claimed: string[][] = [];
    runner.claimGames = async (games: { title: string }[]) => { claimed.push(games.map((g) => g.title)); };

    await runner.claimPrimeOffers([
      primeOffer('DOOM', true, 'GOG'),
      primeOffer('Zoria', false, 'GOG'),
      primeOffer('Hue', false, 'Epic'),
      primeOffer('Wall World 2', false, 'AmazonGames'),
      primeOffer('Mystery', false, null),
    ]);

    expect(claimed).toEqual([['Zoria']]);
  });

  it('claims Amazon Games App offers on a fresh install, with no toggle stored', async () => {
    const runner = Object.create(background);
    const claimed: string[][] = [];
    runner.claimGames = async (games: { title: string }[]) => { claimed.push(games.map((g) => g.title)); };

    await runner.claimPrimeOffers([
      primeOffer('Caravan SandWitch', false, 'AmazonGames'),
      primeOffer('WarBreeds', false, 'GOG'),
    ]);

    expect(claimed).toEqual([['Caravan SandWitch']]);
  });

  it('claims Amazon Games App and Legacy Games offers once their toggles are on', async () => {
    await setStorageItem('primeGamingClaimAmazonGames', true);
    await setStorageItem('primeGamingClaimLegacy', true);
    const runner = Object.create(background);
    const claimed: string[][] = [];
    runner.claimGames = async (games: { title: string }[]) => { claimed.push(games.map((g) => g.title)); };

    await runner.claimPrimeOffers([
      primeOffer('Wall World 2', false, 'AmazonGames'),
      primeOffer('Havendock', true, 'AmazonGames'),
      primeOffer('The Da Vinci Cryptex', false, 'Legacy'),
    ]);

    expect(claimed).toEqual([['Wall World 2', 'The Da Vinci Cryptex']]);
  });

  it('opens nothing when every listed offer is already claimed', async () => {
    await setStorageItem('primeGamingClaimGog', true);
    const runner = Object.create(background);
    let claimCalls = 0;
    runner.claimGames = async () => { claimCalls++; };

    await runner.claimPrimeOffers([primeOffer('DOOM', true, 'GOG'), primeOffer('Weakless', true, 'GOG')]);

    expect(claimCalls).toBe(0);
  });

  it('stores every listed offer for the popup and records the signed-in state', async () => {
    const runner = Object.create(background);
    runner.claimGames = async () => {};

    await runner.claimPrimeOffers([primeOffer('DOOM', true, 'GOG'), primeOffer('Zoria', false, 'GOG')]);

    const stored = await getStorageItem<{ title: string }[]>('primeGamingGames');
    expect(stored?.map((g) => g.title)).toEqual(['DOOM', 'Zoria']);
    expect(await getStorageItem<boolean>('primeGamingLoggedIn')).toBe(true);
  });

  // Amazon keeps an offer "unclaimed" while its claim can't finish (e.g. Epic
  // not linked), so an hourly schedule must not reopen its tab every hour.
  it('does not retry the same unclaimed offer within a day on scheduled runs', async () => {
    await setStorageItem('primeGamingClaimGog', true);
    const runner = Object.create(background);
    const claimed: string[][] = [];
    runner.claimGames = async (games: FreeGame[], _continue: unknown, { beforeOpen }: { beforeOpen: (game: FreeGame) => Promise<void> }) => {
      claimed.push(games.map((g) => g.title));
      for (const game of games) await beforeOpen(game);
    };
    const offers = [primeOffer('Zoria', false, 'GOG')];

    await runner.claimPrimeOffers(offers);
    await runner.claimPrimeOffers(offers);

    expect(claimed).toEqual([['Zoria']]);
  });

  it('a manual claim (force) retries it anyway', async () => {
    await setStorageItem('primeGamingClaimGog', true);
    const runner = Object.create(background);
    const claimed: string[][] = [];
    runner.claimGames = async (games: { title: string }[]) => { claimed.push(games.map((g) => g.title)); };
    const offers = [primeOffer('Zoria', false, 'GOG')];

    await runner.claimPrimeOffers(offers);
    await runner.claimPrimeOffers(offers, true);

    expect(claimed).toEqual([['Zoria'], ['Zoria']]);
  });

  describe('problems a claim tab cannot report itself', () => {
    const DAY = 24 * 60 * 60_000;
    const claimHealth = () => getStorageItem<PlatformHealth>('primeGamingClaimHealth');

    async function primeRunner() {
      await setStorageItem('primeGamingClaimEpic', true);
      await setStorageItem('primeGamingClaimGog', true);
      const runner = Object.create(background);
      runner.showProblemBadge = async () => {};
      const claimed: string[] = [];
      runner.claimGames = async (games: FreeGame[]) => { claimed.push(...games.map((g) => g.title)); };
      return { runner, claimed };
    }

    const unlinked = (title: string) => ({ ...primeOffer(title, false, 'Epic'), needsAccountLink: true });
    const endingIn = (title: string, days: number) => {
      const offer = primeOffer(title, false, 'GOG');
      return { ...offer, game: { ...offer.game, endDate: new Date(Date.now() + days * DAY).toISOString() } };
    };

    it('holds an offer whose store is not linked, warns, and claims the others', async () => {
      const { runner, claimed } = await primeRunner();

      await runner.claimPrimeOffers([unlinked('Hue'), primeOffer('Zoria', false, 'GOG')]);

      expect(claimed).toEqual(['Zoria']);
      expect((await claimHealth())?.lastError).toMatchObject({ problem: 'action', detailKey: 'healthPrimeLinkAccount', game: 'Hue/dp/x' });
      expect(await getStorageItem('primeGamingClaimAttempts')).toEqual({});
    });

    it('opens it on "Claim now", since Amazon\'s page is where the account gets linked', async () => {
      const { runner, claimed } = await primeRunner();

      await runner.claimPrimeOffers([unlinked('Hue')], true);

      expect(claimed).toEqual(['Hue']);
    });

    it('does not bring back a link warning the user dismissed, until another game needs it', async () => {
      const { runner } = await primeRunner();
      await runner.claimPrimeOffers([unlinked('Hue')]);
      await setAsideHealth(Platforms.PrimeGaming, 'claim', 'dismissed');

      await runner.claimPrimeOffers([unlinked('Hue')]);
      expect(activeProblem(await claimHealth())).toBeNull();

      await runner.claimPrimeOffers([unlinked('Weakless')]);
      expect(activeProblem(await claimHealth())?.game).toBe('Weakless/dp/x');
    });

    it('keeps a warning when another offer is claimed, and resolves it when its own is', async () => {
      const { runner } = await primeRunner();
      runner.showRunResult = async () => {};
      const ok = (title: string) => runner.handleMessage(
        { target: 'background', action: 'reportHealth', data: { platform: Platforms.PrimeGaming, offerUrl: primeOffer(title, false, 'Epic').game.link } }, {});
      await runner.claimPrimeOffers([unlinked('Hue')]);

      await ok('Zoria');
      expect(activeProblem(await claimHealth())?.detailKey).toBe('healthPrimeLinkAccount');
      await ok('Hue');
      expect(activeProblem(await claimHealth())).toBeNull();
    });

    it('warns once per try when two offers keep failing, so Dismiss holds', async () => {
      const { runner } = await primeRunner();
      const offers = [primeOffer('Hue', false, 'GOG'), primeOffer('Zoria', false, 'GOG')];
      const attempts = Object.fromEntries(offers.map(({ game }) => [game.link, new Date(Date.now() - DAY / 2).toISOString()]));
      await setStorageItem('primeGamingClaimAttempts', attempts);
      await runner.claimPrimeOffers(offers);
      expect(activeProblem(await claimHealth())?.problem).toBe('unfinished');
      await setAsideHealth(Platforms.PrimeGaming, 'claim', 'dismissed');

      await runner.claimPrimeOffers(offers);
      await runner.claimPrimeOffers(offers);

      expect(activeProblem(await claimHealth())).toBeNull();
    });

    it('still reports a failed try while another offer waits for its link, and keeps that warning dismissed', async () => {
      const { runner } = await primeRunner();
      await runner.claimPrimeOffers([unlinked('Hue')]);
      await setAsideHealth(Platforms.PrimeGaming, 'claim', 'dismissed');
      await triedAgo(DAY / 2);
      const offers = [unlinked('Hue'), primeOffer('Zoria', false, 'GOG')];

      await runner.claimPrimeOffers(offers);
      expect(activeProblem(await claimHealth())?.game).toBe('Zoria/dp/x');
      await setAsideHealth(Platforms.PrimeGaming, 'claim', 'dismissed');
      await runner.claimPrimeOffers(offers);
      expect(activeProblem(await claimHealth())).toBeNull();
    });

    it('calls no try failed that its tab left for a sign-in or Prime', async () => {
      const { runner } = await primeRunner();
      await triedAgo(DAY / 2);
      await runner.handleMessage({ target: 'background', action: 'primeClaimNotTried', data: { offerUrl: primeOffer('Zoria', false, 'GOG').game.link } }, {});
      await runner.claimPrimeOffers([primeOffer('Zoria', false, 'GOG')]);
      expect(await claimHealth()).toBeNull();
    });

    it('clears a warning once Amazon lists its offer as claimed', async () => {
      const { runner } = await primeRunner();
      await runner.claimPrimeOffers([unlinked('Hue')]);

      const claimedOffer = primeOffer('Hue', true, 'Epic');
      await runner.claimPrimeOffers([{ ...claimedOffer, game: { ...claimedOffer.game, claimed: true } }], false, undefined, false);

      expect(activeProblem(await claimHealth())).toBeNull();
    });

    it('waits for a GOG sign-in while the offer has days left, and claims it near its end', async () => {
      const { runner, claimed } = await primeRunner();
      await setStorageItem('gogCheck', true);
      await setStorageItem('gogLoggedIn', false);

      await runner.claimPrimeOffers([endingIn('Later', 10), endingIn('Soon', 2), primeOffer('No end date', false, 'GOG')]);

      expect(claimed).toEqual(['Soon', 'No end date']);
    });

    it.each([
      ['GOG signed in', { gogCheck: true, gogLoggedIn: true }],
      ['GOG not checked yet', { gogCheck: true }],
      ['GOG switched off, whose sign-out shows nowhere', { gogLoggedIn: false, gogCheck: false }],
    ])('holds no GOG offer with %s', async (_name, stored) => {
      const { runner, claimed } = await primeRunner();
      for (const [key, value] of Object.entries(stored)) await setStorageItem(key, value);

      await runner.claimPrimeOffers([endingIn('Later', 10)]);

      expect(claimed).toEqual(['Later']);
    });

    const triedAgo = (ms: number, title = 'Zoria') =>
      setStorageItem('primeGamingClaimAttempts', { [primeOffer(title, false, 'GOG').game.link]: new Date(Date.now() - ms).toISOString() });

    it('reports a tried offer Amazon still lists unclaimed when its tab said nothing', async () => {
      const { runner } = await primeRunner();
      await triedAgo(DAY / 2);

      await runner.claimPrimeOffers([primeOffer('Zoria', false, 'GOG')]);

      expect((await claimHealth())?.lastError).toMatchObject({ problem: 'unfinished', game: 'Zoria/dp/x' });
    });

    it('leaves a claim that may still be going, and one its tab already reported', async () => {
      const { runner } = await primeRunner();
      await triedAgo(60_000);
      await runner.claimPrimeOffers([primeOffer('Zoria', false, 'GOG')]);
      expect(await claimHealth()).toBeNull();

      await triedAgo(DAY / 2);
      await runner.handleMessage({ target: 'background', action: 'reportHealth', data: {
        platform: Platforms.PrimeGaming, problem: 'unfinished', note: 'no Get game button', offerUrl: primeOffer('Zoria', false, 'GOG').game.link } }, {});
      await runner.claimPrimeOffers([primeOffer('Zoria', false, 'GOG')]);
      expect((await claimHealth())?.lastError?.detail).toBe('no Get game button');
    });
  });
});

describe('findLunaLandingHost', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  function tabRunner(landedOn: string, loads = true) {
    const runner = Object.create(background);
    const created: unknown[] = [];
    const removed: number[] = [];
    vi.spyOn(fakeBrowser.tabs, 'create').mockImplementation(async (props: unknown) => { created.push(props); return { id: 7 } as never; });
    vi.spyOn(fakeBrowser.tabs, 'get').mockResolvedValue({ id: 7, url: landedOn } as never);
    vi.spyOn(fakeBrowser.tabs, 'remove').mockImplementation(async (id: unknown) => { removed.push(id as number); });
    runner.waitForTabToLoad = async () => { if (!loads) throw new Error("tab 7 didn't load its page within 60s"); };
    return { runner, created, removed };
  }

  it('reads the host an inactive tab lands on, then closes it', async () => {
    const { runner, created, removed } = tabRunner('https://luna.amazon.fr/claims/home?g=s');

    expect(await runner.findLunaLandingHost()).toBe('luna.amazon.fr');
    expect(created).toEqual([{ url: 'https://luna.amazon.com/claims/home', active: false }]);
    expect(removed).toEqual([7]);
  });

  it('reads luna.amazon.com when Amazon does not redirect', async () => {
    const { runner } = tabRunner('https://luna.amazon.com/claims/home');
    runner.lunaLandingSettleMs = 0;

    expect(await runner.findLunaLandingHost()).toBe('luna.amazon.com');
  });

  // Claims tabs Amazon redirected show the user's site for free.
  it("remembers a regional Luna site any of its tabs lands on, and nothing else", async () => {
    for (const [landedOn, expected] of [
      ['https://luna.amazon.de/claims/home?g=s', 'luna.amazon.de'],
      ['https://store.epicgames.com/en-US/p/flotsam', null],
    ] as const) {
      fakeBrowser.reset();
      const { runner } = tabRunner(landedOn);

      await runner.noteLunaSite(7);

      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBe(expected);
    }
  });

  it('returns null for an empty or missing tab URL', async () => {
    for (const url of ['', undefined]) {
      const { runner } = tabRunner('x');
      vi.spyOn(fakeBrowser.tabs, 'get').mockResolvedValue({ id: 7, url } as never);
      runner.lunaLandingSettleMs = 0;

      expect(await runner.findLunaLandingHost()).toBeNull();
    }
  });

  it('keeps reading after the load, and a regional host seen at any read wins', async () => {
    const { runner, removed } = tabRunner('https://luna.amazon.com/claims/home');
    const urls = ['https://luna.amazon.com/claims/home', 'https://luna.amazon.com/claims/home', 'https://luna.amazon.de/claims/home'];
    let reads = 0;
    vi.spyOn(fakeBrowser.tabs, 'get').mockImplementation(async () => ({ id: 7, url: urls[Math.min(reads++, urls.length - 1)] }) as never);
    runner.wait = async () => undefined;
    runner.lunaLandingSettleMs = 5000;

    expect(await runner.findLunaLandingHost()).toBe('luna.amazon.de');
    expect(reads).toBe(3);
    expect(removed).toEqual([7]);
  });

  it('reads luna.amazon.com for the whole settle when it stays there', async () => {
    const { runner } = tabRunner('https://luna.amazon.com/claims/home');
    const get = vi.spyOn(fakeBrowser.tabs, 'get');
    get.mockClear();
    runner.wait = async () => undefined;
    runner.lunaLandingSettleMs = 5000;

    expect(await runner.findLunaLandingHost()).toBe('luna.amazon.com');
    expect(get).toHaveBeenCalledTimes(6);
  });

  it('closes the tab when it never loads', async () => {
    const { runner, removed } = tabRunner('about:blank', false);

    await expect(runner.findLunaLandingHost()).rejects.toThrow(/didn't load/);
    expect(removed).toEqual([7]);
  });
});

describe('a stored Luna site without access', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  const LOG_LINE = 'luna.amazon.com no longer sends this browser to luna.amazon.de';
  const hasLogLine = async () => (await readActivityLog()).some((entry) => entry.text.includes(LOG_LINE));

  async function storedSiteRunner(
    landing: () => Promise<string | null>,
    opts: { checkedHoursAgo?: number; granted?: AccessGroup[]; site?: string | null; lookup?: (origin?: string) => Promise<unknown> } = {},
  ) {
    if (opts.site !== null) await setStorageItem(PRIME_REGIONAL_HOST_KEY, opts.site ?? 'luna.amazon.de');
    if (opts.checkedHoursAgo !== undefined) await setStorageItem(LUNA_REGION_CHECKED_AT_KEY, hoursAgo(opts.checkedHoursAgo));
    const runner = Object.create(background);
    withAccess(runner, opts.granted ?? ['primeGaming']);
    runner.loadPrimeLookup = opts.lookup ?? (async () => ({ status: 'signed-out', offers: [] }));
    runner.isRedirectedToRegionalLuna = async () => false;
    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };
    const tabs: number[] = [];
    runner.findLunaLandingHost = async () => { tabs.push(1); return landing(); };
    return { runner, tabs, opened };
  }

  // Amazon stopped redirecting this user: .com answers, signed out, and the site was kept for good.
  describe("after luna.amazon.com's signed-out answer in a run", () => {
    it('clears the site and logs it when the daily tab lands on luna.amazon.com itself', async () => {
      const { runner, tabs } = await storedSiteRunner(async () => 'luna.amazon.com', { checkedHoursAgo: 25 });

      await runner.checkPrimeGaming(true);

      expect(tabs).toHaveLength(1);
      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBeNull();
      expect(await hasLogLine()).toBe(true);
    });

    it('opens that tab when the stored site has never been checked', async () => {
      const { runner, tabs } = await storedSiteRunner(async () => 'luna.amazon.com');

      await runner.checkPrimeGaming(true);

      expect(tabs).toHaveLength(1);
      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBeNull();
    });

    it('keeps the site when the tab lands on it again', async () => {
      const { runner, tabs } = await storedSiteRunner(async () => 'luna.amazon.de', { checkedHoursAgo: 25 });

      await runner.checkPrimeGaming(true);

      expect(tabs).toHaveLength(1);
      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBe('luna.amazon.de');
      expect(await hasLogLine()).toBe(false);
    });

    it('keeps the site when the tab fails or lands anywhere else', async () => {
      for (const landing of [
        async () => { throw new Error("tab didn't load"); }, async () => null, async () => 'www.amazon.com', async () => 'luna.amazon.fr',
      ]) {
        fakeBrowser.reset();
        const { runner } = await storedSiteRunner(landing, { checkedHoursAgo: 25 });

        await runner.checkPrimeGaming(true);

        expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBe('luna.amazon.de');
      }
    });

    it('keeps the site and opens no tab inside the daily interval', async () => {
      const { runner, tabs } = await storedSiteRunner(async () => 'luna.amazon.com', { checkedHoursAgo: 2 });

      await runner.checkPrimeGaming(true);

      expect(tabs).toHaveLength(0);
      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBe('luna.amazon.de');
    });

    it('stamps the day before the tab opens', async () => {
      const { runner } = await storedSiteRunner(async () => { throw new Error("tab didn't load"); }, { checkedHoursAgo: 25 });

      await runner.checkPrimeGaming(true);

      expect(Date.now() - new Date((await getStorageItem<string>(LUNA_REGION_CHECKED_AT_KEY))!).getTime()).toBeLessThan(60_000);
    });

    it('records no sign-out and opens no claims page, even on "Claim now"', async () => {
      await setStorageItem('primeGamingLoggedIn', true);
      const { runner, opened } = await storedSiteRunner(async () => 'luna.amazon.com', { checkedHoursAgo: 25 });

      await runner.checkPrimeGaming(true, true);

      expect(await getStorageItem('primeGamingLoggedIn')).toBe(true);
      expect(opened).toEqual([]);
    });

    it('opens no tab for a signed-out user with no stored site', async () => {
      const { runner, tabs } = await storedSiteRunner(async () => 'luna.amazon.com', { site: null });

      await runner.checkPrimeGaming(true);

      expect(tabs).toHaveLength(0);
    });

    it('opens no tab for a granted site', async () => {
      const { runner, tabs } = await storedSiteRunner(async () => 'luna.amazon.com', { checkedHoursAgo: 25, granted: ['primeGaming', 'luna.amazon.de'] });

      await runner.checkPrimeGaming(true);

      expect(tabs).toHaveLength(0);
      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBe('luna.amazon.de');
    });

    it('keeps a site the user granted while the tab was open', async () => {
      const { runner } = await storedSiteRunner(async () => 'luna.amazon.com', { checkedHoursAgo: 25 });
      const grantDuringTab = runner.findLunaLandingHost;
      runner.findLunaLandingHost = async () => {
        withAccess(runner, ['primeGaming', 'luna.amazon.de']);
        return grantDuringTab();
      };

      await runner.checkPrimeGaming(true);

      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBe('luna.amazon.de');
    });
  });

  describe("after the popup recheck's signed-out answer", () => {
    it('clears the site when the daily tab lands on luna.amazon.com itself', async () => {
      const { runner, tabs } = await storedSiteRunner(async () => 'luna.amazon.com', { checkedHoursAgo: 25 });

      await runner.recheckPrimeLogin();

      expect(tabs).toHaveLength(1);
      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBeNull();
      expect(await hasLogLine()).toBe(true);
    });

    it('keeps the site when the tab lands on it again', async () => {
      const { runner } = await storedSiteRunner(async () => 'luna.amazon.de', { checkedHoursAgo: 25 });

      await runner.recheckPrimeLogin();

      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBe('luna.amazon.de');
    });

    it('keeps the site and opens no tab inside the daily interval', async () => {
      const { runner, tabs } = await storedSiteRunner(async () => 'luna.amazon.com', { checkedHoursAgo: 2 });

      await runner.recheckPrimeLogin();

      expect(tabs).toHaveLength(0);
      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBe('luna.amazon.de');
    });

    it('opens no second tab the same day after a run opened one', async () => {
      const { runner, tabs } = await storedSiteRunner(async () => 'luna.amazon.de', { checkedHoursAgo: 25 });

      await runner.checkPrimeGaming(true);
      await runner.recheckPrimeLogin();

      expect(tabs).toHaveLength(1);
    });
  });

  // After "Log in" the user is on their country's site, while the lookup asked luna.amazon.com (#454, #470).
  describe('when the user has their Luna site open', () => {
    const openTabs = (...hosts: string[]) => vi.spyOn(fakeBrowser.tabs, 'query').mockResolvedValue(
      hosts.map((host, i) => ({ url: `https://${host}/claims/home`, lastAccessed: i })) as never);
    afterEach(() => { vi.restoreAllMocks(); });

    it.each([
      ['a signed-out answer', undefined],
      ['a failed lookup', async () => { throw new NetworkError('Failed to fetch'); }],
    ])('asks for that site after %s, even inside the daily interval', async (_name, lookup) => {
      const { runner, tabs } = await storedSiteRunner(async () => null, { site: null, checkedHoursAgo: 2, ...(lookup && { lookup }) });
      openTabs('luna.amazon.fr', 'luna.amazon.it');

      await runner.recheckPrimeLogin();

      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBe('luna.amazon.it');
      expect(tabs).toHaveLength(0);
      expect(await getStorageItem('primeGamingLoggedIn')).toBeNull();
    });

    it('reads the sign-in there when the site is already granted', async () => {
      const asked: string[] = [];
      const { runner } = await storedSiteRunner(async () => null, {
        site: null, granted: ['primeGaming', 'luna.amazon.it'],
        lookup: async (origin?: string) => {
          asked.push(origin!);
          return origin === 'https://luna.amazon.it' ? { status: 'ok', offers: [] } : { status: 'signed-out', offers: [] };
        },
      });
      openTabs('luna.amazon.it');

      await runner.recheckPrimeLogin();

      expect(asked).toEqual(['https://luna.amazon.com', 'https://luna.amazon.it']);
      expect(await getStorageItem('primeGamingLoggedIn')).toBe(true);
    });

    it('changes nothing when luna.amazon.com is signed in, or no such tab is open', async () => {
      const { runner } = await storedSiteRunner(async () => null, { site: null, lookup: async () => ({ status: 'ok', offers: [] }) });
      openTabs('luna.amazon.it');
      await runner.recheckPrimeLogin();
      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBeNull();

      const signedOut = await storedSiteRunner(async () => null, { site: null });
      openTabs();
      await signedOut.runner.recheckPrimeLogin();
      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBeNull();
    });
  });

  // A failure while a site is stored is most likely the redirect to it, so a .com landing there proves little.
  describe('when the lookup fails with a network error', () => {
    it.each([false, true])('offers the stored site again and opens no tab, even when the daily check is due (redirecting: %s)', async (isRedirecting) => {
      const { runner, tabs } = await storedSiteRunner(async () => 'luna.amazon.com', {
        checkedHoursAgo: 25,
        lookup: async () => { throw new NetworkError('Failed to fetch'); },
      });
      runner.isRedirectedToRegionalLuna = async () => isRedirecting;

      await runner.checkPrimeGaming(true);

      expect(tabs).toHaveLength(0);
      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBe('luna.amazon.de');
      expect(await hasLogLine()).toBe(false);
    });

    it('offers it from the popup recheck too, opening no tab', async () => {
      const { runner, tabs } = await storedSiteRunner(async () => 'luna.amazon.com', {
        checkedHoursAgo: 25,
        lookup: async () => { throw new NetworkError('Failed to fetch'); },
      });

      await runner.recheckPrimeLogin();

      expect(tabs).toHaveLength(0);
      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBe('luna.amazon.de');
    });
  });
});

describe('checkPrimeGaming fallback (API lookup failed)', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  // luna.amazon.com may redirect to a regional site outside the granted hosts, where
  // every lookup fails as "Can't reach store" and the claims tab has no script.
  describe('when Amazon redirects to a regional Luna site that is not granted', () => {
    function regionalRunner(opts: { isRedirecting?: boolean; target?: string | null; granted?: AccessGroup[] } = {}) {
      const opened: string[] = [];
      const detections: number[] = [];
      const runner = Object.create(background);
      withAccess(runner, opts.granted ?? ['primeGaming']);
      runner.loadPrimeLookup = async () => { throw new NetworkError('Failed to fetch'); };
      runner.isRedirectedToRegionalLuna = async () => opts.isRedirecting ?? true;
      runner.findLunaLandingHost = async () => { detections.push(1); return opts.target === undefined ? 'luna.amazon.fr' : opts.target; };
      runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };
      return { runner, opened, detections };
    }

    it('asks for that one site instead of reporting the store unreachable or opening a dead tab', async () => {
      // An earlier "can't reach" error, which would show next to the notice.
      await recordHealthError(Platforms.PrimeGaming, 'network', 'signal timed out', new Date(Date.now() - 60_000));
      const { runner, opened } = regionalRunner();

      await runner.checkPrimeGaming(true);

      expect(opened).toEqual([]);
      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBe('luna.amazon.fr');
      expect(activeProblem(await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.PrimeGaming]))).toBeNull();
    });

    const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

    // Finding the site opens a tab; every run until the user answers must not.
    it('reuses the site it already found while the user has not granted it', async () => {
      await setStorageItem(PRIME_REGIONAL_HOST_KEY, 'luna.amazon.fr');
      await setStorageItem(LUNA_REGION_CHECKED_AT_KEY, hoursAgo(2));
      const { runner, detections } = regionalRunner();

      await runner.checkPrimeGaming(true);

      expect(detections).toHaveLength(0);
      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBe('luna.amazon.fr');
    });

    // Granted, yet failing again with a redirect: Amazon now sends the user to
    // another site (moved, or a VPN). Looked up again, at most once a day.
    it('looks the site up again when the granted one fails, at most once a day', async () => {
      await setStorageItem(PRIME_REGIONAL_HOST_KEY, 'luna.amazon.fr');
      await setStorageItem(LUNA_REGION_CHECKED_AT_KEY, hoursAgo(25));
      const { runner, detections } = regionalRunner({ target: 'luna.amazon.de', granted: ['primeGaming', 'luna.amazon.fr'] });

      await runner.checkPrimeGaming(true);
      await runner.checkPrimeGaming(true);

      expect(detections).toHaveLength(1);
      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBe('luna.amazon.de');
    });

    // The redirect is inconsistent, so a lookup that gets luna.amazon.com proves
    // nothing: a known site waiting for its grant is offered without another check.
    it('inside the day, offers the known site without checking again, even when the redirect check says no', async () => {
      await setStorageItem(PRIME_REGIONAL_HOST_KEY, 'luna.amazon.fr');
      await setStorageItem(LUNA_REGION_CHECKED_AT_KEY, hoursAgo(2));
      const { runner, detections } = regionalRunner({ isRedirecting: false });

      await runner.checkPrimeGaming(true);

      expect(detections).toHaveLength(0);
      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBe('luna.amazon.fr');
    });

    // A redirect leading nowhere the popup can offer (an unknown site, or one
    // granted that still fails) must not open a tab on every scheduled run.
    it('opens at most one detection tab a day, whatever it found', async () => {
      for (const opts of [{ target: null }, { target: 'luna.amazon.fr', granted: ['primeGaming', 'luna.amazon.fr'] as AccessGroup[] }]) {
        fakeBrowser.reset();
        const { runner, detections } = regionalRunner(opts);

        await runner.checkPrimeGaming(true);
        await runner.checkPrimeGaming(true);

        expect(detections).toHaveLength(1);
      }
    });

    it('treats a failed detection as no site found', async () => {
      const { runner } = regionalRunner();
      runner.findLunaLandingHost = async () => { throw new Error("tab didn't load"); };

      await runner.checkPrimeGaming(true);

      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBeFalsy();
      expect(activeProblem(await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.PrimeGaming]))?.problem).toBe('network');
    });

    it('keeps the usual fallback when Amazon is not redirecting', async () => {
      const { runner, opened, detections } = regionalRunner({ isRedirecting: false });

      await runner.checkPrimeGaming(true);

      expect(detections).toHaveLength(0);
      expect(opened).toEqual([PRIME_GAMING_HOME_URL]);
      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBeFalsy();
    });

    // A site the extension can't ask for (not in the manifest) or one it
    // already has: nothing the popup could offer.
    it('reports the failure as usual when the redirect leads nowhere it can ask for', async () => {
      for (const opts of [{ target: null }, { target: 'luna.amazon.fr', granted: ['primeGaming', 'luna.amazon.fr'] as AccessGroup[] }]) {
        fakeBrowser.reset();
        const { runner } = regionalRunner(opts);

        await runner.checkPrimeGaming(true);

        expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBeFalsy();
        expect(activeProblem(await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.PrimeGaming]))?.problem).toBe('network');
      }
    });

    // Offline, with a known site, must not read as "Amazon answered".
    it('reports being offline as unreachable, known site or not', async () => {
      await setStorageItem(PRIME_REGIONAL_HOST_KEY, 'luna.amazon.fr');
      const { runner } = regionalRunner();
      runner.isRedirectedToRegionalLuna = async () => { throw new NetworkError('Failed to fetch'); };

      await runner.checkPrimeGaming(true);

      expect(activeProblem(await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.PrimeGaming]))?.problem).toBe('network');
    });

    // luna.amazon.com can't see a session on amazon.fr and answers this user only half
    // the time: its "signed out" is no verdict while their site waits for the grant.
    it("ignores luna.amazon.com's signed-out answer while the user's site is not granted", async () => {
      await setStorageItem(PRIME_REGIONAL_HOST_KEY, 'luna.amazon.fr');
      await setStorageItem('primeGamingLoggedIn', true);
      await setStorageItem('primeGamingHasPrime', true);
      const runner = Object.create(background);
      withAccess(runner, ['primeGaming']);
      runner.loadPrimeLookup = async () => ({ status: 'signed-out', offers: [] });
      runner.findLunaLandingHost = async () => 'luna.amazon.fr';
      const opened: string[] = [];
      runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };

      await runner.checkPrimeGaming(true, true);

      expect(await getStorageItem('primeGamingLoggedIn')).toBe(true);
      expect(await getStorageItem('primeGamingHasPrime')).toBe(true);
      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBe('luna.amazon.fr');
      expect(opened).toEqual([]);
    });

    // A signed-in answer from luna.amazon.com shows the session works there
    // (back home from a VPN, or moved): the stored site, and its notice, go.
    it("forgets the stored site once luna.amazon.com answers signed in", async () => {
      await setStorageItem(PRIME_REGIONAL_HOST_KEY, 'luna.amazon.fr');
      const runner = Object.create(background);
      withAccess(runner, ['primeGaming']);
      runner.loadPrimeLookup = async () => ({ status: 'no-prime' });

      await runner.checkPrimeGaming(true);

      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBeNull();
    });

    it('keeps luna.amazon.com claim links when no regional site is known', async () => {
      const offer = primeOffer('Hue', false, 'AmazonGames');
      const claimed: string[][] = [];
      const runner = Object.create(background);
      withAccess(runner, ['primeGaming']);
      runner.loadPrimeLookup = async () => ({ status: 'ok', offers: [offer] });
      runner.claimGames = async (games: { link: string }[]) => { claimed.push(games.map((g) => g.link)); };

      await runner.checkPrimeGaming(true);

      expect(claimed).toEqual([[offer.game.link]]);
    });

    it("keeps the user's site once a lookup gets through", async () => {
      await setStorageItem(PRIME_REGIONAL_HOST_KEY, 'luna.amazon.fr');
      const runner = Object.create(background);
      runner.loadPrimeLookup = async () => ({ status: 'signed-out', offers: [] });

      await runner.checkPrimeGaming(true);

      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBe('luna.amazon.fr');
    });

  // Once granted, the user's site is used directly: luna.amazon.com's redirect
  // to it is inconsistent, and a .com answer can't see a session on amazon.de.
  describe("when the user's regional Luna site is known and granted", () => {
    function grantedRunner(lookup: () => Promise<unknown>) {
      const sites: string[] = [];
      const opened: string[] = [];
      const claimed: string[][] = [];
      const runner = Object.create(background);
      withAccess(runner, ['primeGaming', 'luna.amazon.de']);
      runner.loadPrimeLookup = async (site: string) => { sites.push(site); return lookup(); };
      runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };
      runner.claimGames = async (games: { link: string }[]) => { claimed.push(games.map((g) => g.link)); };
      return { runner, sites, opened, claimed };
    }

    beforeEach(async () => {
      await setStorageItem(PRIME_REGIONAL_HOST_KEY, 'luna.amazon.de');
    });

    it('looks offers up on that site and opens their claim pages there', async () => {
      const offer = primeOffer('Kiborg', false, 'AmazonGames');
      const { runner, sites, claimed } = grantedRunner(async () => ({ status: 'ok', offers: [offer] }));

      await runner.checkPrimeGaming(true);

      expect(sites).toEqual(['https://luna.amazon.de']);
      expect(claimed).toEqual([[offer.game.link.replace('https://luna.amazon.com', 'https://luna.amazon.de')]]);
    });

    it('opens the fallback claims page on that site', async () => {
      const { runner, opened } = grantedRunner(async () => { throw new StoreChangedError('Luna changed'); });

      await runner.checkPrimeGaming(true, true);

      expect(opened).toEqual(['https://luna.amazon.de/claims/home']);
    });
  });
  });

  it('does nothing when disabled', async () => {
    const opened: string[] = [];
    const runner = Object.create(background);
    runner.loadPrimeLookup = apiFails;
    runner.openTabAndSendActionToContent = async (url: string) => {
      opened.push(url);
    };

    await runner.checkPrimeGaming(false);

    expect(opened).toEqual([]);
  });

  it('opens the tab when enabled and never checked before', async () => {
    const opened: { url: string; action: string }[] = [];
    const runner = Object.create(background);
    runner.loadPrimeLookup = apiFails;
    runner.openTabAndSendActionToContent = async (url: string, action: string) => {
      opened.push({ url, action });
    };

    await runner.checkPrimeGaming(true);

    expect(opened).toEqual([{ url: PRIME_GAMING_HOME_URL, action: 'getFreeGames' }]);
  });

  it('does not re-open the tab twice on the same calendar day', async () => {
    const opened: string[] = [];
    const runner = Object.create(background);
    runner.loadPrimeLookup = apiFails;
    runner.openTabAndSendActionToContent = async (url: string) => {
      opened.push(url);
    };

    await runner.checkPrimeGaming(true);
    await runner.checkPrimeGaming(true);

    expect(opened).toHaveLength(1);
  });

  // New Prime Gaming titles only land on Thursdays and Fridays.
  it('skips the tab on a day that is neither a check day nor past the catch-up window', async () => {
    await setStorageItem('primeGamingLastCheck', new Date('2026-09-18T12:00:00Z').toISOString()); // Friday

    const opened: string[] = [];
    const runner = Object.create(background);
    runner.loadPrimeLookup = apiFails;
    runner.openTabAndSendActionToContent = async (url: string) => {
      opened.push(url);
    };

    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-19T12:00:00Z')); // Saturday, 1 day later
    try {
      await runner.checkPrimeGaming(true);
    } finally {
      vi.useRealTimers();
    }

    expect(opened).toEqual([]);
  });

  it('does not record the last-check date when opening the tab fails, so the next due call retries', async () => {
    const runner = Object.create(background);
    runner.loadPrimeLookup = apiFails;
    runner.openTabAndSendActionToContent = async () => {
      throw new Error('Could not establish connection');
    };

    await runner.checkPrimeGaming(true);
    expect(await getStorageItem<string>('primeGamingLastCheck')).toBeNull();

    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string) => {
      opened.push(url);
    };
    await runner.checkPrimeGaming(true);
    expect(opened).toEqual([PRIME_GAMING_HOME_URL]);
  });

  // The tab's own failure says nothing about Amazon: it replaced the lookup's "network" with "changed" (#172).
  it("keeps the lookup's problem when the claims page then gets no answer", async () => {
    const runner = Object.create(background);
    runner.loadPrimeLookup = async () => { throw new NetworkError('Failed to fetch'); };
    runner.missingLunaRegionalHost = async () => null;
    runner.openTabAndSendActionToContent = async () => {
      throw new Error('Could not establish connection. Receiving end does not exist.');
    };

    await runner.checkPrimeGaming(true);

    const health = await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.PrimeGaming]);
    expect(health?.lastError).toMatchObject({ problem: 'network', detail: 'Failed to fetch' });
  });

  it('bypasses the day-of-week gate when forced (explicit user action)', async () => {
    await setStorageItem('primeGamingLastCheck', new Date('2026-09-18T12:00:00Z').toISOString()); // Friday

    const opened: string[] = [];
    const runner = Object.create(background);
    runner.loadPrimeLookup = apiFails;
    runner.openTabAndSendActionToContent = async (url: string) => {
      opened.push(url);
    };

    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-19T12:00:00Z')); // Saturday, not a check day
    try {
      await runner.checkPrimeGaming(true, true);
    } finally {
      vi.useRealTimers();
    }

    expect(opened).toEqual([PRIME_GAMING_HOME_URL]);
  });
});

describe('manual claim', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  // A second "Claim now" on the same day must still check Prime Gaming.
  it('forces the Prime Gaming check past its day-of-week gate', async () => {
    const runner = Object.create(background);
    const forcedArgs: boolean[] = [];
    runner.runFreeGamesChecks = async (force: boolean) => { forcedArgs.push(force); };

    await runner.handleMessage({ target: 'background', action: 'claim' });

    expect(forcedArgs).toEqual([true]);
  });

  it('runFreeGamesChecks forwards force to checkPrimeGaming', async () => {
    await setStorageItem('primeGamingCheck', true);
    const runner = Object.create(background);
    runner.getEpicGamesList = async () => {};
    runner.getSteamGamesList = async () => {};
    runner.getGogGamesList = async () => {};
    runner.checkIndieGalaWheel = async () => {};
    runner.getIndieGalaGamesList = async () => {};
    const primeArgs: [boolean, boolean][] = [];
    runner.checkPrimeGaming = async (shouldCheck: boolean, force: boolean) => { primeArgs.push([shouldCheck, force]); };

    await runner.runFreeGamesChecks(true);
    await runner.runFreeGamesChecks();

    expect(primeArgs).toEqual([[true, true], [true, false]]);
  });

  it('runFreeGamesChecks forwards force to getEpicGamesList', async () => {
    const runner = Object.create(background);
    const epicArgs: [boolean, boolean][] = [];
    runner.getEpicGamesList = async (shouldClaim: boolean, force: boolean) => { epicArgs.push([shouldClaim, force]); };
    runner.getSteamGamesList = async () => {};
    runner.checkGog = async () => {};
    runner.checkIndieGalaWheel = async () => {};
    runner.getIndieGalaGamesList = async () => {};
    runner.checkPrimeGaming = async () => {};

    await runner.runFreeGamesChecks(true);
    await runner.runFreeGamesChecks();

    expect(epicArgs).toEqual([[true, true], [true, false]]);
  });

  it('runFreeGamesChecks forwards force to checkGog', async () => {
    await setStorageItem('gogCheck', true);
    const runner = Object.create(background);
    runner.getEpicGamesList = async () => {};
    runner.getSteamGamesList = async () => {};
    runner.checkIndieGalaWheel = async () => {};
    runner.getIndieGalaGamesList = async () => {};
    runner.checkPrimeGaming = async () => {};
    const gogArgs: boolean[] = [];
    runner.checkGog = async (force: boolean) => { gogArgs.push(force); };

    await runner.runFreeGamesChecks(true);
    await runner.runFreeGamesChecks();

    expect(gogArgs).toEqual([true, false]);
  });

  it('runFreeGamesChecks forwards force to getFabGamesList', async () => {
    await setStorageItem('fabCheck', true);
    const runner = Object.create(background);
    runner.getEpicGamesList = async () => {};
    runner.getSteamGamesList = async () => {};
    runner.checkIndieGalaWheel = async () => {};
    runner.getIndieGalaGamesList = async () => {};
    runner.checkPrimeGaming = async () => {};
    const fabArgs: [boolean, boolean][] = [];
    runner.getFabGamesList = async (shouldClaim: boolean, force: boolean) => { fabArgs.push([shouldClaim, force]); };

    await runner.runFreeGamesChecks(true);
    await runner.runFreeGamesChecks();

    expect(fabArgs).toEqual([[true, true], [true, false]]);
  });

  // Each store's listing replaces its own list once it answers; a store that fails keeps its last list and marks,
  // as on a scheduled run.
  it('"Claim now" leaves every list as it was until that store\'s own listing answers', async () => {
    const lists = {
      epicGames: [{ title: 'Tunic', platform: Platforms.Epic, link: 'https://store.epicgames.com/p/tunic', img: '' }],
      steamGames: [{ title: 'Owned', platform: Platforms.Steam, link: 'https://store.steampowered.com/app/10/', img: '', claimed: true }],
      fabGames: [{ title: 'Frostscape', platform: Platforms.Fab, link: 'https://www.fab.com/listings/d998e898-995e-4287-a765-7f60df233438', img: '' }],
      gogGames: [{ title: 'Giveaway', platform: Platforms.GOG, link: 'https://www.gog.com/en/game/giveaway', img: '', claimed: true }],
    };
    for (const [key, value] of Object.entries(lists)) await setStorageItem(key, value);
    const runner = Object.create(background);
    const seen: Record<string, unknown> = {};
    runner.runFreeGamesChecks = async () => {
      for (const key of Object.keys(lists)) seen[key] = await getStorageItem(key);
    };

    await runner.handleMessage({ target: 'background', action: 'claim' });

    expect(seen).toEqual(lists);
  });
});

// Only status and body are read from these.
const isOnHost = (url: string, host: string) => new URL(url).hostname === host;

function respondWith(status: number, body: string) {
  return vi.fn(async () => new Response(body, { status }));
}

// Fab's free content blade as it answered signed out on Dec 16 2026: three assets.
const fabBlade = JSON.parse(readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fab', 'free_content_blade.json'), 'utf8'));

// IndieGala's freebies page listing the given freebies (Leaper by default),
// with the header signed in or out.
function indieGalaFreebiesPage(signedIn: boolean, freebies: [slug: string, title: string][] = [['leaper', 'Leaper']]): string {
  const header = signedIn ? '' : '<div class="header-top-notlogged">Login</div>';
  const cards = freebies.map(([slug, title]) => `
    <div class="products-col-inner"><a class="fit-click" href="https://freebies.indiegala.com/${slug}"></a>
    <img data-img-src="https://www.indiegalacdn.com/imgs/devs/freebies/products/a1db8f5b-f9c3-4004-84fc-ce90d0bb5872/prodmain/1.png"/>
    <div class="product-title">${title}</div></div>`).join('');
  return `<div class="right header-top-user">${header}</div>${cards}`;
}

// GOG's homepage with Dead Age 2 as the running giveaway (or none), cut down
// to the store state the extension reads.
function gogHomepage(withGiveaway = true): string {
  const sectionId = 'giveaway-section';
  const state = {
    'sections.gog/v1/pages/2f?locale=en-US': {
      status: 200,
      body: { sections: withGiveaway ? [{ sectionId, sectionType: 'GIVEAWAY_SECTION' }] : [] },
    },
    [`sections.gog/v1/pages/2f/sections/${sectionId}?locale=en-US`]: {
      status: 200,
      body: { properties: { endDate: '2099-01-01T00:00:00Z', product: { title: 'Dead Age 2', slug: 'dead_age_2' } } },
    },
  };
  return `<script id="gogcom-store-state" type="application/json">${JSON.stringify(state)}</script>`;
}

// The homepage answers 200; the giveaway status answers as given.
function gogRespondWith(status: number, body: string, withGiveaway = true) {
  return vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('/giveaway/status')
    ? new Response(body, { status })
    : new Response(gogHomepage(withGiveaway), { status: 200 }));
}

describe('login state from the background checks', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // No tab opens while nothing is claimable, so the worker's own check must
  // record the session.
  it('records a signed-in GOG session once the worker\'s status check gets through', async () => {
    vi.stubGlobal('fetch', gogRespondWith(404, '{"message":"No active giveaway"}', false));
    const runner = Object.create(background);

    await runner.getGogGamesList(true);

    expect(await getStorageItem('gogLoggedIn')).toBe(true);
  });

  it('leaves the GOG login state alone on the worker\'s ambiguous 401', async () => {
    vi.stubGlobal('fetch', gogRespondWith(401, '{"message":"Unauthorized"}'));
    const runner = Object.create(background);

    await expect(runner.getGogGamesList(true)).rejects.toThrow();

    expect(await getStorageItem('gogLoggedIn')).toBeNull();
  });

  it('records a signed-in Steam session from the fetched page, even with no free game', async () => {
    const fetchMock = respondWith(200, '<div id="global_actions"><div id="account_pulldown"></div></div><div id="search_result_container"></div>');
    vi.stubGlobal('fetch', fetchMock);
    const runner = Object.create(background);

    await runner.getSteamGamesList(true);

    expect(await getStorageItem('steamLoggedIn')).toBe(true);
    // An uncredentialed request is anonymous and could never show a session.
    expect(fetchMock.mock.calls[0]).toEqual([expect.any(String), expect.objectContaining({ credentials: 'include' })]);
  });

  // No claim tab opens once "signed out" is stored, so the freebies page the
  // worker fetches anyway is what sees a sign-in.
  it('records a signed-in IndieGala session from the fetched freebies page, even with no freebie', async () => {
    await setStorageItem('indieGalaLoggedIn', false);
    const fetchMock = respondWith(200, '<div class="right header-top-user"><div class="header-top-logged">me</div></div>');
    vi.stubGlobal('fetch', fetchMock);
    const runner = Object.create(background);

    await runner.getIndieGalaGamesList(true);

    expect(await getStorageItem('indieGalaLoggedIn')).toBe(true);
    expect(fetchMock.mock.calls[0]).toEqual([expect.any(String), expect.objectContaining({ credentials: 'include' })]);
  });

  // #557: the account's cookie on the background's request made IndieGala's IP check lock the account.
  it('lists the freebies without the account once it is known to be signed in', async () => {
    await setStorageItem('indieGalaLoggedIn', true);
    const fetchMock = respondWith(200, indieGalaFreebiesPage(false));
    vi.stubGlobal('fetch', fetchMock);
    const runner = Object.create(background);
    const claimed: string[] = [];
    runner.claimGames = async (games: { title: string }[]) => { claimed.push(...games.map((g) => g.title)); };

    await runner.getIndieGalaGamesList(true);

    expect(fetchMock.mock.calls[0]).toEqual([expect.any(String), expect.objectContaining({ credentials: 'omit' })]);
    expect(claimed).toEqual(['Leaper']);
    expect(await getStorageItem('indieGalaLoggedIn')).toBe(true);
  });

  // Each listing replaces its own list (Claim now no longer empties them first), so a freebie that ended must go.
  it("empties IndieGala's list when its own page lists no freebie, and claims nothing", async () => {
    await setStorageItem('indieGalaGames', [{ title: 'Leaper', platform: Platforms.IndieGala, link: 'https://freebies.indiegala.com/leaper', img: '' }]);
    vi.stubGlobal('fetch', respondWith(200, indieGalaFreebiesPage(true, [])));
    const runner = Object.create(background);
    runner.claimIndieGalaFreebies = vi.fn(async () => {});

    await runner.getIndieGalaGamesList(true);

    expect(await getStorageItem('indieGalaGames')).toEqual([]);
    expect(runner.claimIndieGalaFreebies).not.toHaveBeenCalled();
  });

  // A page without IndieGala's header isn't its freebies page, so it proves nothing about the freebies.
  it("keeps IndieGala's list when the page has neither freebies nor IndieGala's header", async () => {
    const listed = [{ title: 'Leaper', platform: Platforms.IndieGala, link: 'https://freebies.indiegala.com/leaper', img: '' }];
    await setStorageItem('indieGalaGames', listed);
    vi.stubGlobal('fetch', respondWith(200, '<html><body>Just a moment...</body></html>'));

    await Object.create(background).getIndieGalaGamesList(true);

    expect(await getStorageItem('indieGalaGames')).toEqual(listed);
  });

  it('claims new IndieGala freebies in the same run that finds the session again', async () => {
    await setStorageItem('indieGalaLoggedIn', false);
    vi.stubGlobal('fetch', respondWith(200, `<div class="right header-top-user"></div>
      <div class="products-col-inner"><a class="fit-click" href="https://freebies.indiegala.com/leaper"></a>
      <img data-img-src="https://www.indiegalacdn.com/imgs/devs/freebies/products/a1db8f5b-f9c3-4004-84fc-ce90d0bb5872/prodmain/1.png"/>
      <div class="product-title">Leaper</div></div>`));
    const runner = Object.create(background);
    const claimed: string[] = [];
    runner.claimGames = async (games: { title: string }[]) => { claimed.push(...games.map((g) => g.title)); };

    await runner.getIndieGalaGamesList(true);

    expect(claimed).toEqual(['Leaper']);
  });

  // A freebie listed during a signed-out run is not claimed yet.
  it('claims a freebie listed while signed out on the first run after signing in', async () => {
    await setStorageItem('indieGalaLoggedIn', false);
    vi.stubGlobal('fetch', respondWith(200, indieGalaFreebiesPage(false)));
    const runner = Object.create(background);
    const claimed: string[] = [];
    runner.claimGames = async (games: { title: string }[]) => { claimed.push(...games.map((g) => g.title)); };

    await runner.getIndieGalaGamesList(true);
    expect(claimed).toEqual([]);

    vi.stubGlobal('fetch', respondWith(200, indieGalaFreebiesPage(true)));
    await runner.getIndieGalaGamesList(true);

    expect(claimed).toEqual(['Leaper']);
  });

  // With no login state stored yet, the claim tab opens and IndieGala answers "login";
  // that freebie is tried again on the first run that finds the session, not a day later.
  it('tries a freebie again after its claim tab found the user signed out', async () => {
    vi.stubGlobal('fetch', respondWith(200, indieGalaFreebiesPage(true)));
    const runner = Object.create(background);
    const claimed: string[] = [];
    runner.claimGames = async (games: { title: string; link: string }[]) => {
      claimed.push(...games.map((g) => g.title));
      for (const game of games) {
        await runner.handleMessage({ target: 'background', action: 'indieGalaClaimResult', data: { outcome: 'signed-out' } }, { url: game.link });
      }
    };

    await runner.getIndieGalaGamesList(true);
    expect(await getStorageItem('indieGalaLoggedIn')).toBe(false);
    await runner.getIndieGalaGamesList(true);

    expect(claimed).toEqual(['Leaper', 'Leaper']);
  });

  // A challenge or error page has no header at all: that says nothing, so a
  // stored "signed out" stays and keeps the claim tabs shut.
  it('leaves a stored IndieGala login state alone when the fetched page has no header', async () => {
    await setStorageItem('indieGalaLoggedIn', false);
    vi.stubGlobal('fetch', respondWith(200, '<title>Just a moment...</title>'));
    const runner = Object.create(background);

    await runner.getIndieGalaGamesList(true);

    expect(await getStorageItem('indieGalaLoggedIn')).toBe(false);
  });

  it('does not record a signed-out IndieGala session from the worker\'s fetch', async () => {
    await setStorageItem('indieGalaLoggedIn', true);
    vi.stubGlobal('fetch', respondWith(200, '<div class="right header-top-user"><div class="header-top-notlogged">Login</div></div>'));
    const runner = Object.create(background);

    await runner.getIndieGalaGamesList(true);

    expect(await getStorageItem('indieGalaLoggedIn')).toBe(true);
  });

  // Same reasoning as GOG's 401: the worker's request is the one that may
  // lack the cookie, so only a real Steam tab may record "signed out".
  it('does not record a signed-out Steam session from the worker\'s fetch', async () => {
    vi.stubGlobal('fetch', respondWith(200, '<div id="global_actions"><a>sign in</a></div><div id="search_result_container"></div>'));
    const runner = Object.create(background);

    await runner.getSteamGamesList(true);

    expect(await getStorageItem('steamLoggedIn')).toBeNull();
  });
});

describe('IndieGala claim records', () => {
  const LEAPER = 'https://freebies.indiegala.com/leaper';

  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function trackingRunner() {
    const runner = Object.create(background);
    const claimed: string[] = [];
    runner.claimGames = async (games: { title: string }[]) => { claimed.push(...games.map((g) => g.title)); };
    return { runner, claimed };
  }

  function reportOutcome(runner: typeof background, outcome: string, url = LEAPER) {
    return runner.handleMessage({ target: 'background', action: 'indieGalaClaimResult', data: { outcome } }, { url } as never);
  }

  it.each(['claimed', 'already-claimed'])('does not claim a freebie again once its tab reported "%s"', async (outcome) => {
    vi.stubGlobal('fetch', respondWith(200, indieGalaFreebiesPage(true)));
    const { runner, claimed } = trackingRunner();

    await runner.getIndieGalaGamesList(true);
    await reportOutcome(runner, outcome);
    await runner.getIndieGalaGamesList(true, true);

    expect(claimed).toEqual(['Leaper']);
    expect(await getStorageItem('indieGalaClaimed')).toEqual(['leaper']);
  });

  // The background writes it: a listing tab's read of the record could be
  // overtaken by a claim tab's report.
  it.each([true, false])("stores a listing tab's freebies, marked from the record (signed in: %s)", async (loggedIn) => {
    await setStorageItem('indieGalaClaimed', ['leaper']);
    const { runner, claimed } = trackingRunner();
    const freeGames = [
      { title: 'Leaper', link: LEAPER, platform: Platforms.IndieGala },
      { title: 'Last Room', link: 'https://freebies.indiegala.com/last-room', platform: Platforms.IndieGala },
    ];

    await runner.handleMessage({ target: 'background', action: 'claimFreeGames', data: { freeGames, loggedIn } }, { url: INDIEGALA_FREEBIES_URL } as never);

    const listed = await getStorageItem<{ title: string; claimed?: boolean }[]>('indieGalaGames');
    expect(listed?.map((game) => [game.title, game.claimed === true])).toEqual([['Leaper', true], ['Last Room', false]]);
    expect(claimed).toEqual(loggedIn ? ['Last Room'] : []);
  });

  // #495: IndieGala refused the background's request (403) on every run, while its tab listed and claimed fine.
  it.each([['network', null], ['changed', 'changed']] as const)("after a \"%s\" check, a listing tab's freebies leave the warning at %s", async (problem, shown) => {
    await recordHealthError(Platforms.IndieGala, problem, 'answered 403');
    const { runner } = trackingRunner();
    const freeGames = [{ title: 'Leaper', link: LEAPER, platform: Platforms.IndieGala }];

    await runner.handleMessage({ target: 'background', action: 'claimFreeGames', data: { freeGames, loggedIn: true } }, { url: INDIEGALA_FREEBIES_URL } as never);

    const health = await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.IndieGala]);
    expect(activeProblem(health)?.problem ?? null).toBe(shown);
  });

  // A run writing back the attempts it read would undo a signed-out report in
  // between, and the freebie would wait a day after the user signed in.
  it('clears the attempts on a signed-out report even while a run stamps them', async () => {
    vi.stubGlobal('fetch', respondWith(200, indieGalaFreebiesPage(true)));
    await setStorageItem('indieGalaClaimAttempts', { [LEAPER]: new Date().toISOString() });
    const { runner } = trackingRunner();
    const stampIsReached = holdFirstRead('indieGalaClaimAttempts');

    const run = runner.getIndieGalaGamesList(true);
    await stampIsReached;
    await Promise.all([run, reportOutcome(runner, 'signed-out')]);

    expect(await getStorageItem('indieGalaClaimAttempts')).toEqual({});
  });

  // The claim record alone never shows a freebie "In Library" in the popup's list.
  describe('In Library marks in the popup\'s list', () => {
    const TWO: [string, string][] = [['leaper', 'Leaper'], ['last-room', 'Last Room']];

    async function listedMarks() {
      const listed = (await getStorageItem<{ title: string; claimed?: boolean }[]>('indieGalaGames')) ?? [];
      return Object.fromEntries(listed.map((game) => [game.title, game.claimed === true]));
    }

    it.each([true, false])('lists a freebie in the claimed record as In Library (claiming: %s)', async (shouldClaim) => {
      await setStorageItem('indieGalaClaimed', ['leaper']);
      vi.stubGlobal('fetch', respondWith(200, indieGalaFreebiesPage(true, TWO)));
      const { runner } = trackingRunner();

      await runner.getIndieGalaGamesList(shouldClaim);

      expect(await listedMarks()).toEqual({ Leaper: true, 'Last Room': false });
    });

    it.each(['claimed', 'already-claimed'])('marks the listed freebie In Library as soon as its tab reports "%s"', async (outcome) => {
      vi.stubGlobal('fetch', respondWith(200, indieGalaFreebiesPage(true, TWO)));
      const { runner } = trackingRunner();

      await runner.getIndieGalaGamesList(true);
      expect(await listedMarks()).toEqual({ Leaper: false, 'Last Room': false });
      await reportOutcome(runner, outcome);

      expect(await listedMarks()).toEqual({ Leaper: true, 'Last Room': false });
    });

    it.each(['failed', 'unreadable', 'unauthorized', 'signed-out'])('leaves the listed freebie unmarked when its tab reports "%s"', async (outcome) => {
      vi.stubGlobal('fetch', respondWith(200, indieGalaFreebiesPage(true, TWO)));
      const { runner } = trackingRunner();

      await runner.getIndieGalaGamesList(true);
      await reportOutcome(runner, outcome);

      expect(await listedMarks()).toEqual({ Leaper: false, 'Last Room': false });
    });

    it('writes no list when a tab reports a freebie while none is listed', async () => {
      const runner = Object.create(background);

      await reportOutcome(runner, 'claimed');

      expect(await getStorageItem('indieGalaGames')).toBeNull();
      expect(await getStorageItem('indieGalaClaimed')).toEqual(['leaper']);
    });

    // The mark is only the popup's: the claim record alone decides what's
    // claimed, so a marked freebie the record lacks is still claimed.
    it('claims a freebie marked In Library that the claim record lacks', async () => {
      const { runner, claimed } = trackingRunner();
      runner.filterAccessibleGames = async (games: unknown[]) => games;
      const freebie = { title: 'Leaper', platform: Platforms.IndieGala, link: LEAPER, img: '', claimed: true };

      await runner.handleMessage({ target: 'background', action: 'claimFreeGames', data: { freeGames: [freebie], loggedIn: true } });

      expect(claimed).toEqual(['Leaper']);
    });
  });

  // A claim that fails for another reason must not reopen on every run (hourly
  // at the shortest setting).
  it('retries a failed freebie a day later, not on the next run', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-06T10:00:00Z'));
    vi.stubGlobal('fetch', respondWith(200, indieGalaFreebiesPage(true)));
    const { runner, claimed } = trackingRunner();

    await runner.getIndieGalaGamesList(true);
    await reportOutcome(runner, 'failed');
    await runner.getIndieGalaGamesList(true);
    expect(claimed).toEqual(['Leaper']);

    vi.setSystemTime(new Date('2026-12-07T10:00:01Z'));
    await runner.getIndieGalaGamesList(true);
    expect(claimed).toEqual(['Leaper', 'Leaper']);
  });

  it('lets Claim now retry a failed freebie at once', async () => {
    vi.stubGlobal('fetch', respondWith(200, indieGalaFreebiesPage(true)));
    const { runner, claimed } = trackingRunner();

    await runner.getIndieGalaGamesList(true);
    await reportOutcome(runner, 'failed');
    await runner.getIndieGalaGamesList(true, true);

    expect(claimed).toEqual(['Leaper', 'Leaper']);
  });

  it('opens no claim tab while IndieGala is recorded signed out, but still lists the freebies', async () => {
    await setStorageItem('indieGalaLoggedIn', false);
    vi.stubGlobal('fetch', respondWith(200, indieGalaFreebiesPage(false)));
    const { runner, claimed } = trackingRunner();

    await runner.getIndieGalaGamesList(true);

    expect(claimed).toEqual([]);
    expect(((await getStorageItem<{ title: string }[]>('indieGalaGames')) ?? []).map((g) => g.title)).toEqual(['Leaper']);
  });

  // With no login state stored yet, the run can't know it's signed out: the
  // first tab finds out, and the others would only get the same answer.
  it('stops opening claim tabs once one got IndieGala\'s "login" answer, and claims them all after signing in', async () => {
    const LAST_ROOM = 'https://freebies.indiegala.com/last-room';
    const two: [string, string][] = [['leaper', 'Leaper'], ['last-room', 'Last Room']];
    vi.stubGlobal('fetch', respondWith(200, indieGalaFreebiesPage(false, two)));
    const runner = Object.create(background);
    runner.wait = async () => {};
    runner.setBadgeText = async () => {};
    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string) => {
      opened.push(url);
      await reportOutcome(runner, 'signed-out', url);
    };

    await runner.getIndieGalaGamesList(true);
    expect(opened).toEqual([LEAPER]);

    vi.stubGlobal('fetch', respondWith(200, indieGalaFreebiesPage(true, two)));
    runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };
    await runner.getIndieGalaGamesList(true);

    expect(opened).toEqual([LEAPER, LEAPER, LAST_ROOM]);
  });

  it('lets Claim now open claim tabs while IndieGala is recorded signed out', async () => {
    await setStorageItem('indieGalaLoggedIn', false);
    vi.stubGlobal('fetch', respondWith(200, indieGalaFreebiesPage(false)));
    const { runner, claimed } = trackingRunner();

    await runner.getIndieGalaGamesList(true, true);

    expect(claimed).toEqual(['Leaper']);
  });

  it('records the account signed out when a claim tab got IndieGala\'s "login" answer', async () => {
    await setStorageItem('indieGalaLoggedIn', true);
    const runner = Object.create(background);

    await reportOutcome(runner, 'signed-out');

    expect(await getStorageItem('indieGalaLoggedIn')).toBe(false);
  });

  it('logs each claim tab\'s outcome for problem reports', async () => {
    const runner = Object.create(background);

    await reportOutcome(runner, 'claimed');
    await reportOutcome(runner, 'failed');
    await reportOutcome(runner, 'unreadable');

    const texts = (await readActivityLog()).map((entry) => entry.text);
    expect(texts).toEqual(expect.arrayContaining([
      expect.stringMatching(/IndieGala claim .*leaper: claimed/),
      expect.stringMatching(/IndieGala claim .*leaper: failed, tried again in a day/),
      expect.stringMatching(/IndieGala claim .*leaper: failed, the page lacked what the claim needs/),
    ]));
  });

  it('ignores a claim result from a page that is not an IndieGala freebie', async () => {
    const runner = Object.create(background);

    await reportOutcome(runner, 'claimed', 'https://www.indiegala.com/library');
    await reportOutcome(runner, 'claimed', 'https://example.com/leaper');
    await reportOutcome(runner, 'signed-out', 'https://example.com/leaper');
    await reportOutcome(runner, 'not-an-outcome');

    expect(await getStorageItem('indieGalaClaimed')).toBeNull();
    expect(await getStorageItem('indieGalaLoggedIn')).toBeNull();
  });

  // Pruned to what's still listed, so the record can't grow forever.
  it('forgets confirmed freebies that are no longer listed', async () => {
    await setStorageItem('indieGalaClaimed', ['leaper', 'gone-last-month']);
    vi.stubGlobal('fetch', respondWith(200, indieGalaFreebiesPage(true)));
    const { runner, claimed } = trackingRunner();

    await runner.getIndieGalaGamesList(true);

    expect(claimed).toEqual([]);
    expect(await getStorageItem('indieGalaClaimed')).toEqual(['leaper']);
  });

  // Otherwise the fallback listing tab has every listed freebie claimed again
  // on each run it serves.
  it('applies the same records to freebies the fallback listing tab reports', async () => {
    await setStorageItem('indieGalaClaimed', ['leaper']);
    const { runner, claimed } = trackingRunner();
    runner.filterAccessibleGames = async (games: unknown[]) => games;
    const freebie = { title: 'Leaper', platform: Platforms.IndieGala, link: LEAPER, img: '' };
    const other = { title: 'Last Room', platform: Platforms.IndieGala, link: 'https://freebies.indiegala.com/last-room', img: '' };

    await runner.handleMessage({ target: 'background', action: 'claimFreeGames', data: { freeGames: [freebie, other], loggedIn: true } });

    expect(claimed).toEqual(['Last Room']);
  });

  it('still claims other stores\' games from the same message as before', async () => {
    await setStorageItem('indieGalaClaimed', ['leaper']);
    const { runner, claimed } = trackingRunner();
    runner.filterAccessibleGames = async (games: unknown[]) => games;
    const freebie = { title: 'Leaper', platform: Platforms.IndieGala, link: LEAPER, img: '' };
    const gogGame = { title: 'Dead Age 2', platform: Platforms.GOG, link: 'https://www.gog.com/en/game/dead_age_2', img: '' };

    await runner.handleMessage({ target: 'background', action: 'claimFreeGames', data: { freeGames: [gogGame, freebie], loggedIn: true } });

    expect(claimed).toEqual(['Dead Age 2']);
  });
});

describe('checkGog', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  const unauthorized = async () => { throw new Error('GOG giveaway status requires a signed-in session'); };

  function gogRunner(lookup: () => Promise<void>) {
    const runner = Object.create(background);
    runner.getGogGamesList = lookup;
    const opened: { url: string; action: string }[] = [];
    runner.openTabAndSendActionToContent = async (url: string, action: string) => {
      opened.push({ url, action });
    };
    return { runner, opened };
  }

  it('opens no tab when the worker\'s own check succeeds', async () => {
    const { runner, opened } = gogRunner(async () => {});

    await runner.checkGog();

    expect(opened).toEqual([]);
  });

  it('falls back to a real gog.com tab when the worker\'s check is unauthorized', async () => {
    const { runner, opened } = gogRunner(unauthorized);

    await runner.checkGog();

    expect(opened).toEqual([{ url: GOG_HOME_URL, action: 'getFreeGames' }]);
  });

  // Otherwise gog.com opens on every scheduled run (hourly at the shortest
  // setting) with nothing to claim.
  it('does not reopen the fallback tab on the same calendar day', async () => {
    const { runner, opened } = gogRunner(unauthorized);

    await runner.checkGog();
    await runner.checkGog();

    expect(opened).toHaveLength(1);
  });

  it('opens no fallback tab once a gog.com page has reported the account signed out', async () => {
    await setStorageItem('gogLoggedIn', false);
    const { runner, opened } = gogRunner(unauthorized);

    await runner.checkGog();

    expect(opened).toEqual([]);
  });

  it('opens the fallback tab regardless when forced (a manual claim)', async () => {
    await setStorageItem('gogLoggedIn', false);
    const { runner, opened } = gogRunner(unauthorized);

    await runner.checkGog();
    await runner.checkGog(true);
    await runner.checkGog(true);

    expect(opened).toHaveLength(2);
  });

  it('does not record the fallback date when opening the tab fails, so the next run retries', async () => {
    const { runner } = gogRunner(unauthorized);
    runner.openTabAndSendActionToContent = async () => { throw new Error('tab never loaded'); };

    await expect(runner.checkGog()).rejects.toThrow();

    expect(await getStorageItem('gogLastTabCheck')).toBeNull();
  });
});

describe('recheckLogins', () => {
  const NOW = new Date('2026-12-04T10:00:00Z');
  const LOGIN_KEYS = ['gogLoggedIn', 'indieGalaLoggedIn', 'primeGamingLoggedIn', 'epicLoggedIn', 'steamLoggedIn'];
  const GAME_KEYS = ['gogGames', 'indieGalaGames', 'primeGamingGames'];
  const aGame = (platform: Platforms) => ({ title: 'T', platform, link: 'https://example.com/', img: '' });

  // Every store's answer is stubbed; each test overrides what it needs.
  function recheckRunner(answers: {
    gog?: { unauthorized: boolean };
    indieGala?: boolean | null;
    prime?: { status: 'ok' | 'no-prime' | 'signed-out' };
  } = {}) {
    const runner = Object.create(background);
    withAccess(runner, ['gog', 'indieGala', 'primeGaming']);
    runner.isRunInProgress = false;
    runner.lunaSiteOrigin = async () => 'https://luna.amazon.com';
    const calls = { gog: 0, indieGala: 0, prime: 0 };
    vi.mocked(fetchGiveaway).mockImplementation((async () => {
      calls.gog++;
      return { game: aGame(Platforms.GOG), isClaimed: false, unauthorized: answers.gog?.unauthorized ?? false };
    }) as never);
    vi.mocked(fetchFreebiesPage).mockImplementation((async () => {
      calls.indieGala++;
      return { freebies: [{ game: aGame(Platforms.IndieGala) }], loginState: answers.indieGala === undefined ? true : answers.indieGala };
    }) as never);
    runner.loadPrimeLookup = async () => {
      calls.prime++;
      const status = answers.prime?.status ?? 'ok';
      return status === 'ok' ? { status, offers: [] } : { status };
    };
    return { runner, calls };
  }

  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.mocked(fetchGiveaway).mockReset();
    vi.mocked(fetchFreebiesPage).mockReset();
    // The tabs.create spy of "opens no tab and claims nothing".
    vi.restoreAllMocks();
  });

  async function enableAll() {
    await setStorageItem('gogCheck', true);
    await setStorageItem('indieGalaCheck', true);
    await setStorageItem('primeGamingCheck', true);
  }

  it('records GOG as signed in from the status', async () => {
    await enableAll();
    const { runner } = recheckRunner();
    await runner.recheckLogins(NOW);
    expect(await getStorageItem('gogLoggedIn')).toBe(true);
  });

  it('records IndieGala as signed in from its page', async () => {
    await enableAll();
    const { runner } = recheckRunner();
    await runner.recheckLogins(NOW);
    expect(await getStorageItem('indieGalaLoggedIn')).toBe(true);
  });

  it('records Prime as signed in from the lookup', async () => {
    await enableAll();
    const { runner } = recheckRunner();
    await runner.recheckLogins(NOW);
    expect(await getStorageItem('primeGamingLoggedIn')).toBe(true);
  });

  // Signed in to an account without Prime, then to one with it: "No Prime" stayed until the next run (#185).
  it('looks again at a signed-in account recorded without Prime', async () => {
    await enableAll();
    await setStorageItem('primeGamingLoggedIn', true);
    await setStorageItem('primeGamingHasPrime', false);
    const { runner, calls } = recheckRunner();
    await runner.recheckLogins(NOW);
    expect(calls.prime).toBe(1);
    expect(await getStorageItem('primeGamingHasPrime')).toBe(true);
  });

  it('leaves a signed-in Prime member alone', async () => {
    await enableAll();
    await setStorageItem('primeGamingLoggedIn', true);
    await setStorageItem('primeGamingHasPrime', true);
    const { runner, calls } = recheckRunner();
    await runner.recheckLogins(NOW);
    expect(calls.prime).toBe(0);
  });

  it('clears a stale "no Prime" when the lookup finds Prime', async () => {
    await enableAll();
    await setStorageItem('primeGamingHasPrime', false);
    const { runner } = recheckRunner();
    await runner.recheckLogins(NOW);
    expect(await getStorageItem('primeGamingHasPrime')).toBe(true);
  });

  it('records a Prime account without membership as signed in, without Prime', async () => {
    await enableAll();
    const { runner } = recheckRunner({ prime: { status: 'no-prime' } });
    await runner.recheckLogins(NOW);
    expect(await getStorageItem('primeGamingLoggedIn')).toBe(true);
    expect(await getStorageItem('primeGamingHasPrime')).toBe(false);
  });

  it('records nothing on a signed-out answer', async () => {
    await enableAll();
    const { runner } = recheckRunner({ gog: { unauthorized: true }, indieGala: null, prime: { status: 'signed-out' } });
    await runner.recheckLogins(NOW);
    for (const key of LOGIN_KEYS) expect(await getStorageItem(key)).toBeNull();
  });

  it('writes no game list', async () => {
    await enableAll();
    const { runner } = recheckRunner();
    await runner.recheckLogins(NOW);
    for (const key of GAME_KEYS) expect(await getStorageItem(key)).toBeNull();
  });

  // Firefox follows .com's redirect to luna.amazon.de, which had no access: the sign-in stayed unseen until a
  // run's check found the site, and the popup could only say "Log in" (#164).
  describe("a country's Luna site without access", () => {
    function redirectedRunner() {
      const { runner } = recheckRunner();
      runner.loadPrimeLookup = async () => { throw new NetworkError('Failed to fetch'); };
      runner.isRedirectedToRegionalLuna = async () => true;
      runner.findLunaLandingHost = async () => 'luna.amazon.de';
      return runner;
    }

    it('is stored, so the popup asks for it', async () => {
      await enableAll();
      const runner = redirectedRunner();

      await runner.recheckLogins(NOW);

      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBe('luna.amazon.de');
      expect(await getStorageItem('primeGamingLoggedIn')).toBeNull();
    });

    it('is looked for as Prime Gaming is switched on, without waiting for the next popup or run', async () => {
      await setStorageItem('primeGamingCheck', true);
      await setStorageItem(LOGIN_RECHECK_AT_KEY, NOW.toISOString());
      const runner = redirectedRunner();

      await runner.handlePrimeSwitchOn();

      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBe('luna.amazon.de');
    });

    // The popup's opening and the switch can start one each.
    it('is looked for once when two rechecks overlap', async () => {
      await enableAll();
      const runner = redirectedRunner();
      let tabs = 0;
      runner.findLunaLandingHost = async () => { tabs += 1; return 'luna.amazon.de'; };

      await Promise.all([runner.recheckPrimeLogin(), runner.recheckPrimeLogin()]);

      expect(tabs).toBe(1);
    });

    it('is not looked for during a run, or for a switch that is off again', async () => {
      const runner = redirectedRunner();
      runner.isRunInProgress = true;
      await setStorageItem('primeGamingCheck', true);
      await runner.handlePrimeSwitchOn();
      runner.isRunInProgress = false;
      await setStorageItem('primeGamingCheck', false);
      await runner.handlePrimeSwitchOn();

      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBeNull();
    });
  });

  it('opens no tab and claims nothing', async () => {
    await enableAll();
    const { runner } = recheckRunner();
    const create = vi.spyOn(fakeBrowser.tabs, 'create').mockClear().mockResolvedValue({} as never);
    runner.claimGames = vi.fn();
    runner.openTabAndSendActionToContent = vi.fn();
    await runner.recheckLogins(NOW);
    expect(create).not.toHaveBeenCalled();
    expect(runner.claimGames).not.toHaveBeenCalled();
    expect(runner.openTabAndSendActionToContent).not.toHaveBeenCalled();
  });

  it('skips signed-in stores', async () => {
    await enableAll();
    for (const key of ['gogLoggedIn', 'indieGalaLoggedIn', 'primeGamingLoggedIn']) await setStorageItem(key, true);
    const { runner, calls } = recheckRunner();
    await runner.recheckLogins(NOW);
    expect(calls).toEqual({ gog: 0, indieGala: 0, prime: 0 });
  });

  it('skips stores switched off or without access', async () => {
    await setStorageItem('gogCheck', true);
    await setStorageItem('indieGalaCheck', false);
    await setStorageItem('primeGamingCheck', true);
    const { runner, calls } = recheckRunner();
    withAccess(runner, []);
    await runner.recheckLogins(NOW);
    expect(calls).toEqual({ gog: 0, indieGala: 0, prime: 0 });

    withAccess(runner, ['gog', 'indieGala', 'primeGaming']);
    await setStorageItem('loginRecheckAt', null);
    await runner.recheckLogins(NOW);
    expect(calls).toEqual({ gog: 1, indieGala: 0, prime: 1 });
  });

  it('never rechecks Epic or Steam', async () => {
    await enableAll();
    const { runner } = recheckRunner();
    runner.getEpicGamesList = vi.fn();
    runner.getSteamGamesList = vi.fn();
    await runner.recheckLogins(NOW);
    expect(runner.getEpicGamesList).not.toHaveBeenCalled();
    expect(runner.getSteamGamesList).not.toHaveBeenCalled();
    expect(await getStorageItem('epicLoggedIn')).toBeNull();
    expect(await getStorageItem('steamLoggedIn')).toBeNull();
  });

  it('throttles rechecks', async () => {
    await enableAll();
    const { runner, calls } = recheckRunner({ gog: { unauthorized: true } });
    await runner.recheckLogins(NOW);
    await runner.recheckLogins(new Date(NOW.getTime() + 60_000));
    expect(calls.gog).toBe(1);
    await runner.recheckLogins(new Date(NOW.getTime() + 121_000));
    expect(calls.gog).toBe(2);
  });

  // A sign-in takes less than the throttle's 2 minutes, so the popup opened after it said "Log in" still (Fab, Dec 21 2026).
  it("rechecks the store whose Log in link opened at every opening for 10 minutes, and only that store", async () => {
    await enableAll();
    const { runner, calls } = recheckRunner({ gog: { unauthorized: true }, indieGala: null });
    const at = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);
    await runner.recheckLogins(NOW);
    await setStorageItem(LOGIN_LINK_OPENED_KEY, { platform: Platforms.GOG, at: at(10).toISOString() });

    // Each opening within 2 minutes of the last one, so the throttle holds throughout.
    for (const seconds of [30, 120, 210, 300, 390, 480, 570, 600]) await runner.recheckLogins(at(seconds));
    expect(calls).toMatchObject({ gog: 9, indieGala: 1 });

    await runner.recheckLogins(at(660));
    expect(calls).toMatchObject({ gog: 9, indieGala: 1 });
  });

  it('stops rechecking within the window once that store is recorded signed in', async () => {
    await enableAll();
    const { runner, calls } = recheckRunner({ indieGala: null });
    await setStorageItem(LOGIN_LINK_OPENED_KEY, { platform: Platforms.GOG, at: NOW.toISOString() });
    await runner.recheckLogins(NOW);

    await runner.recheckLogins(new Date(NOW.getTime() + 30_000));
    await runner.recheckLogins(new Date(NOW.getTime() + 60_000));

    expect(await getStorageItem('gogLoggedIn')).toBe(true);
    expect(calls).toMatchObject({ gog: 1, indieGala: 1 });
  });

  it.each([
    ['a time that does not read', { platform: Platforms.GOG, at: 'not a date' }],
    ['a time ahead of the clock', { platform: Platforms.GOG, at: '2099-01-01T00:00:00.000Z' }],
    ['a store it does not know', { platform: 'Nowhere', at: NOW.toISOString() }],
    ['a bare time', NOW.toISOString()],
  ])('keeps the throttle for a Log in link stamp with %s', async (_name, stamp) => {
    await enableAll();
    const { runner, calls } = recheckRunner({ gog: { unauthorized: true } });
    await runner.recheckLogins(NOW);
    await setStorageItem(LOGIN_LINK_OPENED_KEY, stamp);

    await runner.recheckLogins(new Date(NOW.getTime() + 30_000));
    expect(calls.gog).toBe(1);
  });

  it('skips while a run is going', async () => {
    await enableAll();
    const { runner, calls } = recheckRunner();
    runner.isRunInProgress = true;
    await runner.recheckLogins(NOW);
    expect(calls).toEqual({ gog: 0, indieGala: 0, prime: 0 });
    expect(await getStorageItem('loginRecheckAt')).toBeNull();
  });

  it('keeps going when one store throws', async () => {
    await enableAll();
    const { runner } = recheckRunner();
    vi.mocked(fetchGiveaway).mockRejectedValue(new Error('offline'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await runner.recheckLogins(NOW);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
    expect(await getStorageItem('gogLoggedIn')).toBeNull();
    expect(await getStorageItem('indieGalaLoggedIn')).toBe(true);
  });

  it('the "recheckLogins" message runs it', async () => {
    const runner = Object.create(background);
    runner.recheckLogins = vi.fn();
    await runner.handleMessage({ target: 'background', action: 'recheckLogins' });
    expect(runner.recheckLogins).toHaveBeenCalledTimes(1);
  });

  it('the old "checkPlatformLogin" message does nothing', async () => {
    const runner = Object.create(background);
    runner.recheckLogins = vi.fn();
    runner.getSteamGamesList = vi.fn();
    runner.openTabAndSendActionToContent = vi.fn();
    await runner.handleMessage({ target: 'background', action: 'checkPlatformLogin', data: { platform: Platforms.Steam } });
    expect(runner.recheckLogins).not.toHaveBeenCalled();
    expect(runner.getSteamGamesList).not.toHaveBeenCalled();
    expect(runner.openTabAndSendActionToContent).not.toHaveBeenCalled();
  });
});

describe('claimGames resilience', () => {
  // A card's pick outside list-only mode can still have its Epic checkout open when a run begins.
  // Only Epic's claims check out with Epic, so only they wait for it.
  it("waits for a card's pick before a run's Epic claims, but not before its other stores' claims, and a pick doesn't wait for itself", async () => {
    const opened: string[] = [];
    const runner = Object.create(background);
    runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };
    runner.wait = async () => {};
    runner.setBadgeText = async () => {};
    let finishPick = () => {};
    runner.pickQueue = new Promise<void>((resolve) => { finishPick = resolve; });
    const steamGame = (id: string) => ({ title: id, platform: Platforms.Steam, link: `https://store.steampowered.com/app/${id}/` });
    const epicGame = { title: 'a', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/a' };

    await runner.claimGames([steamGame('1')] as any, undefined, { pickedByUser: true });
    const epicRun = runner.claimGames([epicGame] as any);
    const steamRun = runner.claimGames([steamGame('2')] as any);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(opened).toEqual(['https://store.steampowered.com/app/1/', 'https://store.steampowered.com/app/2/']);

    finishPick();
    await Promise.all([epicRun, steamRun]);
    expect(opened).toEqual([
      'https://store.steampowered.com/app/1/',
      'https://store.steampowered.com/app/2/',
      expect.stringContaining('store.epicgames.com/en-US/p/a'),
    ]);
  });

  it('opens every game even when an earlier claim throws', async () => {
    const opened: string[] = [];
    const runner = Object.create(background);
    runner.openTabAndSendActionToContent = async (url: string) => {
      opened.push(url);
      if (opened.length === 1) throw new Error('Receiving end does not exist');
    };
    runner.wait = async () => {};
    runner.setBadgeText = async () => {};

    await runner.claimGames([
      { title: 'A', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/a' },
      { title: 'B', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/b' },
    ] as any);

    expect(opened).toHaveLength(2);
    expect(opened[1]).toContain('/p/b');
  });

  // The run's badge comes at its end.
  it('dedupes games sharing the same link into a single tab, and sets no badge', async () => {
    const opened: string[] = [];
    const badgeTexts: string[] = [];
    const runner = Object.create(background);
    runner.openTabAndSendActionToContent = async (url: string) => {
      opened.push(url);
    };
    runner.wait = async () => {};
    runner.setBadgeText = async (text: string) => {
      badgeTexts.push(text);
    };

    // Simulates Prime Gaming's shared-URL model: every internal offer points
    // at the same claim page, so the tab-open loop must collapse to one visit.
    const sharedLink = 'https://gaming.amazon.com/home';
    await runner.claimGames([
      { title: 'Offer A', platform: Platforms.PrimeGaming, link: sharedLink },
      { title: 'Offer B', platform: Platforms.PrimeGaming, link: sharedLink },
    ] as any);

    expect(opened).toEqual([sharedLink]);
    expect(badgeTexts).toEqual([]);
  });

  it('does not dedupe games with distinct links (existing one-link-per-game platforms are unaffected)', async () => {
    const opened: string[] = [];
    const badgeTexts: string[] = [];
    const runner = Object.create(background);
    runner.openTabAndSendActionToContent = async (url: string) => {
      opened.push(url);
    };
    runner.wait = async () => {};
    runner.setBadgeText = async (text: string) => {
      badgeTexts.push(text);
    };

    await runner.claimGames([
      { title: 'A', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/a' },
      { title: 'B', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/b' },
    ] as any);

    expect(opened).toHaveLength(2);
    expect(badgeTexts).toEqual([]);
  });

  // Epic's tabs are paced apart on their own.
  it('spaces other stores\' tab opens 3 s apart, but skips waiting after the last one', async () => {
    const opened: string[] = [];
    const waits: number[] = [];
    const runner = Object.create(background);
    runner.openTabAndSendActionToContent = async (url: string) => {
      opened.push(url);
    };
    runner.wait = async (ms: number) => {
      waits.push(ms);
    };
    runner.setBadgeText = async () => {};

    await runner.claimGames([
      { title: 'A', platform: Platforms.IndieGala, link: 'https://freebies.indiegala.com/a' },
      { title: 'B', platform: Platforms.IndieGala, link: 'https://freebies.indiegala.com/b' },
      { title: 'C', platform: Platforms.IndieGala, link: 'https://freebies.indiegala.com/c' },
    ] as any);

    expect(opened).toHaveLength(3);
    // One wait between each pair of opens (3 games -> 2 waits), none trailing.
    expect(waits).toEqual([3_000, 3_000]);
  });
});

describe('a Steam key won on IndieGala\'s wheel', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const giftItem = (id: string) => `<div class="profile-private-page-library-gift-item">
    <div class="profile-private-page-library-gift-title-item"><a href="/gift-bundle/${id}">Gift link</a></div>
    <div class="profile-private-page-library-gift-title-item"><i class="fa fa-unlock"></i><span>PW${id}</span></div></div>`;
  const library = (...ids: string[]) =>
    `<div class="profile-private-page-library-tab-gameplay">${ids.map(giftItem).join('')}</div>`;
  const giftUrl = (id: string) => `https://www.indiegala.com/gift-bundle/${id}`;

  function recordOpenedTabs(runner: Record<string, unknown>) {
    const opened: { url: string; action: string; data?: unknown }[] = [];
    runner.openTabAndSendActionToContent = async (url: string, action: string, data?: unknown) => {
      opened.push(data === undefined ? { url, action } : { url, action, data });
    };
    return opened;
  }

  it('remembers the gifts already in the library before it spins', async () => {
    vi.stubGlobal('fetch', respondWith(200, library('old')));
    const runner = Object.create(background);
    const opened = recordOpenedTabs(runner);

    await runner.checkIndieGalaWheel(true);

    expect(await getStorageItem('indieGalaKnownGifts')).toEqual([giftUrl('old')]);
    expect(opened).toEqual([{ url: INDIEGALA_WHEEL_URL, action: 'spinWheel' }]);
  });

  it('opens a gift that appeared after the spin, to read its key', async () => {
    await setStorageItem('indieGalaKnownGifts', [giftUrl('old')]);
    vi.stubGlobal('fetch', respondWith(200, library('new', 'old')));
    const runner = Object.create(background);
    runner.wait = async () => {};
    const opened = recordOpenedTabs(runner);

    await runner.handleMessage({ target: 'background', action: 'wheelSpun', data: { label: '🤩 ✨ Steam key' } });

    expect(opened).toEqual([{ url: giftUrl('new'), action: 'revealGiftKey', data: { password: 'PWnew' } }]);
  });

  // The gift may show up a moment after the spin; and if it never does, a
  // Steam key prize must still not be lost.
  it('keeps a pointer to the library when a Steam key prize\'s gift never shows up', async () => {
    await setStorageItem('indieGalaKnownGifts', [giftUrl('old')]);
    const fetchMock = respondWith(200, library('old'));
    vi.stubGlobal('fetch', fetchMock);
    const runner = Object.create(background);
    runner.wait = async () => {};
    const opened = recordOpenedTabs(runner);

    await runner.handleMessage({ target: 'background', action: 'wheelSpun', data: { label: '🤩 ✨ Steam key' } });

    expect(fetchMock.mock.calls.length).toBeGreaterThan(1);
    expect(opened).toEqual([]);
    expect(await getStorageItem('pendingRedemptions')).toEqual([
      expect.objectContaining({ code: '', platform: 'IndieGala', redeemUrl: 'https://www.indiegala.com/library' }),
    ]);
  });

  it('does nothing more for any other prize', async () => {
    await setStorageItem('indieGalaKnownGifts', [giftUrl('old')]);
    vi.stubGlobal('fetch', respondWith(200, library('old')));
    const runner = Object.create(background);
    runner.wait = async () => {};
    const opened = recordOpenedTabs(runner);

    await runner.handleMessage({ target: 'background', action: 'wheelSpun', data: { label: '💿 10 GalaSilver' } });

    expect(opened).toEqual([]);
    expect(await getStorageItem('pendingRedemptions')).toBeNull();
  });

  it('takes a Steam key read from the gift to Steam\'s activation page', async () => {
    const runner = Object.create(background);
    const opened = recordOpenedTabs(runner);

    await runner.handleMessage({
      target: 'background', action: 'giftKeysRead',
      data: { keys: [{ title: 'Some Game', key: 'AAAAA-BBBBB-CCCCC', isSteam: true }] },
    }, { url: giftUrl('new'), tab: { id: 7 } });

    expect(opened).toEqual([{
      url: 'https://store.steampowered.com/account/registerkey?key=AAAAA-BBBBB-CCCCC&l=english',
      action: 'activateSteamKey',
      data: { title: 'Some Game' },
    }]);
  });

  it('keeps the gift page when its key couldn\'t be read, or isn\'t for Steam', async () => {
    const runner = Object.create(background);
    const opened = recordOpenedTabs(runner);

    await runner.handleMessage({
      target: 'background', action: 'giftKeysRead',
      data: { keys: [{ title: 'Some Game', key: null, isSteam: true }, { title: 'Uplay Game', key: 'K', isSteam: false }] },
    }, { url: giftUrl('new'), tab: { id: 7 } });

    expect(opened).toEqual([]);
    const pending = await getStorageItem<{ title: string; redeemUrl: string; platform: string }[]>('pendingRedemptions');
    expect(pending?.map((p) => [p.title, p.platform, p.redeemUrl])).toEqual([
      ['Some Game', 'IndieGala', giftUrl('new')],
      ['Uplay Game', 'IndieGala', giftUrl('new')],
    ]);
  });

  // Only an IndieGala gift page may report keys: its address, from the
  // browser, is what the pending entry links to.
  it('ignores keys reported from anywhere but an IndieGala gift page', async () => {
    const runner = Object.create(background);
    const opened = recordOpenedTabs(runner);

    await runner.handleMessage({
      target: 'background', action: 'giftKeysRead',
      data: { keys: [{ title: 'Some Game', key: 'AAAAA-BBBBB-CCCCC', isSteam: true }] },
    }, { url: 'https://evil.example/gift-bundle/x', tab: { id: 7 } });

    expect(opened).toEqual([]);
    expect(await getStorageItem('pendingRedemptions')).toBeNull();
  });

  it('submits a key only on Steam\'s activation page', async () => {
    const executeScript = vi.spyOn(fakeBrowser.scripting, 'executeScript').mockResolvedValue([{ result: true }] as never);
    const runner = Object.create(background);

    await runner.handleMessage({ target: 'background', action: 'steamRegisterKey' }, { url: 'https://store.steampowered.com/app/10/', tab: { id: 7 } });
    expect(executeScript).not.toHaveBeenCalled();

    await runner.handleMessage({ target: 'background', action: 'steamRegisterKey' }, { url: 'https://store.steampowered.com/account/registerkey?key=K', tab: { id: 7 } });
    expect(executeScript).toHaveBeenCalledTimes(1);

    // The page the extension opens itself is pinned to English.
    await runner.handleMessage({ target: 'background', action: 'steamRegisterKey' }, { url: 'https://store.steampowered.com/account/registerkey?key=K&l=english', tab: { id: 7 } });
    expect(executeScript).toHaveBeenCalledTimes(2);
    executeScript.mockRestore();
  });

  it('keeps a key Steam didn\'t take in the pending list', async () => {
    const runner = Object.create(background);

    await runner.handleMessage({
      target: 'background', action: 'steamKeyResult',
      data: { key: 'AAAAA-BBBBB-CCCCC', title: 'Some Game', outcome: 'rate-limited', products: [], message: 'Too many' },
    });

    expect(await getStorageItem('pendingRedemptions')).toEqual([
      expect.objectContaining({ code: 'AAAAA-BBBBB-CCCCC', platform: 'Steam' }),
    ]);
  });
});

describe('Steam ownership', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const searchPage = `<div id="search_result_container">
    <a class="search_result_row" href="https://store.steampowered.com/app/10/Owned_Game/"><span class="title">Owned Game</span></a>
    <a class="search_result_row" href="https://store.steampowered.com/app/30/New_Game/"><span class="title">New Game</span></a>
  </div>`;

  function stubSteam(userdata: unknown) {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
        String(input).includes('/dynamicstore/userdata/')
            ? new Response(JSON.stringify(userdata), { status: 200 })
            : new Response(searchPage, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('marks the games the account owns in the list and claims only the others', async () => {
    const fetchMock = stubSteam({ rgOwnedApps: [10] });
    const runner = Object.create(background);
    const claimed: string[] = [];
    runner.claimGames = async (games: { title: string }[]) => { claimed.push(...games.map((g) => g.title)); };

    await runner.getSteamGamesList(true);

    expect(claimed).toEqual(['New Game']);
    const stored = await getStorageItem<{ title: string; claimed?: boolean }[]>('steamGames');
    expect(stored?.map((g) => [g.title, g.claimed ?? false])).toEqual([['Owned Game', true], ['New Game', false]]);
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/dynamicstore/userdata/'), expect.objectContaining({ credentials: 'include' }));
  });

  // Steam answers it with max-age=3600: a cached copy missed a game claimed within the hour (#419, #435).
  it('reads the ownership list past the browser cache', async () => {
    const fetchMock = stubSteam({ rgOwnedApps: [] });
    const runner = Object.create(background);
    runner.claimGames = async () => {};

    await runner.getSteamGamesList(true);

    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/dynamicstore/userdata/'), expect.objectContaining({ cache: 'no-store' }));
  });

  // Ownership is a nicety on top of the listing: losing it must not cost a claim.
  it('still lists and claims when the ownership lookup fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) =>
        String(input).includes('/dynamicstore/userdata/')
            ? new Response('oops', { status: 500 })
            : new Response(searchPage, { status: 200 })));
    const runner = Object.create(background);
    runner.fetchStore = (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init);
    const claimed: string[] = [];
    runner.claimGames = async (games: { title: string }[]) => { claimed.push(...games.map((g) => g.title)); };

    await runner.getSteamGamesList(true);

    expect(claimed).toEqual(['Owned Game', 'New Game']);
  });

  it('keeps the last known in-library marks when the ownership lookup fails', async () => {
    stubSteam({ rgOwnedApps: [10] });
    const runner = Object.create(background);
    runner.claimGames = async () => {};
    await runner.getSteamGamesList(true);

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) =>
        String(input).includes('/dynamicstore/userdata/')
            ? new Response('{"unexpected": true}', { status: 200 })
            : new Response(searchPage, { status: 200 })));
    await runner.getSteamGamesList(true);

    const stored = await getStorageItem<{ title: string; claimed?: boolean }[]>('steamGames');
    expect(stored?.map((g) => [g.title, g.claimed ?? false])).toEqual([['Owned Game', true], ['New Game', false]]);
  });

  it('updates the in-library marks on a run with no new game', async () => {
    stubSteam({ rgOwnedApps: [] });
    const runner = Object.create(background);
    runner.claimGames = async () => {};
    await runner.getSteamGamesList(true);

    stubSteam({ rgOwnedApps: [10, 30] });
    await runner.getSteamGamesList(true);

    const stored = await getStorageItem<{ claimed?: boolean }[]>('steamGames');
    expect(stored?.map((g) => g.claimed)).toEqual([true, true]);
  });

  // #426: a claimed game showed "Claim" again after a run whose request went without the session.
  describe('an empty ownership answer', () => {
    const storedMarks = async () =>
      (await getStorageItem<{ title: string; claimed?: boolean }[]>('steamGames'))?.map((g) => [g.title, g.claimed ?? false]);

    it('is what Steam answers without the session, so the last known marks stay on show', async () => {
      await setStorageItem('steamGames', [
        { title: 'Owned Game', platform: Platforms.Steam, link: 'https://store.steampowered.com/app/10/Owned_Game/', img: '', claimed: true },
        { title: 'New Game', platform: Platforms.Steam, link: 'https://store.steampowered.com/app/30/New_Game/', img: '', claimed: true },
      ]);
      stubSteam({ rgOwnedApps: [] });
      const runner = Object.create(background);
      const claimed: string[] = [];
      runner.claimGames = async (games: { title: string }[]) => { claimed.push(...games.map((g) => g.title)); };

      await runner.getSteamGamesList(true, true);

      expect(await storedMarks()).toEqual([['Owned Game', true], ['New Game', true]]);
      expect(claimed).toEqual(['Owned Game', 'New Game']);
    });

    // An account that owns nothing answers the same: marks stored for another account must not cost it a free game.
    it("still claims a game marked for another account, once a day", async () => {
      await setStorageItem('steamGames', [
        { title: 'New Game', platform: Platforms.Steam, link: 'https://store.steampowered.com/app/30/New_Game/', img: '', claimed: true },
      ]);
      stubSteam({ rgOwnedApps: [] });
      const runner = Object.create(background);
      const claimed: string[] = [];
      runner.claimGames = async (games: { title: string }[]) => { claimed.push(...games.map((g) => g.title)); };

      await runner.getSteamGamesList(true);
      await runner.getSteamGamesList(true);

      expect(await storedMarks()).toEqual([['Owned Game', false], ['New Game', true]]);
      expect(claimed).toEqual(['Owned Game', 'New Game']);
    });

    // The same game's link comes with `?snr=` from a search tab and with another slug from Steam's search.
    it('keeps a mark whose stored link differs from the listed one', async () => {
      await setStorageItem('steamGames', [
        { title: 'New Game', platform: Platforms.Steam, link: 'https://store.steampowered.com/app/30/new_game/?snr=1_7_7_2300', img: '', claimed: true },
      ]);
      stubSteam({ rgOwnedApps: [] });
      const runner = Object.create(background);
      runner.claimGames = async () => {};

      await runner.getSteamGamesList(true);

      expect(await storedMarks()).toEqual([['Owned Game', false], ['New Game', true]]);
    });
  });

  // A refund, or another account signed in.
  it('takes a mark away when the answer lists apps without the game', async () => {
    await setStorageItem('steamGames', [
      { title: 'New Game', platform: Platforms.Steam, link: 'https://store.steampowered.com/app/30/New_Game/', img: '', claimed: true },
    ]);
    stubSteam({ rgOwnedApps: [10] });
    const runner = Object.create(background);
    runner.claimGames = async () => {};

    await runner.getSteamGamesList(true);

    const stored = await getStorageItem<{ title: string; claimed?: boolean }[]>('steamGames');
    expect(stored?.map((g) => [g.title, g.claimed ?? false])).toEqual([['Owned Game', true], ['New Game', false]]);
  });

  // A search tab's rows carry no ownership answer.
  describe("a Steam search tab's listing", () => {
    it('keeps the last known marks on show and claims as before', async () => {
      await setStorageItem('steamGames', [
        { title: 'Owned Game', platform: Platforms.Steam, link: 'https://store.steampowered.com/app/10/Owned_Game/', img: '', claimed: true },
      ]);
      const runner = Object.create(background);
      withAccess(runner, []);
      const claimed: string[] = [];
      runner.claimGames = async (games: { title: string }[]) => { claimed.push(...games.map((g) => g.title)); };
      const tabRow = (title: string, link: string) => ({ title, platform: Platforms.Steam, link, img: '' });

      await runner.handleMessage({
        target: 'background',
        action: 'claimFreeGames',
        data: {
          loggedIn: true,
          freeGames: [
            tabRow('Owned Game', 'https://store.steampowered.com/app/10/Owned_Game/?snr=1_7_7_230_150_1'),
            tabRow('New Game', 'https://store.steampowered.com/app/30/New_Game/?snr=1_7_7_230_150_1'),
          ],
        },
      });

      const stored = await getStorageItem<{ title: string; claimed?: boolean }[]>('steamGames');
      expect(stored?.map((g) => [g.title, g.claimed ?? false])).toEqual([['Owned Game', true], ['New Game', false]]);
      expect(claimed).toEqual(['Owned Game', 'New Game']);
    });
  });
});

describe('adding a free Steam game', () => {
  const page = 'https://store.steampowered.com/app/5711280/Vampire_Party/';

  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function stubOwnership(...answers: number[][]) {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ rgOwnedApps: answers.shift() ?? [] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  function runnerWithoutWaits() {
    const runner = Object.create(background);
    runner.wait = async () => {};
    return runner;
  }

  it("answers what the page's request got", async () => {
    vi.spyOn(fakeBrowser.scripting, 'executeScript').mockResolvedValue([{ result: 'sent' }] as never);
    const fetchMock = stubOwnership();

    await expect(runnerWithoutWaits().steamAddFreeLicense(7, 2031830, page)).resolves.toBe('sent');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // #404, #423, #427: the page was gone before Steam answered, and the game was in the library after all.
  it('answers "sent" when the page is gone but the game is in the library', async () => {
    vi.spyOn(fakeBrowser.scripting, 'executeScript').mockRejectedValue(new Error('Frame with ID 0 was removed.'));
    stubOwnership([5711280]);

    await expect(runnerWithoutWaits().steamAddFreeLicense(7, 2031830, page)).resolves.toBe('sent');
    expect((await readActivityLog()).map((entry) => entry.text)).toContain(
      "Steam claim store.steampowered.com/app/5711280/Vampire_Party/: Add to Account failed, but the game is in the library",
    );
  });

  it('looks once more after a moment, since the library can lag', async () => {
    vi.spyOn(fakeBrowser.scripting, 'executeScript').mockResolvedValue([{ result: 'failed' }] as never);
    const fetchMock = stubOwnership([], [5711280]);

    await expect(runnerWithoutWaits().steamAddFreeLicense(7, 2031830, page)).resolves.toBe('sent');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('answers "failed" when the game is not in the library either', async () => {
    vi.spyOn(fakeBrowser.scripting, 'executeScript').mockRejectedValue(new Error('Frame with ID 0 was removed.'));
    stubOwnership([], []);

    await expect(runnerWithoutWaits().steamAddFreeLicense(7, 2031830, page)).resolves.toBe('failed');
  });

  it('answers "failed" when the library cannot be read', async () => {
    vi.spyOn(fakeBrowser.scripting, 'executeScript').mockResolvedValue([{ result: 'failed' }] as never);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"unexpected": true}', { status: 200 })));
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(runnerWithoutWaits().steamAddFreeLicense(7, 2031830, page)).resolves.toBe('failed');
  });

  it('leaves "no-form" and "signed-out" as they are', async () => {
    const executeScript = vi.spyOn(fakeBrowser.scripting, 'executeScript');
    const fetchMock = stubOwnership([5711280], [5711280]);

    executeScript.mockResolvedValueOnce([{ result: 'no-form' }] as never);
    await expect(runnerWithoutWaits().steamAddFreeLicense(7, 2031830, page)).resolves.toBe('no-form');
    executeScript.mockResolvedValueOnce([{ result: 'signed-out' }] as never);
    await expect(runnerWithoutWaits().steamAddFreeLicense(7, 2031830, page)).resolves.toBe('signed-out');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("passes the claim tab's address from the message", async () => {
    const runner = runnerWithoutWaits();
    runner.steamAddFreeLicense = vi.fn(async () => 'sent');

    await runner.handleMessage(
      { target: 'background', action: 'steamAddFreeLicense', data: { subId: 2031830 } },
      { tab: { id: 7 }, url: page },
    );

    expect(runner.steamAddFreeLicense).toHaveBeenCalledWith(7, 2031830, page);
  });
});

describe('the toolbar badge after a run', () => {
  const epicGame = (slug: string) =>
    ({ title: slug, platform: Platforms.Epic, link: `https://store.epicgames.com/en-US/p/${slug}`, img: '' });

  beforeEach(() => {
    fakeBrowser.reset();
  });

  function badgeRecorder() {
    const runner = Object.create(background);
    runner.runFreeGamesChecks = async () => {};
    const badges: string[] = [];
    runner.setBadgeText = async (text: string) => { badges.push(text); };
    return { runner, badges };
  }

  async function badgeAfterRun() {
    const { runner, badges } = badgeRecorder();
    await runner.getFreeGamesList();
    return badges.at(-1);
  }

  it('shows a check mark when nothing is new', async () => {
    expect(await badgeAfterRun()).toBe('✓');
  });

  it('stamps when the stores were last checked, on a run that reached one', async () => {
    const { runner } = badgeRecorder();
    runner.runFreeGamesChecks = async () => { await runner.recordStoreOk(Platforms.Steam); };
    const before = Date.now();

    await runner.getFreeGamesList(true, undefined, 'Claim now');

    const stamped = Date.parse(await getStorageItem<string>(LAST_CHECK_AT_KEY) ?? '');
    expect(stamped).toBeGreaterThanOrEqual(before);
  });

  it('leaves the last check time alone when no store could be reached', async () => {
    await setStorageItem(LAST_CHECK_AT_KEY, '2026-12-11T09:00:00.000Z');
    const { runner } = badgeRecorder();
    runner.runFreeGamesChecks = async () => { await runner.recordStoreFailure(Platforms.Steam, new NetworkError('Failed to fetch')); };

    await runner.getFreeGamesList();

    expect(await getStorageItem(LAST_CHECK_AT_KEY)).toBe('2026-12-11T09:00:00.000Z');
  });

  it('shows "!" when a store that is on is recorded signed out', async () => {
    await setStorageItem('steamLoggedIn', false);

    expect(await badgeAfterRun()).toBe('!');
  });

  it('leaves out a signed-out store that is off', async () => {
    await setStorageItem('steamCheck', false);
    await setStorageItem('steamLoggedIn', false);
    await setStorageItem('gogLoggedIn', false);

    expect(await badgeAfterRun()).toBe('✓');
  });

  it('leaves out a store whose site access is not granted', async () => {
    const { runner, badges } = badgeRecorder();
    withAccess(runner, []);
    await setStorageItem('gogCheck', true);
    await setStorageItem('gogLoggedIn', false);

    await runner.getFreeGamesList();

    expect(badges.at(-1)).toBe('✓');
  });

  it('shows "!" while Prime Gaming\'s own Luna site lacks access, as the popup asks for it', async () => {
    const { runner, badges } = badgeRecorder();
    withAccess(runner, ['primeGaming']);
    await setStorageItem('primeGamingCheck', true);
    await setStorageItem(PRIME_REGIONAL_HOST_KEY, 'luna.amazon.de');

    await runner.getFreeGamesList();
    withAccess(runner, ['primeGaming', 'luna.amazon.de']);
    await runner.getFreeGamesList();

    expect(badges.filter((text) => text !== '…')).toEqual(['!', '✓']);
  });

  it('shows the games claimed since the popup was last opened', async () => {
    await setStorageItem('counter', 5);
    await setStorageItem('badgeSeenCounter', 3);

    expect(await badgeAfterRun()).toBe('2');
  });

  it('shows how many games are left to claim after a list-only run', async () => {
    await setStorageItem('listOnly', true);
    await setStorageItem('epicGames', [epicGame('a'), epicGame('b'), { ...epicGame('c'), future: true }]);
    await setStorageItem('epicClaimed', ['p/a']);
    await setStorageItem('steamGames', [{ title: 'Owned', platform: Platforms.Steam, link: 'https://store.steampowered.com/app/1/', img: '', claimed: true }]);

    expect(await badgeAfterRun()).toBe('1');
  });

  it('shows a claim confirmed after its run ended', async () => {
    const { runner, badges } = badgeRecorder();
    await setStorageItem('badgeSeenCounter', 0);
    await setStorageItem('counter', 1);

    await runner.handleCounterChange();

    expect(badges).toEqual(['1']);
  });

  it('keeps the run\'s "…" while a claim lands during it', async () => {
    const { runner, badges } = badgeRecorder();
    runner.isRunInProgress = true;
    await setStorageItem('counter', 1);

    await runner.handleCounterChange();

    expect(badges).toEqual([]);
  });

  it('shows "!" at once when a claim tab finds Epic signed out', async () => {
    const { runner, badges } = badgeRecorder();

    await runner.handleMessage({ target: 'background', action: 'epicClaimSignedOut' }, { url: 'https://store.epicgames.com/en-US/p/a' });

    expect(badges).toEqual(['!']);
    expect(await getStorageItem('epicLoggedIn')).toBe(false);
  });

  it('counts claims from an update on, not the ones before it', async () => {
    const { runner } = badgeRecorder();
    await setStorageItem('counter', 57);

    await runner.handleInstall({ reason: 'update', previousVersion: '4.1.5' });

    expect(await getStorageItem('badgeSeenCounter')).toBe(57);
  });

  it('keeps claims not seen yet across an update', async () => {
    const { runner } = badgeRecorder();
    await setStorageItem('counter', 57);
    await setStorageItem('badgeSeenCounter', 55);

    await runner.handleInstall({ reason: 'update', previousVersion: '4.2.0' });

    expect(await getStorageItem('badgeSeenCounter')).toBe(55);
  });
});

describe('Steam claim retries', () => {
  const NEW_GAME_LINK = 'https://store.steampowered.com/app/30/New_Game/';
  const searchPage = `<div id="search_result_container">
    <a class="search_result_row" href="https://store.steampowered.com/app/10/Owned_Game/"><span class="title">Owned Game</span></a>
    <a class="search_result_row" href="${NEW_GAME_LINK}"><span class="title">New Game</span></a>
  </div>`;
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

  beforeEach(() => {
    fakeBrowser.reset();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) =>
        String(input).includes('/dynamicstore/userdata/')
            ? new Response(JSON.stringify({ rgOwnedApps: [10] }), { status: 200 })
            : new Response(searchPage, { status: 200 })));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function claimRecorder() {
    const runner = Object.create(background);
    const claimed: string[] = [];
    runner.claimGames = async (games: { title: string }[]) => { claimed.push(...games.map((g) => g.title)); };
    return { runner, claimed };
  }

  it('claims a listed game the account still lacks, even one listed before', async () => {
    await setStorageItem('steamGames', [{ title: 'New Game', link: NEW_GAME_LINK, img: '', platform: Platforms.Steam }]);
    const { runner, claimed } = claimRecorder();

    await runner.getSteamGamesList(true);

    expect(claimed).toEqual(['New Game']);
  });

  it('opens no more claim tabs once a tab records Steam signed out', async () => {
    const runner = Object.create(background);
    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string) => {
      opened.push(url);
      await setStorageItem('steamLoggedIn', false);
    };
    runner.wait = async () => {};
    runner.filterByReviewThreshold = async (games: unknown[]) => games;
    const game = (id: number) => ({ title: `Game ${id}`, link: `https://store.steampowered.com/app/${id}/`, img: '', platform: Platforms.Steam });

    await runner.claimSteamGames([game(1), game(2)]);

    expect(opened).toEqual(['https://store.steampowered.com/app/1/']);
  });

  it('opens every claim tab on "Claim now" while Steam was recorded signed out before it', async () => {
    await setStorageItem('steamLoggedIn', false);
    const runner = Object.create(background);
    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };
    runner.wait = async () => {};
    runner.filterByReviewThreshold = async (games: unknown[]) => games;
    const game = (id: number) => ({ title: `Game ${id}`, link: `https://store.steampowered.com/app/${id}/`, img: '', platform: Platforms.Steam });

    await runner.claimSteamGames([game(1), game(2)], true);

    expect(opened).toHaveLength(2);
  });

  it('records the attempt and tries a game at most once a day', async () => {
    const { runner, claimed } = claimRecorder();

    await runner.getSteamGamesList(true);
    await runner.getSteamGamesList(true);

    expect(claimed).toEqual(['New Game']);
    const attempts = await getStorageItem<Record<string, string>>('steamClaimAttempts');
    expect(Object.keys(attempts ?? {})).toEqual([NEW_GAME_LINK]);
  });

  it('tries again once a day has passed', async () => {
    await setStorageItem('steamClaimAttempts', { [NEW_GAME_LINK]: hoursAgo(25) });
    const { runner, claimed } = claimRecorder();

    await runner.getSteamGamesList(true);

    expect(claimed).toEqual(['New Game']);
  });

  it('tries again at once on "Claim now"', async () => {
    await setStorageItem('steamClaimAttempts', { [NEW_GAME_LINK]: hoursAgo(1) });
    const { runner, claimed } = claimRecorder();

    await runner.getSteamGamesList(true, true);

    expect(claimed).toEqual(['New Game']);
  });

  it('opens no claim tab while Steam is recorded signed out, except on "Claim now"', async () => {
    await setStorageItem('steamLoggedIn', false);
    const { runner, claimed } = claimRecorder();

    await runner.getSteamGamesList(true);
    expect(claimed).toEqual([]);
    expect(await getStorageItem('steamClaimAttempts')).toBeNull();

    await runner.getSteamGamesList(true, true);
    expect(claimed).toEqual(['New Game']);
  });

  it('drops the attempts of games no longer listed', async () => {
    await setStorageItem('steamClaimAttempts', { 'https://store.steampowered.com/app/99/Old/': hoursAgo(2) });
    const { runner } = claimRecorder();

    await runner.getSteamGamesList(true);

    expect(Object.keys((await getStorageItem<Record<string, string>>('steamClaimAttempts')) ?? {})).toEqual([NEW_GAME_LINK]);
  });

  it('passes "Claim now" on to the Steam check', async () => {
    const runner = Object.create(background);
    runner.getEpicGamesList = vi.fn(async () => {});
    runner.getSteamGamesList = vi.fn(async () => {});
    runner.readGrantedAccess = async () => new Set();
    await setStorageItem('steamCheck', true);
    await setStorageItem('epicCheck', false);

    await runner.runFreeGamesChecks(true);

    expect(runner.getSteamGamesList).toHaveBeenCalledWith(true, true);
  });
  // #350: Steam's free search also returns a game whose free package belongs to another app; its row has a price.
  it('neither lists nor claims a search result whose own price is above zero', async () => {
    const pricedPage = `<div id="search_result_container">
      <a class="search_result_row" href="https://store.steampowered.com/app/24010/Train_Simulator_Classic/"><span class="title">Train Simulator Classic</span>
        <div class="discount_block search_discount_block" data-price-final="599" data-discount="80"></div></a>
      <a class="search_result_row" href="${NEW_GAME_LINK}"><span class="title">New Game</span>
        <div class="discount_block search_discount_block" data-price-final="0" data-discount="100"></div></a>
    </div>`;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) =>
        String(input).includes('/dynamicstore/userdata/')
            ? new Response(JSON.stringify({ rgOwnedApps: [] }), { status: 200 })
            : new Response(pricedPage, { status: 200 })));
    const { runner, claimed } = claimRecorder();

    await runner.getSteamGamesList(true);

    expect(claimed).toEqual(['New Game']);
    expect((await getStorageItem<{ title: string }[]>('steamGames'))?.map((game) => game.title)).toEqual(['New Game']);
  });

  // #350: the claim tab found no -100% offer on the game's page. Logged for problem reports, with no warning,
  // since a sale that ended looks the same; the game's attempt stands, so it's tried again tomorrow.
  it('logs a Steam claim tab that found no free offer, and records no health', async () => {
    const runner = Object.create(background);
    const url = 'https://store.steampowered.com/app/24010/Train_Simulator_Classic/?snr=1_7_7_2300_150_1';
    await setStorageItem('steamClaimAttempts', { 'https://store.steampowered.com/app/24010/Train_Simulator_Classic/': '2026-12-18T08:08:42.864Z' });

    await runner.handleMessage({ target: 'background', action: 'steamClaimNoFreeOffer' }, { url } as never);

    expect(await getStorageItem(healthKey(Platforms.Steam, 'claim'))).toBeFalsy();
    expect(await getStorageItem('steamClaimAttempts')).toEqual({ 'https://store.steampowered.com/app/24010/Train_Simulator_Classic/': '2026-12-18T08:08:42.864Z' });
    expect((await readActivityLog()).at(-1)?.text).toBe(
      'Steam claim store.steampowered.com/app/24010/Train_Simulator_Classic/: no free offer on its page, so not claimed',
    );
  });
});

// The list is written even when empty, or the popup keeps showing the last
// giveaway long after it ended.
describe('a store with nothing free', () => {
  const pastGiveaway = { title: 'Asleep: Act 1', platform: Platforms.Steam, link: 'https://store.steampowered.com/app/1583850/', img: '' };

  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('clears the Steam list when the search page lists no free game', async () => {
    await setStorageItem('steamGames', [pastGiveaway]);
    vi.stubGlobal('fetch', respondWith(200, '<div id="search_result_container"></div>'));
    const runner = Object.create(background);

    await runner.getSteamGamesList(true);

    expect(await getStorageItem('steamGames')).toEqual([]);
  });

  it('keeps the Steam list when the page has no result list at all', async () => {
    await setStorageItem('steamGames', [pastGiveaway]);
    vi.stubGlobal('fetch', respondWith(200, '<title>Just a moment...</title>'));
    const runner = Object.create(background);

    await expect(runner.getSteamGamesList(true)).rejects.toThrow(StoreChangedError);

    expect(await getStorageItem('steamGames')).toEqual([pastGiveaway]);
  });

  it('clears the GOG list when no giveaway is running', async () => {
    await setStorageItem('gogGames', [{ ...pastGiveaway, platform: Platforms.GOG }]);
    vi.stubGlobal('fetch', gogRespondWith(404, '{"message":"No active giveaway"}', false));
    const runner = Object.create(background);

    await runner.getGogGamesList(true);

    expect(await getStorageItem('gogGames')).toEqual([]);
  });

  // The giveaway comes from the public homepage, so it shows even when the
  // worker's status check isn't signed in.
  it('lists the homepage giveaway on the worker\'s ambiguous 401', async () => {
    await setStorageItem('gogGames', [{ ...pastGiveaway, platform: Platforms.GOG }]);
    vi.stubGlobal('fetch', gogRespondWith(401, '{"message":"Unauthorized"}'));
    const runner = Object.create(background);

    await expect(runner.getGogGamesList(true)).rejects.toThrow();

    expect((await getStorageItem<{ title: string }[]>('gogGames'))?.map((g) => g.title)).toEqual(['Dead Age 2']);
  });

  it('claims the running GOG giveaway for a signed-in account that has not claimed it', async () => {
    vi.stubGlobal('fetch', gogRespondWith(200, '{"isClaimed":false}'));
    const runner = Object.create(background);
    const claimed: string[][] = [];
    runner.claimGames = async (games: { title: string }[]) => { claimed.push(games.map((g) => g.title)); };

    await runner.getGogGamesList(true);

    expect(claimed).toEqual([['Dead Age 2']]);
    expect((await getStorageItem<{ claimed?: boolean }[]>('gogGames'))?.[0]?.claimed).toBe(false);
  });

  it('does not claim a GOG giveaway the account already has', async () => {
    vi.stubGlobal('fetch', gogRespondWith(200, '{"isClaimed":true}'));
    const runner = Object.create(background);
    let claimCalls = 0;
    runner.claimGames = async () => { claimCalls++; };

    await runner.getGogGamesList(true);

    expect(claimCalls).toBe(0);
    expect((await getStorageItem<{ claimed?: boolean }[]>('gogGames'))?.[0]?.claimed).toBe(true);
  });

  it('opens at most one GOG claim tab a day per giveaway, unless forced', async () => {
    vi.stubGlobal('fetch', gogRespondWith(200, '{"isClaimed":false}'));
    const runner = Object.create(background);
    let claimCalls = 0;
    runner.claimGames = async () => { claimCalls++; };

    await runner.getGogGamesList(true);
    await runner.getGogGamesList(true);
    expect(claimCalls).toBe(1);

    await runner.getGogGamesList(true, true);
    expect(claimCalls).toBe(2);
  });
});

// A claimed GOG giveaway kept "Claim" in Free Games: its mark came only from the next run's status (#426).
describe('GOG claimed marks', () => {
  const DEAD_AGE = 'https://www.gog.com/en/game/dead_age_2';

  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // Its claim tab confirms as GOG's content script does: no title, the tab's own address.
  function confirmingRunner() {
    const runner = Object.create(background);
    runner.claimGames = async (games: { link: string }[]) => {
      for (const game of games) {
        await runner.handleMessage({ target: 'background', action: 'claimConfirmed', data: { platform: Platforms.GOG } }, { url: game.link } as never);
      }
    };
    return runner;
  }

  const storedMark = async () => (await getStorageItem<{ claimed?: boolean }[]>('gogGames'))?.map((game) => game.claimed);

  it('marks the giveaway claimed as soon as its claim tab confirms', async () => {
    vi.stubGlobal('fetch', gogRespondWith(200, '{"isClaimed":false}'));

    await confirmingRunner().getGogGamesList(true);

    expect(await storedMark()).toEqual([true]);
  });

  // The worker's request may go without the session cookie.
  it("keeps the mark through the worker's 401", async () => {
    await setStorageItem('gogGames', [{ title: 'Dead Age 2', platform: Platforms.GOG, link: DEAD_AGE, img: '', claimed: true }]);
    vi.stubGlobal('fetch', gogRespondWith(401, '{"message":"Unauthorized"}'));

    await expect(Object.create(background).getGogGamesList(false)).rejects.toThrow();

    expect(await storedMark()).toEqual([true]);
  });

  // The status answers 404 while it knows no running giveaway, though the homepage lists one.
  it('keeps the mark through a 404, and opens no claim tab for the game', async () => {
    await setStorageItem('gogGames', [{ title: 'Dead Age 2', platform: Platforms.GOG, link: DEAD_AGE, img: '', claimed: true }]);
    vi.stubGlobal('fetch', gogRespondWith(404, '{"message":"No active giveaway"}'));
    const runner = Object.create(background);
    let claimCalls = 0;
    runner.claimGames = async () => { claimCalls++; };

    await runner.getGogGamesList(true, true);

    expect(await storedMark()).toEqual([true]);
    expect(claimCalls).toBe(0);
  });

  it("follows the status's 200, which can take a mark away", async () => {
    await setStorageItem('gogGames', [{ title: 'Dead Age 2', platform: Platforms.GOG, link: DEAD_AGE, img: '', claimed: true }]);
    vi.stubGlobal('fetch', gogRespondWith(200, '{"isClaimed":false}'));
    const runner = Object.create(background);
    runner.claimGames = async () => {};

    await runner.getGogGamesList(true);

    expect(await storedMark()).toEqual([false]);
  });

  it("doesn't carry the last giveaway's mark to a new one", async () => {
    await setStorageItem('gogGames', [{ title: 'Old Game', platform: Platforms.GOG, link: 'https://www.gog.com/en/game/old_game', img: '', claimed: true }]);
    vi.stubGlobal('fetch', gogRespondWith(404, '{"message":"No active giveaway"}'));
    const runner = Object.create(background);
    runner.claimGames = async () => {};

    await runner.getGogGamesList(true);

    expect(await storedMark()).toEqual([undefined]);
  });
});

describe('waitForTabToLoad', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Right after tabs.create, Firefox reports the new tab as "complete" on
  // about:blank; a message sent then reaches a page still loading.
  it('waits past the about:blank "complete" Firefox reports for a new tab', async () => {
    const states = [
      { status: 'complete', url: 'about:blank' },
      { status: 'loading', url: 'https://www.indiegala.com/' },
      { status: 'complete', url: 'https://www.indiegala.com/' },
    ];
    let calls = 0;
    vi.spyOn(fakeBrowser.tabs, 'get').mockImplementation((async () => ({ id: 1, ...states[Math.min(calls++, states.length - 1)] })) as never);
    const runner = Object.create(background);

    await runner.waitForTabToLoad(1);

    expect(calls).toBe(3);
  });

  it('resolves at once for a tab that has already loaded its page', async () => {
    const get = vi.spyOn(fakeBrowser.tabs, 'get').mockResolvedValue({ id: 1, status: 'complete', url: 'https://store.epicgames.com/p/flotsam-266287' } as never);
    const runner = Object.create(background);

    await runner.waitForTabToLoad(1);

    expect(get).toHaveBeenCalledTimes(1);
  });

  // Never hangs a claim run: a tab that never gets past about:blank is given up on.
  it('rejects once a tab never loads its page', async () => {
    vi.spyOn(fakeBrowser.tabs, 'get').mockResolvedValue({ id: 1, status: 'complete', url: 'about:blank' } as never);
    const runner = Object.create(background);

    await expect(runner.waitForTabToLoad(1, 300)).rejects.toThrow(/didn't load/);
  });
});

describe('checkIndieGalaWheel', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    // The library snapshot taken before each spin.
    vi.stubGlobal('fetch', respondWith(200, '<div class="profile-private-page-library-tab-gameplay"></div>'));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('opens the IndieGala homepage to spin when due and enabled', async () => {
    const opened: { url: string; action: string }[] = [];
    const runner = Object.create(background);
    runner.openTabAndSendActionToContent = async (url: string, action: string) => {
      opened.push({ url, action });
    };

    await runner.checkIndieGalaWheel(true);

    expect(opened).toEqual([{ url: INDIEGALA_WHEEL_URL, action: 'spinWheel' }]);
  });

  it('does nothing when the wheel check is disabled', async () => {
    const opened: string[] = [];
    const runner = Object.create(background);
    runner.openTabAndSendActionToContent = async (url: string) => {
      opened.push(url);
    };

    await runner.checkIndieGalaWheel(false);

    expect(opened).toEqual([]);
  });

  it('does not re-open the tab twice on the same calendar day', async () => {
    const opened: string[] = [];
    const runner = Object.create(background);
    runner.openTabAndSendActionToContent = async (url: string) => {
      opened.push(url);
    };

    await runner.checkIndieGalaWheel(true);
    await runner.checkIndieGalaWheel(true);

    expect(opened).toHaveLength(1);
  });

  it('opens the tab again once the calendar day changes', async () => {
    const opened: string[] = [];
    const runner = Object.create(background);
    runner.openTabAndSendActionToContent = async (url: string) => {
      opened.push(url);
    };
    await setStorageItem('indieGalaWheelLastCheck', new Date('2026-01-01T00:00:00Z').toISOString());

    await runner.checkIndieGalaWheel(true);

    expect(opened).toHaveLength(1);
  });

  it('records the last-check date so the next same-day call is a no-op', async () => {
    const runner = Object.create(background);
    runner.openTabAndSendActionToContent = async () => {};

    await runner.checkIndieGalaWheel(true);

    const lastCheck = await getStorageItem<string>('indieGalaWheelLastCheck');
    expect(lastCheck).not.toBeNull();
    expect(areDatesDifferent(lastCheck!, new Date().toISOString())).toBe(false);
  });

  // A failed open (tab never loads, content script unreachable) must not skip
  // the wheel until tomorrow.
  it('does not record the last-check date when opening the tab fails, so the next call retries', async () => {
    const runner = Object.create(background);
    runner.openTabAndSendActionToContent = async () => {
      throw new Error('Could not establish connection');
    };

    await expect(runner.checkIndieGalaWheel(true)).rejects.toThrow();
    expect(await getStorageItem<string>('indieGalaWheelLastCheck')).toBeNull();

    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string) => {
      opened.push(url);
    };
    await runner.checkIndieGalaWheel(true);
    expect(opened).toEqual([INDIEGALA_WHEEL_URL]);
  });
});

// A feature is effective only when its flag is on AND its hosts are granted: an
// update from a release without these hosts keeps every flag but grants nothing.
describe('optional host access', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  function checksRunner() {
    const runner = Object.create(background);
    runner.getEpicGamesList = async () => {};
    runner.getSteamGamesList = async () => {};
    const calls: Record<string, unknown[]> = { gog: [], wheel: [], indieGala: [], prime: [] };
    runner.getGogGamesList = async (shouldClaim: boolean) => { calls.gog.push(shouldClaim); };
    runner.checkIndieGalaWheel = async (shouldSpin: boolean) => { calls.wheel.push(shouldSpin); };
    runner.getIndieGalaGamesList = async (shouldClaim: boolean) => { calls.indieGala.push(shouldClaim); };
    runner.checkPrimeGaming = async (shouldCheck: boolean) => { calls.prime.push(shouldCheck); };
    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };
    return { runner, calls, opened };
  }

  it('runFreeGamesChecks skips GOG without gog access, even though its toggle defaults on', async () => {
    const { runner, calls, opened } = checksRunner();
    withAccess(runner, []);

    await runner.runFreeGamesChecks();

    expect(calls.gog).toEqual([]);
    expect(opened).toEqual([]);
  });

  it('runFreeGamesChecks neither spins, lists nor claims IndieGala without indieGala access', async () => {
    await setStorageItem('indieGalaCheck', true);
    await setStorageItem('indieGalaWheelCheck', true);
    const { runner, calls, opened } = checksRunner();
    withAccess(runner, ['gog', 'primeGaming']);

    await runner.runFreeGamesChecks();

    expect(calls.wheel).toEqual([false]);
    expect(calls.indieGala).toEqual([]);
    expect(opened).toEqual([]);
  });

  it('runFreeGamesChecks does not check Prime Gaming without primeGaming access', async () => {
    await setStorageItem('primeGamingCheck', true);
    const { runner, calls } = checksRunner();
    withAccess(runner, ['gog', 'indieGala']);

    await runner.runFreeGamesChecks();

    expect(calls.prime).toEqual([false]);
  });

  it('runFreeGamesChecks runs every enabled platform once its access is granted', async () => {
    await setStorageItem('gogCheck', true);
    await setStorageItem('indieGalaCheck', true);
    await setStorageItem('indieGalaWheelCheck', true);
    await setStorageItem('primeGamingCheck', true);
    const { runner, calls } = checksRunner();
    withAccess(runner, ['gog', 'indieGala', 'primeGaming']);

    await runner.runFreeGamesChecks();

    expect(calls).toEqual({ gog: [true], wheel: [true], indieGala: [true], prime: [true] });
  });

  // Claiming reveals the Amazon code; without gog access there is no script on
  // gog.com to redeem it, so the code would be spent and lost.
  it('claimPrimeOffers skips store-linked offers whose redeem store lacks access', async () => {
    await setStorageItem('primeGamingClaimGog', true);
    await setStorageItem('primeGamingClaimWindows', true);
    await setStorageItem('primeGamingClaimLegacy', true);
    await setStorageItem('primeGamingClaimEpic', true);
    const runner = Object.create(background);
    withAccess(runner, ['primeGaming', 'legacyGames']);
    const claimed: string[][] = [];
    runner.claimGames = async (games: { title: string }[]) => { claimed.push(games.map((g) => g.title)); };

    await runner.claimPrimeOffers([
      primeOffer('Zoria', false, 'GOG'),
      primeOffer('Halo', false, 'Windows'),
      primeOffer('Cryptex', false, 'Legacy'),
      primeOffer('Hue', false, 'Epic'),
      primeOffer('Wall World 2', false, 'AmazonGames'),
    ]);

    expect(claimed).toEqual([['Cryptex', 'Hue', 'Wall World 2']]);
  });

  it('claimFreeGames drops claims-page Prime offers whose redeem store lacks access', async () => {
    const runner = Object.create(background);
    withAccess(runner, ['primeGaming']);
    const claimed: string[][] = [];
    runner.claimGames = async (games: { title: string }[]) => { claimed.push(games.map((g) => g.title)); };
    const game = (title: string, platform: Platforms, link: string) => ({ title, platform, link, img: '' });

    await runner.handleMessage({
      target: 'background',
      action: 'claimFreeGames',
      data: {
        loggedIn: true,
        freeGames: [
          game('Internal', Platforms.PrimeGaming, PRIME_GAMING_HOME_URL),
          game('Zoria', Platforms.PrimeGaming, 'https://luna.amazon.com/claims/zoria-gog/dp/abc?ingress=amzn'),
          game('Hue', Platforms.PrimeGaming, 'https://luna.amazon.com/claims/hue-epic/dp/def'),
          game('Doom', Platforms.Epic, 'https://store.epicgames.com/en-US/p/doom'),
        ],
      },
    });

    expect(claimed).toEqual([['Internal', 'Hue', 'Doom']]);
  });

  it('claimFreeGames opens no address outside the game\'s own store', async () => {
    const runner = Object.create(background);
    withAccess(runner, ['gog', 'indieGala', 'primeGaming']);
    runner.claimGames = vi.fn(async () => {});
    runner.claimIndieGalaFreebies = vi.fn(async () => {});
    const link = 'https://evil.example/';

    await runner.handleMessage({
      target: 'background',
      action: 'claimFreeGames',
      data: { loggedIn: true, freeGames: [...[Platforms.GOG, Platforms.PrimeGaming, Platforms.IndieGala, Platforms.Steam].map((platform) => ({ title: 'A', platform, link, img: '' })), null] },
    });

    expect(runner.claimGames).not.toHaveBeenCalled();
    expect(runner.claimIndieGalaFreebies).not.toHaveBeenCalled();
    expect(await getStorageItem('indieGalaGames')).toBeNull();
  });

  it.each([
    ['a store page', 'https://www.gog.com/en/', 0],
    ['the popup', fakeBrowser.runtime.getURL('/popup.html' as never), 1],
  ])('takes a claim request from %s: %s', async (_from, url, runs) => {
    const runner = Object.create(background);
    runner.getFreeGamesList = vi.fn(async () => {});

    await runner.handleMessage({ target: 'background', action: 'claim' }, { url } as never);

    expect(runner.getFreeGamesList).toHaveBeenCalledTimes(runs);
  });

  it('claimFreeGames claims nothing from Prime Gaming once its own access is gone', async () => {
    const runner = Object.create(background);
    withAccess(runner, []);
    const claimed: string[][] = [];
    runner.claimGames = async (games: { title: string }[]) => { claimed.push(games.map((g) => g.title)); };

    await runner.handleMessage({
      target: 'background',
      action: 'claimFreeGames',
      data: { loggedIn: true, freeGames: [{ title: 'Internal', platform: Platforms.PrimeGaming, link: PRIME_GAMING_HOME_URL, img: '' }] },
    });

    expect(claimed.flat()).toEqual([]);
  });
});

describe('syncContentScripts', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  function stubScripting(registered: { id: string }[] = []) {
    const registeredIds: string[][] = [];
    vi.spyOn(fakeBrowser.scripting, 'getRegisteredContentScripts').mockResolvedValue(registered as never);
    vi.spyOn(fakeBrowser.scripting, 'registerContentScripts').mockImplementation((async (scripts: { id: string }[]) => {
      registeredIds.push(scripts.map((script) => script.id));
    }) as never);
    vi.spyOn(fakeBrowser.scripting, 'unregisterContentScripts').mockResolvedValue(undefined as never);
    return registeredIds;
  }

  it('registers the runtime content scripts of the granted groups', async () => {
    const registeredIds = stubScripting();
    const runner = Object.create(background);
    withAccess(runner, ['gog', 'microsoft']);

    await runner.syncContentScripts();

    expect(registeredIds).toEqual([['gog', 'microsoft']]);
  });

  // Called from main() and from permissions.onAdded at once when a grant wakes
  // the worker: overlapping syncs would both register the same id and fail.
  it('serializes overlapping syncs so a script is never registered twice', async () => {
    const registeredIds = stubScripting();
    const runner = Object.create(background);
    withAccess(runner, ['gog']);
    let registered: { id: string }[] = [];
    vi.mocked(fakeBrowser.scripting.getRegisteredContentScripts).mockImplementation((async () => registered) as never);
    vi.mocked(fakeBrowser.scripting.registerContentScripts).mockImplementation((async (scripts: { id: string }[]) => {
      registeredIds.push(scripts.map((script) => script.id));
      registered = [...registered, ...scripts];
    }) as never);

    await Promise.all([runner.syncContentScripts(), runner.syncContentScripts()]);

    expect(registeredIds).toEqual([['gog']]);
  });

  it('logs a failing sync instead of rejecting, so background start-up carries on', async () => {
    vi.spyOn(fakeBrowser.scripting, 'getRegisteredContentScripts').mockRejectedValue(new Error('scripting unavailable') as never);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const runner = Object.create(background);
    withAccess(runner, ['gog']);

    await expect(runner.syncContentScripts()).resolves.toBeUndefined();
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });
});

describe('completePendingAccessRequest', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  // The popup may close while its prompt is open (Firefox does), so nothing
  // there is left to turn the flag on when the grant lands.
  it('turns on the toggle whose request the grant answered, and forgets the request', async () => {
    await setStorageItem('pendingAccessRequest', { toggle: 'primeGamingClaimGog', requestedAt: new Date().toISOString() });
    const runner = Object.create(background);
    withAccess(runner, ['primeGaming', 'gog']);

    await runner.completePendingAccessRequest();

    expect(await getStorageItem<boolean>('primeGamingClaimGog')).toBe(true);
    expect(await getStorageItem('pendingAccessRequest')).toBeNull();
  });

  it('leaves the toggle alone while its hosts are still not all granted', async () => {
    await setStorageItem('pendingAccessRequest', { toggle: 'primeGamingClaimGog', requestedAt: new Date().toISOString() });
    const runner = Object.create(background);
    withAccess(runner, ['gog']);

    await runner.completePendingAccessRequest();

    expect(await getStorageItem<boolean>('primeGamingClaimGog')).toBeNull();
  });

  // The popup turns the wheel on with IndieGala; a request finished by the
  // background must do the same.
  it('also turns on the toggles enabled together with the requested one', async () => {
    await setStorageItem('pendingAccessRequest', { toggle: 'indieGalaCheck', requestedAt: new Date().toISOString() });
    const runner = Object.create(background);
    withAccess(runner, ['indieGala']);

    await runner.completePendingAccessRequest();

    expect(await getStorageItem<boolean>('indieGalaCheck')).toBe(true);
    expect(await getStorageItem<boolean>('indieGalaWheelCheck')).toBe(true);
  });

  // The popup picks them as Prime Gaming goes on; a request the background finishes must too.
  it("picks Prime Gaming's Epic and GOG offers for the stores that are on", async () => {
    await setStorageItem('pendingAccessRequest', { toggle: 'primeGamingCheck', requestedAt: new Date().toISOString() });
    await setStorageItem('gogCheck', true);
    const runner = Object.create(background);
    withAccess(runner, ['primeGaming', 'gog']);

    await runner.completePendingAccessRequest();

    expect(await getStorageItem<boolean>('primeGamingCheck')).toBe(true);
    expect(await getStorageItem<boolean>('primeGamingClaimEpic')).toBe(true);
    expect(await getStorageItem<boolean>('primeGamingClaimGog')).toBe(true);
  });

  it('leaves Prime Gaming\'s Epic and GOG offers alone for stores that are off', async () => {
    await setStorageItem('pendingAccessRequest', { toggle: 'primeGamingCheck', requestedAt: new Date().toISOString() });
    await setStorageItem('epicCheck', false);
    const runner = Object.create(background);
    withAccess(runner, ['primeGaming']);

    await runner.completePendingAccessRequest();

    expect(await getStorageItem<boolean>('primeGamingClaimEpic')).toBeNull();
    expect(await getStorageItem<boolean>('primeGamingClaimGog')).toBeNull();
  });

  it('does nothing without a pending request', async () => {
    const runner = Object.create(background);
    withAccess(runner, ['primeGaming', 'gog']);

    await runner.completePendingAccessRequest();

    expect(await getStorageItem<boolean>('primeGamingClaimGog')).toBeNull();
  });
});

// A minimal freeGamesPromotions payload: each title free right now.
function epicPromotions(...slugs: string[]) {
  const elements = slugs.map((slug) => ({
    title: slug,
    catalogNs: { mappings: [{ pageSlug: slug }] },
    price: { totalPrice: { discountPrice: 0 } },
    promotions: {
      promotionalOffers: [{ promotionalOffers: [{ startDate: '2026-10-29T15:00:00Z', endDate: '2026-11-05T15:00:00Z' }] }],
    },
  }));
  return respondWith(200, JSON.stringify({ data: { Catalog: { searchStore: { elements } } } }));
}

const epicLink = (slug: string) => `https://store.epicgames.com/en-US/p/${slug}`;

// Holds a key's first read (a run's read before its write) long enough for a claim
// tab's report to be handled in between, unless the report waits for the run's write.
function holdFirstRead(key: string): Promise<void> {
  let reached: () => void = () => {};
  const isReached = new Promise<void>((resolve) => { reached = resolve; });
  const read = storage.getItem.bind(storage);
  let isHeld = false;
  vi.spyOn(storage, 'getItem').mockImplementation(async (storageKey: string, ...rest: unknown[]) => {
    const value = await read(storageKey as never, ...(rest as []));
    if (storageKey === `local:${key}` && !isHeld) {
      isHeld = true;
      reached();
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return value as never;
  });
  return isReached;
}

// The real claim loop with tabs that open and close at once: claimEpicGames
// stamps each game's attempt as its tab opens, inside the loop.
function recordClaimBatches(runner: typeof background): string[][] {
  const claimed: string[][] = [];
  runner.wait = async () => {};
  runner.openClaimTab = async () => undefined;
  const claimGames = background.claimGames;
  runner.claimGames = async (...args: Parameters<typeof claimGames>) => {
    claimed.push(args[0].map((game) => game.link));
    await claimGames.apply(runner, args);
  };
  return claimed;
}

// This week's Epic list was mostly the store search's -100% sales: saved alone, the curated list hid them for as long
// as the search took (up to 15 s, on every run), and after a failed search until a later run's search answered.
describe("Epic's stored list while its extra sources are asked", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const tomorrow = () => new Date(Date.now() + 24 * 60 * 60_000).toISOString();
  const yesterday = () => new Date(Date.now() - 24 * 60 * 60_000).toISOString();
  const curatedBefore = (slug: string, endDate: string) => ({ title: slug, platform: Platforms.Epic, link: epicLink(slug), img: '', endDate });
  const sale = (slug: string, endDate: string) => ({ ...curatedBefore(slug, endDate), epicSale: true });
  const titles = async () => ((await getStorageItem<{ title: string }[]>('epicGames')) ?? []).map((game) => game.title);
  const answered = (games: EpicExtras['games'], failedSources: EpicExtras['failedSources'] = [], failures: unknown[] = []): EpicExtras =>
    ({ games, failures, failedSources });

  function listingRunner(extras: Promise<EpicExtras>) {
    const runner = Object.create(background);
    const claimedFrom: string[][] = [];
    runner.loadEpicExtras = () => extras;
    runner.claimEpicGames = async (listed: { title: string }[]) => { claimedFrom.push(listed.map((game) => game.title)); };
    runner.tidyEpicListing = async () => {};
    return { runner, claimedFrom };
  }

  it("keeps the last listing's sales on show while the store search is asked again", async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    const pinlody = sale('pinlody-0befd9', tomorrow());
    await setStorageItem('epicGames', [pinlody]);
    let answer: (extras: EpicExtras) => void = () => {};
    const { runner } = listingRunner(new Promise((resolve) => { answer = resolve; }));

    const listing = runner.getEpicGamesList(false, false, true);
    await vi.waitFor(async () => expect(await titles()).toContain('home-19212a'));

    expect(await titles()).toEqual(['home-19212a', 'pinlody-0befd9']);
    answer(answered([pinlody]));
    await listing;
    expect(await titles()).toEqual(['home-19212a', 'pinlody-0befd9']);
  });

  it("drops a sale the search no longer lists once every source answered", async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    await setStorageItem('epicGames', [sale('pinlody-0befd9', tomorrow())]);
    const { runner } = listingRunner(Promise.resolve(answered([])));

    await runner.getEpicGamesList(false, false, true);

    expect(await titles()).toEqual(['home-19212a']);
  });

  it("keeps a failed source's games that are still on until it answers again, and claims only what answered", async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    const [search] = epicExtraSources({ searchSales: true, mobilePlatforms: ['android'] }, new Date());
    const failure = new NetworkError("Epic's store search: Failed to fetch");
    const sticker = (slug: string) => ({ ...curatedBefore(slug, tomorrow()), mobilePlatform: 'android' as const });
    await setStorageItem('epicGames', [
      curatedBefore('pulled-early-111aaa', tomorrow()), sale('pinlody-0befd9', tomorrow()), sale('ended-123abc', yesterday()),
      sticker('old-sticker-android-aaaaaa'),
    ]);
    const { runner, claimedFrom } = listingRunner(Promise.resolve(answered([sticker('sticker-android-bbbbbb')], [search], [failure])));

    await expect(runner.getEpicGamesList(true)).rejects.toBe(failure);

    expect(await titles()).toEqual(['home-19212a', 'sticker-android-bbbbbb', 'pinlody-0befd9']);
    expect(claimedFrom).toEqual([['home-19212a', 'sticker-android-bbbbbb']]);
  });

  it('keeps every stored sale and giveaway still on when it could not tell which sources to ask', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const unreadable = new Error('permissions unreadable');
    await setStorageItem('epicGames', [sale('pinlody-0befd9', tomorrow()), { ...curatedBefore('sticker-ios-cccccc', tomorrow()), mobilePlatform: 'ios' }]);
    const runner = Object.create(background);
    runner.readGrantedAccess = async () => { throw unreadable; };
    runner.tidyEpicListing = async () => {};

    await expect(runner.getEpicGamesList(false, false, true)).rejects.toBe(unreadable);

    expect(await titles()).toEqual(['home-19212a', 'pinlody-0befd9', 'sticker-ios-cccccc']);
  });
});

describe('getEpicGamesList claiming', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function epicRunner(openKeys: string[] = []) {
    const runner = Object.create(background);
    const claimed = recordClaimBatches(runner);
    runner.openEpicProductKeys = async () => new Set(openKeys);
    return { runner, claimed };
  }

  // Listing a game must not count it as claimed, or one failed claim tab loses it
  // for the week.
  it('claims a game that was listed before but never confirmed claimed', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    await setStorageItem('epicGames', [{ title: 'home-19212a', link: epicLink('home-19212a') }]);
    const { runner, claimed } = epicRunner();

    await runner.getEpicGamesList(true);

    expect(claimed).toEqual([[epicLink('home-19212a')]]);
  });

  it('skips games a claim tab confirmed as claimed or already owned', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a', 'sker-ritual-aac702'));
    await setStorageItem('epicClaimed', ['p/home-19212a']);
    const { runner, claimed } = epicRunner();

    await runner.getEpicGamesList(true);

    expect(claimed).toEqual([[epicLink('sker-ritual-aac702')]]);
  });

  it.each([false, true])('checks the next Epic account for the same giveaway (forced: %s)', async (force) => {
    const url = epicLink('home-19212a');
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    const { runner, claimed } = epicRunner();
    await setStorageItem('epicLoggedIn', true);
    await runner.getEpicGamesList(true);
    await runner.handleMessage({ target: 'background', action: 'epicClaimed' }, { url } as never);
    await runner.getEpicGamesList(true, force);
    expect(claimed).toEqual([[url]]);

    await setStorageItem('epicLoggedIn', false);
    await runner.handleStorageChange({ epicLoggedIn: { oldValue: true, newValue: false } }, 'local');
    await setStorageItem('epicLoggedIn', true);
    await runner.handleStorageChange({ epicLoggedIn: { oldValue: false, newValue: true } }, 'local');
    await runner.getEpicGamesList(true, force);
    expect(claimed).toEqual([[url], [url]]);
    expect((await getStorageItem('claimHistory')).map((game: FreeGame) => game.title)).toEqual(['home-19212a']);
  });

  it("forgets the previous account's region and retry, not the public feed, history, counter or order pacing", async () => {
    const { runner, claimed } = epicRunner();
    const urls = ['home-19212a', 'sker-ritual-aac702'].map(epicLink);
    vi.stubGlobal('fetch', epicPromotions('home-19212a', 'sker-ritual-aac702'));
    await setStorageItem('epicUnavailable', ['p/home-19212a']);
    await setStorageItem('epicClaimAttempts', { [urls[1]]: new Date().toISOString() });
    await setStorageItem('claimHistory', [{ title: 'Earlier giveaway' }]);
    await setStorageItem('counter', 7);
    await setStorageItem('epicNextClaimAt', '2030-01-01T12:00:00.000Z');
    await runner.getEpicGamesList(true);
    expect(claimed).toEqual([]);
    const feed = await getStorageItem('epicGames');
    const history = await getStorageItem('claimHistory');

    // /id/logout clears epicLoggedIn to null rather than setting it to false.
    await setStorageItem('epicLoggedIn', null);
    await setStorageItem('epicUserSignedOut', true);
    await runner.handleStorageChange({ epicUserSignedOut: { newValue: true }, epicLoggedIn: { oldValue: true } }, 'local');
    expect(await getStorageItem('epicGames')).toEqual(feed);
    expect(await getStorageItem('claimHistory')).toEqual(history);
    expect(await getStorageItem('counter')).toBe(7);
    expect(await getStorageItem('epicNextClaimAt')).toBe('2030-01-01T12:00:00.000Z');
    await setStorageItem('epicLoggedIn', true);
    await runner.handleStorageChange({ epicLoggedIn: { newValue: true } }, 'local');
    await runner.getEpicGamesList(true);
    expect(claimed.flat()).toEqual(urls);
  });

  it('does not let delayed tabs re-mark the new library or switch it back', async () => {
    const { runner } = epicRunner();
    const sender = { url: epicLink('home-19212a') };
    const seen = (generation: number, account: string) => runner.handleMessage({
      target: 'background', action: 'epicAccountSeen', data: { generation, signedIn: true, account },
    }, sender);
    const report = (action: string, generation?: number) => runner.handleMessage({ target: 'background', action, data: { generation } }, sender);
    const alice = 'a'.repeat(64), bob = 'b'.repeat(64);
    const a = await seen(0, alice);
    await report('epicClaimed', a);
    expect(await seen(a, alice)).toBe(a);
    expect(await getStorageItem('epicClaimed')).toEqual(['p/home-19212a']);
    const b = await seen(a, bob);
    expect(b).not.toBe(a);
    expect(await seen(a, alice)).toBeNull();
    await runner.handleMessage({ target: 'background', action: 'epicAccountSeen', data: { generation: a, signedIn: false } }, sender);
    await report('epicClaimSignedOut', a);
    expect(await getStorageItem('epicLoggedIn')).toBe(true);
    await Promise.all([report('epicClaimed', a), report('epicClaimUnavailable', a), report('epicClaimed')]);
    expect(await getStorageItem('epicClaimed')).toBeNull();
    expect(await getStorageItem('epicUnavailable')).toBeNull();
    await report('epicClaimed', b);
    expect(await getStorageItem('epicClaimed')).toEqual(['p/home-19212a']);
  });

  it("ignores a late signed-out tab once a new account without a display name is signed in", async () => {
    const { runner } = epicRunner();
    const sender = { url: epicLink('home-19212a') };
    const seen = (generation: number, signedIn: boolean) => runner.handleMessage({
      target: 'background', action: 'epicAccountSeen', data: { generation, signedIn },
    }, sender);
    const first = await seen(0, true);
    const signedOut = await seen(first, false);
    await runner.handleStorageChange({ epicLoggedIn: { oldValue: true, newValue: false } }, 'local');
    const second = await seen(signedOut, true);
    await runner.handleStorageChange({ epicLoggedIn: { oldValue: false, newValue: true } }, 'local');
    await runner.handleMessage({ target: 'background', action: 'epicClaimed', data: { generation: second } }, sender);

    await runner.handleMessage({ target: 'background', action: 'epicClaimSignedOut', data: { generation: signedOut } }, sender);
    expect(await getStorageItem('epicLoggedIn')).toBe(true);
    expect(await getStorageItem('epicClaimed')).toEqual(['p/home-19212a']);
    expect(second).not.toBe(signedOut);
  });

  it('ignores a delayed storage login event after the next account has reported a claim', async () => {
    const { runner } = epicRunner();
    const sender = { url: epicLink('home-19212a') };
    const seen = (generation: number, signedIn: boolean) => runner.handleMessage({
      target: 'background', action: 'epicAccountSeen', data: { generation, signedIn },
    }, sender);
    const first = await seen(0, true);
    const signedOut = await seen(first, false);
    const second = await seen(signedOut, true);
    await runner.handleMessage({ target: 'background', action: 'epicClaimed', data: { generation: second } }, sender);

    await runner.handleStorageChange({ epicLoggedIn: { oldValue: true, newValue: false } }, 'local');
    await runner.handleStorageChange({ epicLoggedIn: { oldValue: false, newValue: true } }, 'local');
    expect(await getStorageItem('epicLoggedIn')).toBe(true);
    expect(await getStorageItem('epicClaimed')).toEqual(['p/home-19212a']);
    expect(await seen(second, true)).toBe(second);
  });

  it.each(['checkout', 'logout page'])('a sign-in consumes a %s sign-out even before the listener sees it', async (source) => {
    const { runner } = epicRunner();
    const sender = { url: epicLink('home-19212a') };
    await runner.handleMessage({ target: 'background', action: 'epicAccountSeen', data: { generation: 0, signedIn: true } }, sender);
    await runner.handleMessage({ target: 'background', action: 'epicClaimed' }, sender);
    if (source === 'checkout') {
      await runner.handleMessage({ target: 'background', action: 'epicClaimSignedOut', data: { generation: 0 } }, sender);
    } else {
      await setStorageItem('epicUserSignedOut', true);
      await setStorageItem('epicLoggedIn', null);
    }
    const seen = (generation: number) => runner.handleMessage({
      target: 'background', action: 'epicAccountSeen', data: { generation, signedIn: true },
    }, sender);
    const second = await seen(0);
    expect(second).toBe(1);
    expect(await getStorageItem('epicClaimed')).toBeNull();
    expect(await getStorageItem('epicUserSignedOut')).toBeNull();
    expect(await seen(second)).toBe(second);
  });

  it("retains marks on missing login data but rechecks after the user picks a different remembered account", async () => {
    const { runner } = epicRunner();
    const sender = { url: epicLink('home-19212a') };
    await runner.handleMessage({ target: 'background', action: 'epicClaimed' }, sender);
    await runner.handleStorageChange({ epicLoggedIn: { oldValue: true, newValue: null } }, 'local');
    await runner.handleStorageChange({ epicChosenAccount: { oldValue: 'A', newValue: 'A' } }, 'local');
    await runner.handleStorageChange({ epicChosenAccount: { oldValue: 'A', newValue: null } }, 'local');
    expect(await getStorageItem('epicClaimed')).toEqual(['p/home-19212a']);
    await setStorageItem('epicChosenAccount', 'B');
    await runner.handleStorageChange({ epicChosenAccount: { oldValue: 'A', newValue: 'B' } }, 'local');
    expect(await getStorageItem('epicClaimed')).toBeNull();
  });

  it.each(['A', null])("checks B after an explicit 'Use another account' click (previous choice: %s)", async (previous) => {
    const { runner, claimed } = epicRunner();
    const url = epicLink('home-19212a');
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    await setStorageItem('epicLoggedIn', true);
    await setStorageItem('epicAccountSelect', true);
    await setStorageItem('epicChosenAccount', previous);
    await runner.getEpicGamesList(true);
    await runner.handleMessage({ target: 'background', action: 'epicClaimed' }, { url });
    const clicked = { target: 'background', action: 'epicOtherAccountChosen' };
    await runner.handleMessage(clicked, { url });
    await runner.getEpicGamesList(true);
    expect(claimed).toEqual([[url]]);

    await runner.handleMessage(clicked, { url: 'https://www.epicgames.com/id/login/switch-account' });
    await setStorageItem('epicChosenAccount', null);
    await runner.handleMessage({ target: 'background', action: 'epicAccountSeen', data: { generation: 1, signedIn: true } }, { url });
    await runner.getEpicGamesList(true);
    expect(claimed).toEqual([[url], [url]]);
  });

  // #491: "Claim now" did nothing for a game whose page was open, and no log line said why.
  it('logs once a day that a game is left alone while its page is open', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a', 'sker-ritual-aac702'));
    const { runner, claimed } = epicRunner(['p/home-19212a']);

    await runner.getEpicGamesList(true, true);
    await runner.getEpicGamesList(true, true);

    expect(claimed[0]).toEqual([epicLink('sker-ritual-aac702')]);
    const notes = (await readActivityLog()).filter((entry) => entry.text.includes('not claimed while open in a tab: home-19212a'));
    expect(notes).toHaveLength(1);
  });

  it('retries an unconfirmed game at most once a day on automatic runs', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    const { runner, claimed } = epicRunner();

    await runner.getEpicGamesList(true);
    await runner.getEpicGamesList(true);

    expect(claimed).toHaveLength(1);
  });

  it('a manual claim (force) retries it anyway', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    const { runner, claimed } = epicRunner();

    await runner.getEpicGamesList(true);
    await runner.getEpicGamesList(true, true);

    expect(claimed).toHaveLength(2);
  });

  // Each claim tab would only land on Epic's login page.
  it('claims nothing automatically while Epic reports the account signed out and its sign-in was checked lately', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    await setStorageItem('epicLoggedIn', false);
    await setStorageItem('epicSignInRecheckAt', new Date(Date.now() - 60 * 60_000).toISOString());
    const { runner, claimed } = epicRunner();

    await runner.getEpicGamesList(true);
    expect(claimed).toEqual([]);
    expect((await readActivityLog()).at(-1)?.text).toBe('Epic Games: signed out, so no claim tab opened');

    await runner.getEpicGamesList(true, true);
    expect(claimed).toHaveLength(1);
  });

  // A page load renews a "remember me" session, but a run that opens no tab never loads one: a stale
  // sign-out kept Epic unclaimed until the user visited Epic (#430, #436).
  // The check's tab reads the header itself: the stored sign-out is cleared as it opens, so a tab that reads
  // nothing (an Epic /site/ page, a slow header) doesn't stop the run on the old answer.
  function recheckRunner(onOpen: (opened: number) => Promise<void> = async () => {}) {
    const { runner } = epicRunner();
    const opened: { link: string; loggedIn: unknown }[] = [];
    runner.openClaimTab = async (game: { link: string }) => {
      opened.push({ link: game.link, loggedIn: await getStorageItem('epicLoggedIn') });
      await onOpen(opened.length);
      return undefined;
    };
    return { runner, opened };
  }

  it('checks the sign-in with the first claim tab while Epic has been recorded signed out for 12 hours', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a', 'sker-ritual-aac702'));
    await setStorageItem('epicLoggedIn', false);
    await setStorageItem('epicSignInRecheckAt', new Date(Date.now() - 13 * 60 * 60_000).toISOString());
    const { runner, opened } = recheckRunner();

    await runner.getEpicGamesList(true);

    expect(opened).toEqual([
      { link: epicLink('home-19212a'), loggedIn: null },
      { link: epicLink('sker-ritual-aac702'), loggedIn: null },
    ]);
    expect(Date.now() - Date.parse(String(await getStorageItem('epicSignInRecheckAt')))).toBeLessThan(60_000);
    expect((await readActivityLog()).map((entry) => entry.text)).toContain(
      'Epic Games: recorded signed out, so the first claim tab checks the sign-in again',
    );
  });

  it('opens no more claim tabs once the check finds Epic still signed out', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a', 'sker-ritual-aac702'));
    await setStorageItem('epicLoggedIn', false);
    const { runner, opened } = recheckRunner(async () => setStorageItem('epicLoggedIn', false));

    await runner.getEpicGamesList(true);

    expect(opened.map((tab) => tab.link)).toEqual([epicLink('home-19212a')]);
  });

  it('keeps the check and the recorded sign-out when list-only mode stops the run before a tab opens', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    await setStorageItem('epicLoggedIn', false);
    const { runner, opened } = recheckRunner();
    runner.readListOnly = async () => true;

    await runner.getEpicGamesList(true);

    expect(opened).toEqual([]);
    expect(await getStorageItem('epicSignInRecheckAt')).toBeFalsy();
    expect(await getStorageItem('epicLoggedIn')).toBe(false);
  });

  it('leaves a recorded sign-out alone when "Claim now" opens the tabs', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    await setStorageItem('epicLoggedIn', false);
    const { runner, opened } = recheckRunner();

    await runner.getEpicGamesList(true, true);

    expect(opened).toEqual([{ link: epicLink('home-19212a'), loggedIn: false }]);
    expect(await getStorageItem('epicSignInRecheckAt')).toBeFalsy();
  });

  it('checks the sign-in with a claim tab when it was never checked', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    await setStorageItem('epicLoggedIn', false);
    const { runner, claimed } = epicRunner();

    await runner.getEpicGamesList(true);

    expect(claimed).toEqual([[epicLink('home-19212a')]]);
  });

  it('reads an unreadable check time as never checked', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    await setStorageItem('epicLoggedIn', false);
    await setStorageItem('epicSignInRecheckAt', 'not a date');
    const { runner, claimed } = epicRunner();

    await runner.getEpicGamesList(true);

    expect(claimed).toEqual([[epicLink('home-19212a')]]);
  });

  it('spends no check while recorded signed out with nothing left to claim', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    await setStorageItem('epicLoggedIn', false);
    await setStorageItem('epicClaimed', ['p/home-19212a']);
    const { runner, claimed } = epicRunner();

    await runner.getEpicGamesList(true);

    expect(claimed).toEqual([]);
    expect(await getStorageItem('epicSignInRecheckAt')).toBeFalsy();
  });

  it('spends no check while signed in', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    await setStorageItem('epicLoggedIn', true);
    const { runner, claimed } = epicRunner();

    await runner.getEpicGamesList(true);

    expect(claimed).toEqual([[epicLink('home-19212a')]]);
    expect(await getStorageItem('epicSignInRecheckAt')).toBeFalsy();
  });

  it('logs the games left for their daily retry', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    const { runner } = epicRunner();

    await runner.getEpicGamesList(true);
    await runner.getEpicGamesList(true);

    expect((await readActivityLog()).at(-1)?.text).toBe('Epic Games: 1 game tried recently waits for its retry');
  });

  it('still lists the free games for the popup when nothing is claimed', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    const { runner, claimed } = epicRunner();

    await runner.getEpicGamesList(false);

    expect(claimed).toEqual([]);
    expect((await getStorageItem<{ link: string }[]>('epicGames'))?.map((g) => g.link)).toEqual([epicLink('home-19212a')]);
  });

  // A tab left open on a captcha is still the user's to finish; another one
  // for the same game would only pile up next to it.
  it('does not open another tab for a game whose claim tab is still open, even when forced', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a', 'sker-ritual-aac702'));
    const { runner, claimed } = epicRunner(['p/home-19212a']);

    await runner.getEpicGamesList(true, true);

    expect(claimed).toEqual([[epicLink('sker-ritual-aac702')]]);
  });

  // Epic shows its region gate on these, so a claim tab can do
  // nothing there, and "Claim now" would only reopen it.
  it('skips games a claim tab found unavailable in the region, even when forced', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a', 'sker-ritual-aac702'));
    await setStorageItem('epicUnavailable', ['p/home-19212a']);
    const { runner, claimed } = epicRunner();

    await runner.getEpicGamesList(true, true);

    expect(claimed).toEqual([[epicLink('sker-ritual-aac702')]]);
  });

  it('forgets unavailable games once Epic stops listing them', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    await setStorageItem('epicUnavailable', ['p/last-weeks-game', 'p/home-19212a']);
    const { runner } = epicRunner();

    await runner.getEpicGamesList(true);

    expect(await getStorageItem('epicUnavailable')).toEqual(['p/home-19212a']);
  });

  it("records a game whose claim tab found it unavailable in the account's region, once", async () => {
    const { runner } = epicRunner();
    const url = 'https://store.epicgames.com/p/pinlody-midnight-gold-0befd9?lang=en-US';

    await runner.handleMessage({ target: 'background', action: 'epicClaimUnavailable' }, { url } as never);
    await runner.handleMessage({ target: 'background', action: 'epicClaimUnavailable' }, { url } as never);

    expect(await getStorageItem('epicUnavailable')).toEqual(['p/pinlody-midnight-gold-0befd9']);
    expect((await readActivityLog()).at(-1)?.text).toBe(
      "Epic Games claim store.epicgames.com/p/pinlody-midnight-gold-0befd9: not available in this account's region or platform, so not tried again while it's free",
    );
  });

  it("counts a claim a tab confirmed, lists it in Claimed and answers the tab", async () => {
    const { runner } = epicRunner();
    await setStorageItem('epicGames', [{ title: 'Julai', platform: 'Epic Games', link: epicLink('julai-03ca17'), img: '' }]);

    const answer = await runner.handleMessage(
      { target: 'background', action: 'claimConfirmed', data: { platform: 'Epic Games' } },
      { url: 'https://store.epicgames.com/p/julai-03ca17?lang=en-US' } as never,
    );

    expect(answer).toBe(true);
    expect(await getStorageItem('counter')).toBe(1);
    expect((await getStorageItem<{ title: string }[]>('claimHistory'))?.map((entry) => entry.title)).toEqual(['Julai']);
  });

  // The tab then counts the claim itself.
  it('answers false to a claim report it cannot read', async () => {
    const { runner } = epicRunner();

    const answer = await runner.handleMessage({ target: 'background', action: 'claimConfirmed', data: { platform: 'Origin' } }, {} as never);

    expect(answer).toBe(false);
    expect(await getStorageItem('counter')).toBeFalsy();
  });

  // #159: one such page proves little, so the game is neither marked nor kept from tomorrow's retry.
  it('logs a claim tab Epic sent to no product page, and marks nothing', async () => {
    const { runner } = epicRunner();
    const url = 'https://store.epicgames.com/site/en-US/p/horn-android-5df7e3';
    await setStorageItem('epicClaimAttempts', { [epicLink('horn-android-5df7e3')]: '2026-12-13T16:19:00.000Z' });

    await runner.handleMessage({ target: 'background', action: 'epicClaimNoProductPage' }, { url } as never);

    expect(await getStorageItem('epicUnavailable')).toBeFalsy();
    expect(await getStorageItem('epicClaimAttempts')).toEqual({ [epicLink('horn-android-5df7e3')]: '2026-12-13T16:19:00.000Z' });
    expect(await getStorageItem('epicLoggedIn')).toBeFalsy();
    expect((await readActivityLog()).at(-1)?.text).toBe(
      'Epic Games claim store.epicgames.com/site/en-US/p/horn-android-5df7e3: no product page, so tried again tomorrow',
    );
  });

  // Epic's "content unavailable" page went away within minutes (#336, #386): no warning, nothing marked,
  // and the game's attempt stands, so it is tried again after its retry interval.
  it("logs a claim tab that met Epic's error page, and marks nothing", async () => {
    const { runner } = epicRunner();
    const url = 'https://store.epicgames.com/en-US/p/my-time-at-sandrock';
    await setStorageItem('epicClaimAttempts', { [epicLink('my-time-at-sandrock')]: '2026-12-18T11:20:40.000Z' });

    await runner.handleMessage({ target: 'background', action: 'epicClaimPageError', data: { afterReload: true } }, { url } as never);

    expect(await getStorageItem('epicUnavailable')).toBeFalsy();
    expect(await getStorageItem('epicClaimAttempts')).toEqual({ [epicLink('my-time-at-sandrock')]: '2026-12-18T11:20:40.000Z' });
    expect(await getStorageItem('epicClaimHealth')).toBeFalsy();
    expect((await readActivityLog()).at(-1)?.text).toBe(
      'Epic Games claim store.epicgames.com/en-US/p/my-time-at-sandrock: Epic showed its "content unavailable" page, also after a reload, so it is tried again later',
    );
  });

  it("says nothing of a reload that didn't happen", async () => {
    const { runner } = epicRunner();

    await runner.handleMessage({ target: 'background', action: 'epicClaimPageError' }, { url: 'https://store.epicgames.com/p/bunnyhop-a179fb' } as never);

    expect((await readActivityLog()).at(-1)?.text).toBe(
      'Epic Games claim store.epicgames.com/p/bunnyhop-a179fb: Epic showed its "content unavailable" page, so it is tried again later',
    );
  });

  it('records nothing for a page that is no product page', async () => {
    const { runner } = epicRunner();

    await runner.handleMessage({ target: 'background', action: 'epicClaimUnavailable' }, { url: 'https://store.epicgames.com/en-US/free-games' } as never);

    expect(await getStorageItem('epicUnavailable')).toBeFalsy();
  });

  // Its checkout's total cost something (see epicOrderTotal.ts): nothing was
  // ordered, and the game is skipped like one behind the region gate.
  it('leaves a game whose checkout was not free to be tried again, and says so', async () => {
    const { runner } = epicRunner();
    const url = 'https://store.epicgames.com/p/sample-game-411758?lang=en-US';
    await setStorageItem('epicUnavailable', ['p/other-game-111111']);

    await runner.handleMessage({ target: 'background', action: 'epicClaimNotFree' }, { url } as never);

    expect(await getStorageItem('epicUnavailable')).toEqual(['p/other-game-111111']);
    expect((await readActivityLog()).at(-1)?.text).toBe(
      "Epic Games claim store.epicgames.com/p/sample-game-411758: Epic's checkout showed a price, so no order was placed and it is tried again",
    );
  });

  // Epic's page itself sells the game: the sale ended, or Epic doesn't give it away here (#186).
  it('leaves a game its page sells to be tried again, and says so', async () => {
    const { runner } = epicRunner();
    const url = 'https://store.epicgames.com/p/sample-game-03ca17?lang=en-US';

    await runner.handleMessage({ target: 'background', action: 'epicClaimPriced' }, { url } as never);

    expect(await getStorageItem('epicUnavailable')).toBeFalsy();
    expect((await readActivityLog()).at(-1)?.text).toBe(
      "Epic Games claim store.epicgames.com/p/sample-game-03ca17: Epic's page sells it (no free \"Get\"), so it is tried again",
    );
  });

  it("still settles a game behind Epic's region block", async () => {
    const { runner } = epicRunner();
    const url = 'https://store.epicgames.com/p/sample-game-03ca17?lang=en-US';

    await runner.handleMessage({ target: 'background', action: 'epicClaimUnavailable' }, { url } as never);

    expect(await getStorageItem('epicUnavailable')).toEqual(['p/sample-game-03ca17']);
  });

  it('opens a priced game again once its retry interval has passed, and not before', async () => {
    const { runner, claimed } = epicRunner();
    const game = { title: 'sample', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/sample-game-03ca17', img: '' };
    await runner.handleMessage({ target: 'background', action: 'epicClaimPriced' }, { url: 'https://store.epicgames.com/p/sample-game-03ca17?lang=en-US' } as never);
    await setStorageItem('epicClaimAttempts', { [game.link]: new Date(Date.now() - 60 * 60 * 1000).toISOString() });

    await runner.claimEpicGames([game], false);
    expect(claimed).toEqual([]);

    await setStorageItem('epicClaimAttempts', { [game.link]: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString() });
    await runner.claimEpicGames([game], false);
    expect(claimed).toEqual([[game.link]]);
  });

  it('retries a game that ends soon after 3 hours', async () => {
    const { runner, claimed } = epicRunner();
    const game = {
      title: 'sample', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/sample-game-03ca17', img: '',
      endDate: new Date(Date.now() + 5 * 60 * 60 * 1000).toISOString(),
    };
    await setStorageItem('epicClaimAttempts', { [game.link]: new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString() });

    await runner.claimEpicGames([game], false);

    expect(claimed).toEqual([[game.link]]);
  });

  describe('the update to 4.3.2', () => {
    const updateRunner = () => {
      vi.spyOn(fakeBrowser.action, 'setBadgeText').mockResolvedValue(undefined as never);
      vi.spyOn(fakeBrowser.action, 'setBadgeBackgroundColor').mockResolvedValue(undefined as never);
      vi.spyOn(fakeBrowser.runtime, 'setUninstallURL' as never).mockResolvedValue(undefined as never);
      return Object.create(background);
    };

    it('empties the games a 4.3.1 checkout reader may have refused, and logs it', async () => {
      await setStorageItem('epicUnavailable', ['p/a-111111', 'p/b-222222']);

      await updateRunner().handleInstall({ reason: 'update', previousVersion: '4.3.1' });

      expect(await getStorageItem('epicUnavailable')).toEqual([]);
      expect((await readActivityLog()).map((entry) => entry.text)).toContain('cleared 2 games held back by 4.3.0 and 4.3.1, to be tried again');
    });

    it('still sets the uninstall address when the reset cannot be written, and logs the error', async () => {
      await setStorageItem('epicUnavailable', ['p/a-111111']);
      const runner = updateRunner();
      const uninstall = vi.spyOn(fakeBrowser.runtime, 'setUninstallURL' as never).mockResolvedValue(undefined as never);
      const write = fakeBrowser.storage.local.set.bind(fakeBrowser.storage.local);
      vi.spyOn(fakeBrowser.storage.local, 'set').mockImplementation(async (items: Record<string, unknown>) =>
        'epicUnavailable' in items ? Promise.reject(new Error('quota')) : write(items));

      await expect(runner.handleInstall({ reason: 'update', previousVersion: '4.3.1' })).resolves.toBeUndefined();

      expect(uninstall).toHaveBeenCalledTimes(1);
      expect((await readActivityLog()).map((entry) => entry.text)).toEqual([
        'updated from 4.3.1 to 4.1.0',
        expect.stringMatching(/^error in resetEpicUnavailable: Error: quota/),
      ]);
    });

    it('leaves them for a user coming from an older version', async () => {
      await setStorageItem('epicUnavailable', ['p/a-111111']);

      await updateRunner().handleInstall({ reason: 'update', previousVersion: '4.2.1' });

      expect(await getStorageItem('epicUnavailable')).toEqual(['p/a-111111']);
    });
  });

  describe('the update to 4.3.4', () => {
    const claimedLink = 'https://store.epicgames.com/en-US/p/a-111111';
    const otherLink = 'https://store.epicgames.com/en-US/p/b-222222';
    const now = new Date().toISOString();

    beforeEach(async () => {
      vi.spyOn(fakeBrowser.action, 'setBadgeText').mockResolvedValue(undefined as never);
      vi.spyOn(fakeBrowser.action, 'setBadgeBackgroundColor').mockResolvedValue(undefined as never);
      vi.spyOn(fakeBrowser.runtime, 'setUninstallURL' as never).mockResolvedValue(undefined as never);
      await setStorageItem('epicClaimed', ['p/a-111111']);
      await setStorageItem('epicClaimAttempts', { [claimedLink]: now, [otherLink]: now });
    });

    it('lets the next run check the games marked claimed again, and leaves the others waiting', async () => {
      await Object.create(background).recheckEpicClaims();

      expect(await getStorageItem('epicClaimed')).toEqual([]);
      expect(await getStorageItem('epicClaimAttempts')).toEqual({ [otherLink]: now });
      expect((await readActivityLog()).map((entry) => entry.text)).toContain('Epic Games: 1 game marked claimed is checked again');
    });

    it('changes nothing in Chrome', async () => {
      await Object.create(background).handleInstall({ reason: 'update', previousVersion: '4.3.3' });

      expect(await getStorageItem('epicClaimed')).toEqual(['p/a-111111']);
      expect(await getStorageItem('epicClaimAttempts')).toEqual({ [claimedLink]: now, [otherLink]: now });
    });
  });

  it('records no priced checkout for a page that is no product page', async () => {
    const { runner } = epicRunner();

    await runner.handleMessage({ target: 'background', action: 'epicClaimNotFree' }, { url: 'https://store.epicgames.com/en-US/free-games' } as never);

    expect(await getStorageItem('epicUnavailable')).toBeFalsy();
  });

  it("records a game its claim tab confirmed, from the tab's address, once", async () => {
    const { runner } = epicRunner();
    const url = 'https://store.epicgames.com/p/pinlody-midnight-gold-0befd9?lang=en-US';

    await runner.handleMessage({ target: 'background', action: 'epicClaimed' }, { url } as never);
    await runner.handleMessage({ target: 'background', action: 'epicClaimed' }, { url } as never);
    await runner.handleMessage({ target: 'background', action: 'epicClaimed' }, { url: 'https://store.epicgames.com/en-US/free-games' } as never);

    expect(await getStorageItem('epicClaimed')).toEqual(['p/pinlody-midnight-gold-0befd9']);
  });

  // The tab found the game already in the library: no claim to confirm, but Claimed lists it as
  // Free Games marks it.
  it('lists a game its claim tab found in the library in Claimed', async () => {
    const { runner } = epicRunner();
    await setStorageItem('epicGames', [{ title: 'Julai', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/julai-03ca17', img: '' }]);

    await runner.handleMessage({ target: 'background', action: 'epicClaimed' }, { url: 'https://store.epicgames.com/p/julai-03ca17?lang=en-US' } as never);

    expect((await getStorageItem<{ title: string }[]>('claimHistory'))?.map((r) => r.title)).toEqual(['Julai']);
    expect(await getStorageItem('counter')).toBeFalsy();
  });

  // A run pruning the record from what it read would lose a claim a tab
  // confirmed between that read and the write.
  it('keeps a claim a tab confirms while a run prunes the record', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a', 'sker-ritual-aac702'));
    await setStorageItem('epicClaimed', ['p/last-weeks-game']);
    const { runner } = epicRunner();
    const pruneIsReached = holdFirstRead('epicClaimed');

    const run = runner.getEpicGamesList(true);
    await pruneIsReached;
    const report = runner.handleMessage({ target: 'background', action: 'epicClaimed' }, { url: epicLink('home-19212a') } as never);
    await Promise.all([run, report]);

    expect(await getStorageItem('epicClaimed')).toEqual(['p/home-19212a']);
  });

  it('forgets the attempt of a game whose tab found Epic signed out, even while a run stamps attempts', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    await setStorageItem('epicClaimAttempts', { [epicLink('home-19212a')]: new Date().toISOString() });
    const { runner } = epicRunner();
    const stampIsReached = holdFirstRead('epicClaimAttempts');

    const run = runner.getEpicGamesList(true);
    await stampIsReached;
    const report = runner.handleMessage({ target: 'background', action: 'epicClaimSignedOut' }, { url: epicLink('home-19212a') } as never);
    await Promise.all([run, report]);

    expect(await getStorageItem('epicClaimAttempts')).toEqual({});
  });

  it('forgets confirmed games once Epic stops listing them', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    await setStorageItem('epicClaimed', ['p/last-weeks-game', 'p/home-19212a']);
    const { runner } = epicRunner();

    await runner.getEpicGamesList(true);

    expect(await getStorageItem('epicClaimed')).toEqual(['p/home-19212a']);
  });
});

// Several Epic checkouts at once met a captcha on nearly every claim, and so did a fourth
// order within 5 minutes: Epic's claim tabs open one at a time, 15 s after the last checkout,
// at most 3 orders in any 5 minutes.
describe('Epic claims, one at a time', () => {
  const MINUTE = 60_000;
  // Chrome ends an MV3 worker idle for about 30 s; a timer doesn't count.
  const MAX_API_GAP_MS = 10_000;
  const epicGame = (slug: string) => ({ title: slug, platform: Platforms.Epic, link: epicLink(slug), img: '' });
  const indieGalaGame = (slug: string) =>
    ({ title: slug, platform: Platforms.IndieGala, link: `https://freebies.indiegala.com/${slug}`, img: '' });
  const longestGap = (times: number[]) => Math.max(0, ...times.slice(1).map((time, i) => time - times[i]));
  const logTexts = async () => (await readActivityLog()).map((entry) => entry.text);

  const spies: { mockRestore(): void }[] = [];

  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    spies.splice(0).forEach((spy) => spy.mockRestore());
    vi.unstubAllGlobals();
  });

  // `wait` moves a virtual clock, which is also the runner's `now`. A tab stays open `openForMs(url)`
  // (Infinity: until given up on); an Epic one reports clicking "Get" and placing its order as it
  // opens, unless `startsCheckout(url)` says no. Waits that overlap (a run's and a gate tab's watch) would each
  // move the clock, so with `isScheduled` a wait sleeps until `runAll` moves the clock to its end, earliest
  // first; `at(time, action)` runs an action at a time of its own.
  function pacedRunner(
    openForMs: (url: string) => number = () => MINUTE,
    startsCheckout: (url: string) => boolean = () => true,
    { isScheduled = false }: { isScheduled?: boolean } = {},
  ) {
    const runner = Object.create(background);
    let clock = 0;
    let order = 0;
    const sleepers: { at: number; order: number; wake: () => void }[] = [];
    const failures: unknown[] = [];
    let nextTabId = 100;
    const closesAt = new Map<number, number>();
    const opened: { url: string; at: number }[] = [];
    const apiCalls: number[] = [];
    // Its own, so a gate tab's state can't carry over to the next test.
    runner.epicCheckoutTabs = new Set<number>();
    runner.epicClaimWaitNotes = new Map<number, string>();
    runner.epicWindowWaitEnds = new Map();
    runner.epicGateTabs = new Set<number>();
    runner.tabsAtGate = new Set<number>();
    runner.tabsAtCheck = new Map<number, string | null>();
    runner.tabsToShow = [];
    runner.tabInFront = null;
    runner.gateCheckoutWatches = new Map();
    runner.gateTurnWaits = new Map();
    runner.gateWarningsSetAside = new Set<number>();
    runner.gateWarningSince = new Map<number, number>();
    runner.setBadgeText = async () => {};
    runner.openEpicProductKeys = async () => new Set();
    // A wait loop that never ends fails instead of hanging the suite.
    const checkClock = () => {
      if (clock > 3 * 60 * MINUTE) throw new Error('the virtual clock ran past 3 hours');
    };
    runner.wait = isScheduled
      ? (ms: number) => new Promise<void>((wake) => { sleepers.push({ at: clock + ms, order: order++, wake }); })
      : async (ms: number) => {
        clock += ms;
        checkClock();
      };
    runner.now = () => clock;
    const at = (time: number, action: () => unknown) => {
      sleepers.push({ at: time, order: order++, wake: () => { Promise.resolve().then(action).catch((e: unknown) => failures.push(e)); } });
    };
    const settle = async () => {
      for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
    };
    const runAll = async () => {
      for (;;) {
        await settle();
        if (failures.length > 0) throw failures[0];
        if (sleepers.length === 0) return;
        sleepers.sort((a, b) => a.at - b.at || a.order - b.order);
        const next = sleepers.shift()!;
        clock = Math.max(clock, next.at);
        checkClock();
        next.wake();
      }
    };
    runner.openTabAndSendActionToContent = async (url: string) => {
      apiCalls.push(clock);
      opened.push({ url, at: clock });
      const tabId = nextTabId++;
      closesAt.set(tabId, clock + openForMs(url));
      if (isOnHost(url, 'store.epicgames.com') && startsCheckout(url)) {
        const sender = { tab: { id: tabId }, url } as never;
        await runner.handleMessage({ target: 'background', action: 'epicCheckoutStarted' }, sender);
        await runner.handleMessage({ target: 'background', action: 'epicOrderPlaced' }, sender);
      }
      return tabId;
    };
    // Chrome and Firefox reject for a closed tab.
    spies.push(vi.spyOn(fakeBrowser.tabs, 'get').mockImplementation((async (tabId: number) => {
      apiCalls.push(clock);
      if (clock >= (closesAt.get(tabId) ?? 0)) throw new Error(`No tab with id: ${tabId}.`);
      return { id: tabId };
    }) as never));
    const keepAlive = vi.spyOn(fakeBrowser.runtime, 'getPlatformInfo').mockImplementation((async () => {
      apiCalls.push(clock);
      return { os: 'mac', arch: 'arm' };
    }) as never);
    spies.push(keepAlive);
    return { runner, opened, apiCalls, keepAlive, closesAt, now: () => clock, at, runAll };
  }
  const sixGames = ['a', 'b', 'c', 'd', 'e', 'f'].map((slug) => epicGame(slug));
  const nextClaimAt = () => getStorageItem(EPIC_NEXT_CLAIM_AT_KEY);

  // A stalled checkout's tab is brought forward for a claim the user started (see 'showing a stalled checkout').
  describe('remembering which claim tabs the user started', () => {
    async function startedWhileOpen(claim: (runner: typeof background) => Promise<void>, prepare: (runner: typeof background) => void = () => {}) {
      const { runner } = pacedRunner(() => MINUTE);
      runner.userStartedClaimTabs = new Set<number>();
      prepare(runner);
      const seen: boolean[] = [];
      const wait = runner.wait;
      runner.wait = async (ms: number) => { seen.push(runner.userStartedClaimTabs.has(100)); return wait(ms); };
      await claim(runner);
      return { seen, isKeptAfter: runner.userStartedClaimTabs.has(100) };
    }

    it("remembers a card's pick while its tab is open", async () => {
      const { seen, isKeptAfter } = await startedWhileOpen((runner) => runner.claimGames([epicGame('a')], undefined, { pickedByUser: true }));
      expect(seen).toContain(true);
      expect(isKeptAfter).toBe(false);
    });

    it('remembers the tabs of a run the user started', async () => {
      const { seen } = await startedWhileOpen((runner) => runner.claimGames([epicGame('a')]), (runner) => { runner.isUserStartedRun = true; });
      expect(seen).toContain(true);
    });

    it("doesn't count a scheduled run's tabs as the user's", async () => {
      const { seen } = await startedWhileOpen((runner) => runner.claimGames([epicGame('a')]), (runner) => { runner.isUserStartedRun = false; });
      expect(seen).not.toContain(true);
    });
  });

  it('opens the next Epic game only once the tab before it has closed, then after a pause of 15 seconds', async () => {
    const { runner, opened, now } = pacedRunner(() => 5 * MINUTE);

    await runner.claimGames([epicGame('a'), epicGame('b'), epicGame('c')]);

    expect(opened.map((tab) => new URL(tab.url).pathname)).toEqual(['/en-US/p/a', '/en-US/p/b', '/en-US/p/c']);
    for (let i = 1; i < opened.length; i++) {
      const pause = opened[i].at - (opened[i - 1].at + 5 * MINUTE);
      expect(pause).toBe(15_000);
    }
    // The last claim tab is waited for too: the run stays in progress until it closes.
    expect(now()).toBeGreaterThanOrEqual(opened[2].at + 5 * MINUTE);
  });

  // The 15 s run from a checkout's end, and a tab still open has not ended.
  it('gives a claim tab that never closes 15 minutes, then goes on to the next game 3 s later', async () => {
    const { runner, opened } = pacedRunner(() => Infinity);

    await runner.claimGames([epicGame('a'), epicGame('b')]);

    expect(opened).toHaveLength(2);
    const pause = opened[1].at - 15 * MINUTE;
    expect(pause).toBe(3_000);
    expect(await logTexts()).toContain(
      'Epic Games claim store.epicgames.com/en-US/p/a: tab still open after 15 minutes, so the next claim goes on'
    );
  });

  // A 20 s tab's close is seen at the next 3 s poll, 21 s after it opened.
  it('opens 3 Epic games 15 s after each close, the fourth once the first order is 5 minutes old, then 15 s apart again', async () => {
    const { runner, opened } = pacedRunner(() => 20_000);

    await runner.claimGames(sixGames);

    expect(opened.map((tab) => tab.at)).toEqual([0, 36_000, 72_000, 300_000, 336_000, 372_000]);
  });

  it('makes an extension API call at least every 10 seconds through a window wait of 4 minutes', async () => {
    const { runner, opened, apiCalls } = pacedRunner(() => 6_000);

    await runner.claimGames(sixGames.slice(0, 4));

    expect(opened[3].at - (opened[2].at + 6_000)).toBeGreaterThanOrEqual(4 * MINUTE);
    expect(longestGap(apiCalls)).toBeLessThan(MAX_API_GAP_MS);
  });

  // The popup counts down to it (a card's pick waits outside a run too).
  it('stores when the next Epic game opens while it waits for the order window, and only then', async () => {
    const { runner, keepAlive, now } = pacedRunner(() => 20_000);
    const seen: { at: number; nextClaimAt: unknown }[] = [];
    keepAlive.mockImplementation((async () => {
      seen.push({ at: now(), nextClaimAt: await nextClaimAt() });
      return { os: 'mac', arch: 'arm' };
    }) as never);

    await runner.claimGames(sixGames.slice(0, 4));

    const spacingWaits = seen.filter((entry) => entry.at < 72_000);
    const windowWait = seen.filter((entry) => entry.at >= 72_000);
    expect(spacingWaits.length).toBeGreaterThan(0);
    expect(spacingWaits.every((entry) => entry.nextClaimAt === null)).toBe(true);
    expect(windowWait.length).toBeGreaterThan(60);
    expect(windowWait.every((entry) => entry.nextClaimAt === 300_000)).toBe(true);
    expect(await nextClaimAt()).toBeNull();
  });

  it("makes a card's pick 2 minutes after a run's three orders wait for the order window", async () => {
    const { runner, opened, now } = pacedRunner(() => 20_000);
    await runner.claimGames(sixGames.slice(0, 3));
    await runner.wait(72_000 + 2 * MINUTE - now());

    await runner.claimGames([epicGame('d')], undefined, { pickedByUser: true });

    expect(opened.map((tab) => tab.at)).toEqual([0, 36_000, 72_000, 300_000]);
  });

  it.each([
    ['list-only mode was switched on', 'listOnly', true, 'stopped because list-only mode was switched on'],
    ['Epic was recorded signed out', 'epicLoggedIn', false, 'stopped after a claim tab found the account signed out'],
  ])('opens no claim tab after a window wait during which %s, and ends the wait at once', async (_, key, value, note) => {
    const { runner, opened, keepAlive, now } = pacedRunner(() => 20_000);
    keepAlive.mockImplementation((async () => {
      if ((await nextClaimAt()) !== null) await setStorageItem(key, value);
      return { os: 'mac', arch: 'arm' };
    }) as never);

    await runner.claimEpicGames(sixGames.slice(0, 4), false);

    expect(opened).toHaveLength(3);
    expect(await logTexts()).toContain(`Epic Games: ${note}; 1 not opened`);
    expect(now()).toBeLessThan(2 * MINUTE);
    expect(await nextClaimAt()).toBeNull();
  });

  it("waits while another claim's tab holds the checkout, and opens once that tab is gone", async () => {
    const { runner, opened, closesAt } = pacedRunner();
    runner.epicCheckoutHolder = 7;
    closesAt.set(7, 30_000);

    await runner.claimGames([epicGame('a')], undefined, { pickedByUser: true });

    expect(opened.map((tab) => tab.at)).toEqual([30_000]);
  });

  it('keeps the 15 s after a holding tab that clicked "Get" and is gone', async () => {
    const { runner, opened, closesAt } = pacedRunner();
    runner.epicCheckoutHolder = 7;
    closesAt.set(7, 30_000);
    await runner.handleMessage({ target: 'background', action: 'epicCheckoutStarted' }, { tab: { id: 7 } } as never);

    await runner.claimGames([epicGame('a')], undefined, { pickedByUser: true });

    expect(opened.map((tab) => tab.at)).toEqual([45_000]);
  });

  // The user closed it while the worker slept, so nothing saw it close.
  it('frees the checkout slot held by a tab that is no longer open', async () => {
    const { runner, opened } = pacedRunner();
    runner.epicCheckoutHolder = 7;

    await runner.claimGames([epicGame('a')], undefined, { pickedByUser: true });

    expect(opened.map((tab) => tab.at)).toEqual([0]);
  });

  it("makes a card's pick wait for the claim tab a run has open, and 15 s more", async () => {
    const { runner, opened } = pacedRunner(() => 20_000);

    await Promise.all([
      runner.claimGames([epicGame('a')]),
      runner.claimGames([epicGame('b')], undefined, { pickedByUser: true }),
    ]);

    expect(opened).toHaveLength(2);
    expect(opened[1].at - opened[0].at).toBeGreaterThanOrEqual(20_000 + 15_000);
  });

  it('gives the checkout slot to one claim at a time', async () => {
    const { runner, keepAlive } = pacedRunner();
    const heldBy: unknown[] = [];
    keepAlive.mockImplementation((async () => {
      heldBy.push(runner.epicCheckoutHolder);
      runner.epicCheckoutHolder = null;
      return { os: 'mac', arch: 'arm' };
    }) as never);
    const noStop = async () => null;

    const turns = await Promise.all([runner.waitForEpicTurn(noStop), runner.waitForEpicTurn(noStop)]);

    expect(heldBy).toEqual(['opening']);
    expect(turns.map((turn) => turn.note).sort()).toEqual(['0 orders in 5 min', 'waited 3 s for another Epic claim; 0 orders in 5 min']);
  });

  it("says in the wait note how long it waited for another claim's tab, and how long after that checkout it came", async () => {
    const { runner, closesAt } = pacedRunner();
    runner.epicCheckoutHolder = 7;
    closesAt.set(7, 30_000);
    await runner.handleMessage({ target: 'background', action: 'epicCheckoutStarted' }, { tab: { id: 7 } } as never);

    const turn = await runner.waitForEpicTurn(async () => null);

    expect(turn.note).toBe('waited 30 s for another Epic claim; 15 s after the last checkout; 0 orders in 5 min');
  });

  // The reports tune the spacing from these gaps, so they carry one even when nothing waited.
  it('says how long after the last checkout a claim came, also without a wait, while that checkout is within 5 minutes', async () => {
    const { runner } = pacedRunner();
    runner.lastEpicCheckoutEndedAt = -40_000;

    expect((await runner.waitForEpicTurn(async () => null)).note).toBe('40 s after the last checkout; 0 orders in 5 min');

    runner.epicCheckoutHolder = null;
    runner.lastEpicCheckoutEndedAt = -301_000;
    expect((await runner.waitForEpicTurn(async () => null)).note).toBe('0 orders in 5 min');
  });

  // A wait already past, kept by a claim that never got to end it, would hide the live one's countdown.
  it("shows the countdown of the order-window wait still to come, not one already past", async () => {
    const { runner } = pacedRunner();
    runner.epicWindowWaitEnds = new Map<object, number>([[{}, -1_000]]);

    await runner.showEpicWindowWait({}, 200_000);
    expect(await nextClaimAt()).toBe(200_000);

    runner.epicWindowWaitEnds = new Map<object, number>([[{}, -1_000]]);
    await runner.storeEpicNextClaimAt();
    expect(await nextClaimAt()).toBeNull();
  });

  it('says in the wait note how long it waited for the order window', async () => {
    await setStorageItem('epicRecentOrders', [-2_000, -1_000, 0]);
    const { runner } = pacedRunner();

    const turn = await runner.waitForEpicTurn(async () => null);

    expect(turn.note).toBe('waited 4:58 for the order window; 3 orders in 5 min');
  });

  // A clock set back after a checkout stamped its end in the future.
  it('waits no more than 15 s after a checkout that ended later than now', async () => {
    const { runner, opened } = pacedRunner();
    runner.lastEpicCheckoutEndedAt = 10 * MINUTE;

    await runner.claimGames([epicGame('a')], undefined, { pickedByUser: true });

    expect(opened.map((tab) => tab.at)).toEqual([15_000]);
  });

  it("keeps Epic's next claim time while another window wait goes on after one stopped", async () => {
    await setStorageItem('epicRecentOrders', [-2_000, -1_000, 0]);
    const { runner, keepAlive, now } = pacedRunner();
    const seenAfterStop: unknown[] = [];
    let isFirstStopped = false;
    keepAlive.mockImplementation((async () => {
      if (isFirstStopped) seenAfterStop.push(await nextClaimAt());
      return { os: 'mac', arch: 'arm' };
    }) as never);

    const first = runner.waitForEpicTurn(async () => (now() >= 30_000 ? 'list only' : null))
        .finally(() => { isFirstStopped = true; });
    const [stopped, taken] = await Promise.all([first, runner.waitForEpicTurn(async () => null)]);

    expect(stopped.stop).toBe('list only');
    expect(taken.stop).toBeNull();
    expect(seenAfterStop.length).toBeGreaterThan(0);
    expect(seenAfterStop.every((value) => value === 298_000)).toBe(true);
    expect(await nextClaimAt()).toBeNull();
  });

  it("still opens the claim tab when storing Epic's next claim time fails", async () => {
    spies.push(vi.spyOn(console, 'error').mockImplementation(() => {}));
    await setStorageItem('epicRecentOrders', [-2_000, -1_000, 0]);
    const write = storage.setItem.bind(storage);
    spies.push(vi.spyOn(storage, 'setItem').mockImplementation((async (key: string, value: unknown) => {
      if (key === `local:${EPIC_NEXT_CLAIM_AT_KEY}` && value !== null) throw new Error('storage full');
      return write(key as never, value as never);
    }) as never));
    const { runner, opened } = pacedRunner();

    await runner.claimGames([epicGame('a')], undefined, { pickedByUser: true });

    expect(opened.map((tab) => tab.at)).toEqual([298_000]);
    expect((await logTexts()).some((text) => text.startsWith('error in storeEpicNextClaimAt: Error: storage full'))).toBe(true);
  });

  it.each<[string, (runner: typeof background) => Promise<unknown>]>([
    ['its tab fails to open', (runner) => {
      const open = runner.openTabAndSendActionToContent;
      runner.openTabAndSendActionToContent = async () => { throw new Error('No tab'); };
      return runner.claimGames([epicGame('a')], undefined, { pickedByUser: true })
          .finally(() => { runner.openTabAndSendActionToContent = open; });
    }],
    ['opening it throws', (runner) =>
      runner.claimGames([epicGame('a')], undefined, { beforeOpen: async () => { throw new Error('boom'); } }).catch(() => {})],
  ])('frees the checkout slot when %s, so the next claim is not held', async (_, failedClaim) => {
    spies.push(vi.spyOn(console, 'error').mockImplementation(() => {}));
    const { runner, opened, now } = pacedRunner();
    await failedClaim(runner);
    const failedAt = now();

    await runner.claimGames([epicGame('b')], undefined, { pickedByUser: true });

    expect(opened.map((tab) => tab.at)).toEqual([failedAt]);
  });

  // Problem reports carry it, so 4.4's reports show whether a wait came before a captcha.
  it("starts a claim tab's note with the wait before it, in its health and its log line", async () => {
    const { runner, opened } = pacedRunner(() => 6_000);
    const reports = [
      { platform: Platforms.Epic, problem: 'unfinished', detailKey: 'healthEpicCheckoutUnfinished', note: 'Get 0s > captcha 4s' },
      { platform: Platforms.Epic, note: 'Get 0s > Add to library 2s' },
    ];
    const isTabOpen = runner.isTabOpen;
    const reported = new Set<number>();
    runner.isTabOpen = async (tabId: number) => {
      if (!reported.has(tabId)) {
        reported.add(tabId);
        const sender = { tab: { id: tabId }, url: opened.at(-1)!.url } as never;
        await runner.handleMessage({ target: 'background', action: 'reportHealth', data: reports[reported.size - 1] }, sender);
      }
      return isTabOpen.call(runner, tabId);
    };

    await runner.claimGames([epicGame('a'), epicGame('b')]);

    const health = await getStorageItem<PlatformHealth>(healthKey(Platforms.Epic, 'claim'));
    expect(health?.lastError?.detail).toBe('0 orders in 5 min; Get 0s > captcha 4s');
    const texts = await logTexts();
    expect(texts).toContain('Epic Games claim store.epicgames.com/en-US/p/a: unfinished healthEpicCheckoutUnfinished (0 orders in 5 min; Get 0s > captcha 4s)');
    expect(texts).toContain('Epic Games claim store.epicgames.com/en-US/p/b: OK (15 s after the last checkout; 1 order in 5 min; Get 0s > Add to library 2s)');
  });

  it("adds no wait note to a report from a tab whose claim is no longer waited for", async () => {
    const { runner } = pacedRunner(() => 6_000);
    await runner.claimGames([epicGame('a')]);

    await runner.handleMessage(
      { target: 'background', action: 'reportHealth', data: { platform: Platforms.Epic, note: 'Get 0s' } },
      { tab: { id: 100 }, url: epicLink('a') } as never,
    );

    expect(await logTexts()).toContain('Epic Games claim store.epicgames.com/en-US/p/a: OK (Get 0s)');
  });

  it('goes on soon after the user closes a claim tab', async () => {
    const { runner, opened } = pacedRunner((url) => (url.includes('/p/a') ? 20_000 : MINUTE));

    await runner.claimGames([epicGame('a'), epicGame('b')]);

    expect(opened[1].at).toBeGreaterThanOrEqual(20_000 + 15_000);
    expect(opened[1].at).toBeLessThanOrEqual(20_000 + 3_000 + 15_000);
  });

  // openTabAndSendActionToContent closes a tab whose page never loaded.
  it('counts a claim tab that never got its message as closed, and goes on 3 s later', async () => {
    const { runner, opened } = pacedRunner();
    const open = runner.openTabAndSendActionToContent;
    runner.openTabAndSendActionToContent = async (url: string) => {
      if (!url.includes('/p/a')) return open(url);
      opened.push({ url, at: 0 });
      throw new Error("tab didn't load its page within 60s");
    };

    await runner.claimGames([epicGame('a'), epicGame('b')]);

    expect(opened).toHaveLength(2);
    expect(opened[1].at).toBe(3_000);
  });

  // The pause spaces Epic's checkouts; a tab that found the game in the
  // library, or never got to "Get", started none.
  it('goes on 3 s after a claim tab that started no checkout, without a pause', async () => {
    const { runner, opened, keepAlive } = pacedRunner(() => 6_000, () => false);

    await runner.claimGames([epicGame('a'), epicGame('b'), epicGame('c')]);

    expect(opened.map((tab) => tab.at)).toEqual([0, 9_000, 18_000]);
    expect(keepAlive).not.toHaveBeenCalled();
  });

  it('pauses only after the claim tabs that started a checkout', async () => {
    const { runner, opened } = pacedRunner(() => 6_000, (url) => url.includes('/p/b'));

    await runner.claimGames([epicGame('a'), epicGame('b'), epicGame('c')]);

    expect(opened[1].at).toBe(9_000);
    const pause = opened[2].at - (opened[1].at + 6_000);
    expect(pause).toBe(15_000);
  });

  // A claim run can take minutes; switching list-only mode on during it
  // means the user wants no more claims.
  it.each([['Epic', epicGame], ['IndieGala', indieGalaGame]])(
      'opens no more %s claim tabs once list-only mode is switched on during the run', async (_, game) => {
    const { runner, opened, keepAlive } = pacedRunner();
    const open = runner.openTabAndSendActionToContent;
    runner.openTabAndSendActionToContent = async (url: string) => {
      await setStorageItem('listOnly', true);
      return open(url);
    };

    await runner.claimGames([game('a'), game('b'), game('c')]);

    expect(opened).toHaveLength(1);
    expect(await logTexts()).toContain(`${game('a').platform}: stopped because list-only mode was switched on; 2 not opened`);
    expect(keepAlive).not.toHaveBeenCalled();
  });

  it('opens no claim tab after a pause during which list-only mode was switched on', async () => {
    const { runner, opened, keepAlive } = pacedRunner();
    keepAlive.mockImplementation((async () => {
      await setStorageItem('listOnly', true);
      return { os: 'mac', arch: 'arm' };
    }) as never);

    await runner.claimGames([epicGame('a'), epicGame('b')]);

    expect(opened).toHaveLength(1);
    expect(await logTexts()).toContain('Epic Games: stopped because list-only mode was switched on; 1 not opened');
  });

  it('opens no claim tab for a run\'s claims when list-only mode was switched on before they began', async () => {
    await setStorageItem('listOnly', true);
    const { runner, opened } = pacedRunner();

    await runner.claimGames([epicGame('a'), epicGame('b')]);

    expect(opened).toHaveLength(0);
    expect(await logTexts()).toContain('Epic Games: stopped because list-only mode was switched on; 2 not opened');
  });

  // For the popup's header ("Claiming 2 of 5").
  it('stores which claim tab of how many it is on, and clears it at the end', async () => {
    const { runner } = pacedRunner(() => 6_000, () => false);
    const seen: unknown[] = [];
    const open = runner.openTabAndSendActionToContent;
    runner.openTabAndSendActionToContent = async (url: string) => {
      seen.push(await getStorageItem(CLAIM_PROGRESS_KEY));
      return open(url);
    };

    await runner.claimGames([epicGame('a'), epicGame('b'), epicGame('c')]);

    expect(seen).toEqual([{ current: 1, total: 3 }, { current: 2, total: 3 }, { current: 3, total: 3 }]);
    expect(await getStorageItem(CLAIM_PROGRESS_KEY)).toBeNull();
  });

  it('clears the count when it stops early', async () => {
    const { runner } = pacedRunner();
    const open = runner.openTabAndSendActionToContent;
    runner.openTabAndSendActionToContent = async (url: string) => {
      await setStorageItem('listOnly', true);
      return open(url);
    };

    await runner.claimGames([epicGame('a'), epicGame('b')]);

    expect(await getStorageItem(CLAIM_PROGRESS_KEY)).toBeNull();
  });

  it('clears the count when opening a claim tab throws', async () => {
    const { runner } = pacedRunner();
    runner.filterByReviewThreshold = async (games: unknown[]) => games;
    runner.openClaimTab = async () => { throw new Error('boom'); };

    await expect(runner.claimGames([epicGame('a'), epicGame('b')])).rejects.toThrow('boom');

    expect(await getStorageItem(CLAIM_PROGRESS_KEY)).toBeNull();
  });

  it('still opens the claim tab of a game the user picked in list-only mode', async () => {
    await setStorageItem('listOnly', true);
    const { runner, opened } = pacedRunner();

    await runner.claimGames([epicGame('a')], undefined, { pickedByUser: true });

    expect(opened).toHaveLength(1);
  });

  // A pick is no run: the header shows no run status for it.
  it('stores no count for a game the user picked', async () => {
    await setStorageItem('listOnly', true);
    const { runner } = pacedRunner();
    const seen: unknown[] = [];
    const open = runner.openTabAndSendActionToContent;
    runner.openTabAndSendActionToContent = async (url: string) => {
      seen.push(await getStorageItem(CLAIM_PROGRESS_KEY));
      return open(url);
    };

    await runner.claimGames([epicGame('a')], undefined, { pickedByUser: true });

    expect(seen).toEqual([null]);
  });

  // A worker stopped mid-run leaves its count behind.
  it('clears a count left behind when a run starts', async () => {
    await setStorageItem(CLAIM_PROGRESS_KEY, { current: 2, total: 5 });
    const runner = Object.create(background);
    runner.setBadgeText = async () => {};
    runner.showRunResult = async () => {};
    let atStart: unknown = 'unread';

    await runner.getFreeGamesList(false, async () => { atStart = await getStorageItem(CLAIM_PROGRESS_KEY); });

    expect(atStart).toBeNull();
  });

  it('keeps other stores\' tabs 3 s apart, and does not wait for them to close', async () => {
    const { runner, opened, now } = pacedRunner(() => Infinity);

    await runner.claimGames([indieGalaGame('a'), indieGalaGame('b'), indieGalaGame('c')]);

    expect(opened.map((tab) => tab.at)).toEqual([0, 3_000, 6_000]);
    expect(now()).toBe(6_000);
    expect(fakeBrowser.tabs.get).not.toHaveBeenCalled();
  });

  it('stops opening Epic claim tabs once one found the store signed out, without a pause', async () => {
    const { runner, opened, now, keepAlive } = pacedRunner();
    const open = runner.openTabAndSendActionToContent;
    runner.openTabAndSendActionToContent = async (url: string) => {
      const tabId = await open(url);
      await runner.handleMessage({ target: 'background', action: 'epicClaimSignedOut' }, { url } as never);
      return tabId;
    };

    await runner.claimEpicGames([epicGame('a'), epicGame('b'), epicGame('c')], false);

    expect(opened).toHaveLength(1);
    expect(await logTexts()).toContain('Epic Games: stopped after a claim tab found the account signed out; 2 not opened');
    expect(keepAlive).not.toHaveBeenCalled();
    expect(now()).toBe(MINUTE);
  });

  // #523: every further order is refused too. The next run tries again.
  it('stops opening Epic claim tabs once Epic refused the account more free games, until the next run', async () => {
    const { runner, opened } = pacedRunner();
    const open = runner.openTabAndSendActionToContent;
    runner.openTabAndSendActionToContent = async (url: string) => {
      const tabId = await open(url);
      await runner.handleMessage({
        target: 'background', action: 'reportHealth',
        data: { platform: Platforms.Epic, problem: 'unfinished', detailKey: 'healthEpicFreeGameLimit' },
      }, { url } as never);
      return tabId;
    };
    const games = [epicGame('a'), epicGame('b'), epicGame('c')];

    await runner.claimEpicGames(games, false);

    expect(opened).toHaveLength(1);
    expect(await logTexts()).toContain("Epic Games: stopped after Epic refused the account more free games for now; 2 not opened");

    await runner.claimEpicGames(games, false);

    expect(opened).toHaveLength(2);
  });

  it("a card's pick that met the free-game limit doesn't stop the next run", async () => {
    const { runner, opened } = pacedRunner();
    runner.isEpicLimitReached = true;

    await runner.claimEpicGames([epicGame('a'), epicGame('b')], false);

    expect(opened).toHaveLength(2);
  });

  // A game whose tab never opened wasn't tried: a day's wait for it would hold
  // every game after a signed-out first tab until a day after sign-in.
  it('opens the games a signed-out tab held back on the first run after sign-in, then waits a day', async () => {
    const { runner, opened } = pacedRunner();
    const games = [epicGame('a'), epicGame('b'), epicGame('c')];
    const open = runner.openTabAndSendActionToContent;
    runner.openTabAndSendActionToContent = async (url: string) => {
      const tabId = await open(url);
      await runner.handleMessage({ target: 'background', action: 'epicClaimSignedOut' }, { url } as never);
      return tabId;
    };
    await runner.claimEpicGames(games, false);
    expect(opened).toHaveLength(1);

    runner.openTabAndSendActionToContent = open;
    await setStorageItem('epicLoggedIn', true);
    await runner.claimEpicGames(games, false);
    await runner.claimEpicGames(games, false);

    expect(opened.map((tab) => new URL(tab.url).pathname)).toEqual(['/en-US/p/a', '/en-US/p/a', '/en-US/p/b', '/en-US/p/c']);
  });

  it('stamps an attempt on each game as its tab opens, and none on a game a stop held back', async () => {
    const earlier = new Date(Date.now() - 2 * 24 * 60 * MINUTE).toISOString();
    await setStorageItem('epicClaimAttempts', { [epicLink('b')]: earlier });
    const { runner, opened } = pacedRunner();
    const open = runner.openTabAndSendActionToContent;
    runner.openTabAndSendActionToContent = async (url: string) => {
      await setStorageItem('listOnly', true);
      return open(url);
    };

    await runner.claimEpicGames([epicGame('a'), epicGame('b')], false);

    expect(opened).toHaveLength(1);
    const attempts = await getStorageItem<Record<string, string>>('epicClaimAttempts');
    expect(Object.keys(attempts ?? {}).sort()).toEqual([epicLink('a'), epicLink('b')]);
    expect(attempts?.[epicLink('b')]).toBe(earlier);
    expect(Date.now() - new Date(attempts![epicLink('a')]).getTime()).toBeLessThan(MINUTE);
  });

  it('counts an opened tab as an attempt even when opening it failed', async () => {
    const { runner } = pacedRunner();
    runner.openTabAndSendActionToContent = async () => { throw new Error('No tab'); };

    await runner.claimEpicGames([epicGame('a')], false);

    expect(Object.keys((await getStorageItem<Record<string, string>>('epicClaimAttempts')) ?? {})).toEqual([epicLink('a')]);
  });

  // "Claim now" skips the signed-out gate: a stored "signed out" may be stale,
  // and the first claim tab records what Epic's page shows.
  it('lets Claim now go on once the first claim tab found the session, though Epic was recorded signed out', async () => {
    await setStorageItem('epicLoggedIn', false);
    const { runner, opened } = pacedRunner();
    const open = runner.openTabAndSendActionToContent;
    runner.openTabAndSendActionToContent = async (url: string) => {
      await setStorageItem('epicLoggedIn', true);
      return open(url);
    };

    await runner.claimEpicGames([epicGame('a'), epicGame('b')], true);

    expect(opened).toHaveLength(2);
  });

  it('makes an extension API call at least every 10 seconds while it waits', async () => {
    const openFor: Record<string, number> = { a: 4 * MINUTE, b: Infinity, c: 37_000 };
    const { runner, apiCalls, keepAlive, now } = pacedRunner((url) => openFor[new URL(url).pathname.split('/').pop()!]);

    await runner.claimGames([epicGame('a'), epicGame('b'), epicGame('c')]);

    expect(now()).toBeGreaterThan(12 * MINUTE);
    expect(apiCalls[0]).toBe(0);
    expect(longestGap(apiCalls)).toBeLessThanOrEqual(MAX_API_GAP_MS);
    expect(now() - apiCalls.at(-1)!).toBeLessThanOrEqual(MAX_API_GAP_MS);
    // The pauses' calls: the closed tab no longer answers.
    expect(keepAlive).toHaveBeenCalled();
  });

  // Every path that claims Epic's games goes through claimEpicGames.
  it.each<[string, (runner: typeof background) => Promise<unknown>]>([
    ['"Claim now"', (runner) => runner.handleMessage({ target: 'background', action: 'claim' })],
    ['"Try again"', (runner) => runner.handleMessage({ target: 'background', action: 'retryEpicClaim' })],
    ['a scheduled run', (runner) => runner.getFreeGamesList()],
  ])('%s claims Epic games one at a time', async (_, run) => {
    vi.stubGlobal('fetch', epicPromotions('a', 'b'));
    await setStorageItem('epicSalesCheck', false);
    const { runner, opened } = pacedRunner(() => 2 * MINUTE);
    runner.fetchStore = (input: RequestInfo | URL, init?: RequestInit) => fetchWithRetry(input, init, []);
    runner.getSteamGamesList = async () => {};
    runner.checkGog = async () => {};
    runner.checkIndieGalaWheel = async () => {};
    runner.getIndieGalaGamesList = async () => {};
    runner.checkPrimeGaming = async () => {};

    await run(runner);

    expect(opened).toHaveLength(2);
    expect(opened[1].at - 2 * MINUTE).toBe(15_000);
  });

  // A gate (date of birth, age verification, parental PIN) waits for the user without holding the other Epic
  // games. Past it, the tab asks for its turn before "Get", so two checkouts still never run at once.
  describe("a game behind one of Epic's gates", () => {
    type GateReport = { hasBeenVisible?: boolean; wasShown?: boolean; since?: number; note?: string };
    const gateWaiting = (runner: typeof background, tabId: number, data: GateReport = {}) =>
      runner.handleMessage(
        { target: 'background', action: 'epicGateWaiting', data: { hasBeenVisible: false, wasShown: false, ...data } },
        { tab: { id: tabId, windowId: 3 }, url: epicLink('a') } as never,
      );
    const captchaAsks = (runner: typeof background, tabId: number, url?: string) =>
      runner.handleMessage({ target: 'background', action: 'bringTabToFront' }, { tab: { id: tabId, windowId: 3 }, url } as never);
    // What tabs.get answers for a tab: open while the test's clock is before its close, at its own address.
    const tabAddresses = (addresses: Map<number, string>, closesAt: Map<number, number>) =>
      vi.mocked(fakeBrowser.tabs.get).mockImplementation((async (tabId: number) => {
        if ((closesAt.get(tabId) ?? 0) <= 0) throw new Error(`No tab with id: ${tabId}.`);
        return { id: tabId, url: addresses.get(tabId) };
      }) as never);
    const gateLeft = (runner: typeof background, tabId: number) =>
      runner.handleMessage({ target: 'background', action: 'epicGateLeft' }, { tab: { id: tabId, windowId: 3 }, url: epicLink('a') } as never);
    const askTurn = (runner: typeof background, tabId: number) =>
      runner.handleMessage({ target: 'background', action: 'epicCheckoutTurn' }, { tab: { id: tabId, windowId: 3 }, url: epicLink('a') } as never);
    const checkoutStarted = (runner: typeof background, tabId: number) =>
      runner.handleMessage({ target: 'background', action: 'epicCheckoutStarted' }, { tab: { id: tabId } } as never);

    // The claim tab of /p/a meets a gate: it clicks no "Get" and stays open for the user. It says so once the run
    // waits for it (its page loads first), at the run's first check, and `atGate` runs then. `shown` lists the
    // tabs brought forward. The watch over a gate tab's checkout is left out: its 3 s steps would move the shared
    // virtual clock under the run's own waits ('watching a gate tab's checkout' tests it).
    function gateRunner(
      atGate: (runner: typeof background, tabId: number) => Promise<unknown> = async () => {},
      options: { isScheduled?: boolean } = {},
    ) {
      const paced = pacedRunner((url) => (url.includes('/p/a') ? Infinity : 20_000), (url) => !url.includes('/p/a'), options);
      const { runner } = paced;
      runner.watchGateCheckout = async () => {};
      const shown: number[] = [];
      spies.push(vi.spyOn(fakeBrowser.tabs, 'update').mockImplementation((async (tabId: number) => { shown.push(tabId); }) as never));
      spies.push(vi.spyOn(fakeBrowser.windows, 'update').mockResolvedValue(undefined as never));
      const gateTabs = new Set<number>();
      const open = runner.openTabAndSendActionToContent;
      runner.openTabAndSendActionToContent = async (url: string) => {
        const tabId = await open(url);
        if (url.includes('/p/a')) gateTabs.add(tabId);
        return tabId;
      };
      const isTabOpen = runner.isTabOpen;
      runner.isTabOpen = async (tabId: number) => {
        if (gateTabs.delete(tabId)) {
          await gateWaiting(runner, tabId);
          await atGate(runner, tabId);
        }
        return isTabOpen.call(runner, tabId);
      };
      return { ...paced, shown };
    }

    // The run sees the gate at its next check, 3 s after the tab opened, then goes on after the 3 s spacing.
    it("stops waiting for a run's tab at a gate, and opens the next game 3 s later, with no 15 s spacing", async () => {
      const { runner, opened } = gateRunner();

      await runner.claimGames([epicGame('a'), epicGame('b')]);

      expect(opened.map((tab) => tab.at)).toEqual([0, 6_000]);
      expect(await logTexts()).toContain('Epic Games claim store.epicgames.com/en-US/p/a: waits for the user at a gate, so the next game goes on');
    });

    // The run sees a tab's gate at its next 3 s check, so a user quick at the gate can be in checkout by then.
    it('leaves the checkout with a gate tab that got its turn before the run saw it wait', async () => {
      const { runner, opened, closesAt } = gateRunner(async (runner, tabId) => {
        closesAt.set(tabId, 60_000);
        await askTurn(runner, tabId);
        await checkoutStarted(runner, tabId);
      });

      await runner.claimGames([epicGame('a'), epicGame('b')]);

      expect(opened.map((tab) => tab.at)).toEqual([0, 75_000]);
    });

    it('ends the run without waiting for a gate tab it moved past, and frees the checkout for it', async () => {
      const { runner, now } = gateRunner();

      await runner.claimGames([epicGame('a')]);

      expect(now()).toBe(3_000);
      expect(runner.epicCheckoutHolder).toBeNull();
      expect(runner.epicGateTabs.has(100)).toBe(true);
    });

    it('brings the first gate tab forward, and a second one only once the first is removed', async () => {
      const { runner, closesAt, shown } = gateRunner();
      closesAt.set(7, Infinity);
      closesAt.set(8, Infinity);

      await gateWaiting(runner, 7);
      await gateWaiting(runner, 8);
      expect(shown).toEqual([7]);

      closesAt.set(7, 0);
      await runner.handleTabRemoved(7);
      expect(shown).toEqual([7, 8]);
      expect(runner.tabsAtGate.has(7)).toBe(false);
      expect(runner.tabsAtGate.has(8)).toBe(true);
    });

    // A tab tells the background again every 20 s while the user is at its gate.
    it('neither brings a shown gate tab forward again nor moves a waiting one back in line when they report again', async () => {
      const { runner, closesAt, shown } = gateRunner();
      [7, 8, 9].forEach((tabId) => closesAt.set(tabId, Infinity));

      for (const tabId of [7, 8, 9, 7, 8]) await gateWaiting(runner, tabId);

      expect(shown).toEqual([7]);
      expect(runner.tabsToShow.map((tab: { tabId: number }) => tab.tabId)).toEqual([8, 9]);
    });

    it('leaves the checkout with the tab holding it when another gate tab reports again', async () => {
      const { runner } = gateRunner();
      await gateWaiting(runner, 8);
      await askTurn(runner, 7);

      await gateWaiting(runner, 8);

      expect(runner.epicCheckoutHolder).toBe(7);
    });

    // A stopped worker comes back with nothing in memory; the user may have closed the tab it showed meanwhile.
    it('learns a gate tab again from its next report after the worker restarted, and shows it', async () => {
      const { runner, closesAt, shown } = gateRunner();
      [7, 8].forEach((tabId) => closesAt.set(tabId, Infinity));
      await gateWaiting(runner, 7);
      await gateWaiting(runner, 8);
      Object.assign(runner, { epicGateTabs: new Set(), tabsAtGate: new Set(), tabInFront: null, tabsToShow: [] });
      closesAt.set(7, 0);

      await gateWaiting(runner, 8);

      expect(shown).toEqual([7, 8]);
      expect(runner.epicGateTabs.has(8)).toBe(true);
    });

    // Chrome slows timers in a tab hidden over 5 minutes to about one a minute, which can outlast the worker.
    it('takes a gate tab the user has seen back as the shown one after a restart, without bringing it forward', async () => {
      const { runner, closesAt, shown } = gateRunner();
      [7, 8].forEach((tabId) => closesAt.set(tabId, Infinity));
      await gateWaiting(runner, 7);
      Object.assign(runner, { epicGateTabs: new Set(), tabsAtGate: new Set(), tabInFront: null, tabsToShow: [] });

      await gateWaiting(runner, 7, { hasBeenVisible: true });
      await gateWaiting(runner, 8);

      expect(shown).toEqual([7]);
      expect(runner.tabInFront).toBe(7);
      expect(runner.tabsToShow.map((tab: { tabId: number }) => tab.tabId)).toEqual([8]);
    });

    it("shows the next waiting gate tab when the shown one's page is left, without ending a checkout", async () => {
      const { runner, closesAt, shown } = gateRunner();
      [7, 8, 9].forEach((tabId) => closesAt.set(tabId, Infinity));
      for (const tabId of [7, 8, 9]) await gateWaiting(runner, tabId);
      await checkoutStarted(runner, 7);

      await gateLeft(runner, 7);

      expect(shown).toEqual([7, 8]);
      expect(runner.tabInFront).toBe(8);
      expect(runner.tabsAtGate.has(7)).toBe(false);
      expect(runner.lastEpicCheckoutEndedAt).toBeNull();
      expect(await logTexts()).toContain("Epic Games claim store.epicgames.com/en-US/p/a: the user left the page at Epic's gate");
    });

    it('answers whether a gate tab is shown or waits its turn', async () => {
      const { runner, closesAt } = gateRunner();
      [7, 8].forEach((tabId) => closesAt.set(tabId, Infinity));

      expect(await gateWaiting(runner, 7)).toEqual({ place: 'shown', isWarningSetAside: false });
      expect(await gateWaiting(runner, 8)).toEqual({ place: 'queued', isWarningSetAside: false });
      expect(await gateWaiting(runner, 7)).toEqual({ place: 'shown', isWarningSetAside: false });
    });

    // Chrome slows a hidden tab's timers to about one a minute, which can outlast the worker between two reports.
    it('brings no gate tab forward after a restart when it says it was shown, even if it was never visible', async () => {
      const { runner, closesAt, shown } = gateRunner();
      [7, 8].forEach((tabId) => closesAt.set(tabId, Infinity));
      await gateWaiting(runner, 7);
      Object.assign(runner, { epicGateTabs: new Set(), tabsAtGate: new Set(), tabInFront: null, tabsToShow: [] });

      expect(await gateWaiting(runner, 7, { wasShown: true })).toMatchObject({ place: 'shown' });
      expect(await gateWaiting(runner, 8, { wasShown: true })).toMatchObject({ place: 'queued' });

      expect(shown).toEqual([7]);
    });

    // A PIN being typed must not lose its tab to the next game's captcha, nor a captcha to the next gate.
    it('queues a captcha tab while a gate tab is in front, and shows it once the gate tab asks for its turn', async () => {
      const { runner, closesAt, shown } = gateRunner();
      [7, 8].forEach((tabId) => closesAt.set(tabId, Infinity));
      await gateWaiting(runner, 7);

      await captchaAsks(runner, 8);
      expect(shown).toEqual([7]);

      await askTurn(runner, 7);
      expect(shown).toEqual([7, 8]);
      expect(runner.tabInFront).toBe(8);
    });

    it("doesn't show a gate tab while a captcha tab is in front, and shows it once that tab closes", async () => {
      const { runner, closesAt, shown } = gateRunner();
      [7, 8].forEach((tabId) => closesAt.set(tabId, Infinity));
      await captchaAsks(runner, 8);

      expect(await gateWaiting(runner, 7)).toMatchObject({ place: 'queued' });
      expect(shown).toEqual([8]);

      closesAt.set(8, 0);
      await runner.handleTabRemoved(8);
      expect(shown).toEqual([8, 7]);
    });

    it('shows the next tab when the captcha tab in front leaves its page mid-checkout', async () => {
      const { runner, closesAt, shown } = gateRunner();
      [7, 8].forEach((tabId) => closesAt.set(tabId, Infinity));
      runner.handleEpicPageLeft = async () => {};
      await captchaAsks(runner, 8);
      expect(await gateWaiting(runner, 7)).toMatchObject({ place: 'queued' });

      await runner.handleMessage({ target: 'background', action: 'epicClaimPageLeft', data: { note: 'Get 0s > captcha 2s' } }, { tab: { id: 8 }, url: epicLink('b') } as never);

      expect(shown).toEqual([8, 7]);
    });

    // A user who takes a captcha tab to another page leaves it open with no script that would say so.
    it("doesn't let a captcha tab whose page the user changed block a gate tab", async () => {
      const { runner, closesAt, shown } = gateRunner();
      [7, 8].forEach((tabId) => closesAt.set(tabId, Infinity));
      const addresses = new Map([[8, epicLink('b')]]);
      tabAddresses(addresses, closesAt);
      await captchaAsks(runner, 8, epicLink('b'));
      addresses.set(8, 'https://www.youtube.com/watch?v=x');

      expect(await gateWaiting(runner, 7)).toMatchObject({ place: 'shown' });

      expect(shown).toEqual([8, 7]);
      expect(runner.tabsAtCheck.has(8)).toBe(false);
    });

    // Cloudflare's check reloads its own page, with a query of its own.
    it('keeps the front with a Cloudflare tab whose page reloaded at the same address', async () => {
      const { runner, closesAt, shown } = gateRunner();
      [7, 8].forEach((tabId) => closesAt.set(tabId, Infinity));
      const addresses = new Map([[8, `${epicLink('b')}?lang=en-US`]]);
      tabAddresses(addresses, closesAt);
      await captchaAsks(runner, 8, `${epicLink('b')}?lang=en-US`);
      addresses.set(8, `${epicLink('b')}?__cf_chl_tk=abc#top`);

      expect(await gateWaiting(runner, 7)).toMatchObject({ place: 'queued' });
      expect(shown).toEqual([8]);
    });

    it('passes over a queued captcha tab whose page the user changed when the next tab is shown', async () => {
      const { runner, closesAt, shown } = gateRunner();
      [7, 8, 9].forEach((tabId) => closesAt.set(tabId, Infinity));
      const addresses = new Map([[8, epicLink('b')]]);
      tabAddresses(addresses, closesAt);
      await gateWaiting(runner, 7);
      await captchaAsks(runner, 8, epicLink('b'));
      await gateWaiting(runner, 9);
      addresses.set(8, 'https://www.youtube.com/');

      await askTurn(runner, 7);

      expect(shown).toEqual([7, 9]);
      expect(runner.tabInFront).toBe(9);
      expect(runner.tabsAtCheck.has(8)).toBe(false);
    });

    // A tab closed while the worker was stopped sends no removal: the next report finds it gone.
    it('shows a waiting gate tab at its next report once the tab in front is gone, and says so', async () => {
      const { runner, closesAt, shown } = gateRunner();
      [7, 8].forEach((tabId) => closesAt.set(tabId, Infinity));
      await gateWaiting(runner, 7);
      await gateWaiting(runner, 8);
      closesAt.set(7, 0);

      expect(await gateWaiting(runner, 8)).toMatchObject({ place: 'shown' });
      expect(shown).toEqual([7, 8]);
      expect(runner.tabsToShow).toEqual([]);
    });

    // Showing the next tab waits on tabs.get, during which another tab can report.
    it('keeps one tab in front and the other in line when a tab closes while another reports', async () => {
      const { runner, closesAt } = gateRunner();
      [7, 8, 9].forEach((tabId) => closesAt.set(tabId, Infinity));
      await gateWaiting(runner, 7);
      await captchaAsks(runner, 8);
      const get = vi.mocked(fakeBrowser.tabs.get).getMockImplementation()!;
      let release = () => {};
      const held = new Promise<void>((resolve) => { release = resolve; });
      vi.mocked(fakeBrowser.tabs.get).mockImplementation((async (tabId: number) => {
        if (tabId === 8) await held;
        return get(tabId);
      }) as never);
      closesAt.set(7, 0);
      const settle = () => new Promise((resolve) => setImmediate(resolve));

      const removal = runner.handleTabRemoved(7);
      await settle();
      const report = gateWaiting(runner, 9);
      await settle();
      release();
      await Promise.all([removal, report]);

      expect([runner.tabInFront, ...runner.tabsToShow.map((tab: { tabId: number }) => tab.tabId)]).toEqual([8, 9]);
    });

    // tabs.get for the next tab in line is under way when that tab asks for its turn.
    it("doesn't bring forward a tab in line that stopped waiting while the front was being handed on", async () => {
      const { runner, closesAt, shown } = gateRunner();
      [7, 8].forEach((tabId) => closesAt.set(tabId, Infinity));
      await gateWaiting(runner, 7);
      await gateWaiting(runner, 8);
      const get = vi.mocked(fakeBrowser.tabs.get).getMockImplementation()!;
      let release = () => {};
      const held = new Promise<void>((resolve) => { release = resolve; });
      vi.mocked(fakeBrowser.tabs.get).mockImplementation((async (tabId: number) => {
        if (tabId === 8) await held;
        return get(tabId);
      }) as never);
      closesAt.set(7, 0);
      const settle = () => new Promise((resolve) => setImmediate(resolve));

      const removal = runner.handleTabRemoved(7);
      await settle();
      const turn = askTurn(runner, 8);
      await settle();
      release();
      await Promise.all([removal, turn]);

      expect(shown).toEqual([7]);
      expect(runner.tabInFront).toBeNull();
    });

    // A browser call that never answers would hold up every later change to the tab in front.
    describe('a tab call that never answers', () => {
      beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it.each(['tabs', 'windows'] as const)("doesn't hold up the next report when bringing a tab forward hangs in %s.update", async (api) => {
        const { runner, closesAt } = gateRunner();
        [7, 8].forEach((tabId) => closesAt.set(tabId, Infinity));
        vi.mocked(fakeBrowser[api].update).mockImplementation((() => new Promise(() => {})) as never);

        const first = gateWaiting(runner, 7);
        const second = gateWaiting(runner, 8);
        await vi.advanceTimersByTimeAsync(5_000);

        expect(await first).toMatchObject({ place: 'shown' });
        expect(await second).toMatchObject({ place: 'queued' });
      });

      it('takes a tab in front whose address never comes as no longer waiting', async () => {
        const { runner, closesAt, shown } = gateRunner();
        [7, 8].forEach((tabId) => closesAt.set(tabId, Infinity));
        await gateWaiting(runner, 7);
        const get = vi.mocked(fakeBrowser.tabs.get).getMockImplementation()!;
        vi.mocked(fakeBrowser.tabs.get).mockImplementation(((tabId: number) => (tabId === 7 ? new Promise(() => {}) : get(tabId))) as never);

        const report = gateWaiting(runner, 8);
        await vi.advanceTimersByTimeAsync(5_000);

        expect(await report).toMatchObject({ place: 'shown' });
        expect(shown).toEqual([7, 8]);
      });
    });

    it('brings the captcha tab in front forward again when it asks again', async () => {
      const { runner, closesAt, shown } = gateRunner();
      closesAt.set(8, Infinity);

      await captchaAsks(runner, 8);
      await captchaAsks(runner, 8);

      expect(shown).toEqual([8, 8]);
    });

    // tabs.onRemoved wakes the worker for every tab closed in the browser.
    it('listens for tab removals only while a tab waits at a gate or for the user', async () => {
      const { runner, closesAt } = gateRunner();
      [7, 8].forEach((tabId) => closesAt.set(tabId, Infinity));
      const isListening = () => fakeBrowser.tabs.onRemoved.hasListeners();
      expect(isListening()).toBe(false);

      await gateWaiting(runner, 7);
      expect(isListening()).toBe(true);
      await captchaAsks(runner, 8);

      closesAt.set(7, 0);
      await fakeBrowser.tabs.onRemoved.trigger(7, { windowId: 3, isWindowClosing: false });
      await vi.waitFor(() => expect(runner.epicGateTabs.has(7)).toBe(false));
      expect(isListening()).toBe(true);

      closesAt.set(8, 0);
      await runner.handleTabRemoved(8);
      expect(isListening()).toBe(false);
    });

    it("listens for tab removals while a claim tab's wait note waits for its reports", async () => {
      const { runner } = pacedRunner((url) => (url.includes('/p/a') ? 6_000 : 20_000));
      const seen: boolean[] = [];
      const wait = runner.wait;
      runner.wait = async (ms: number) => { seen.push(fakeBrowser.tabs.onRemoved.hasListeners()); return wait(ms); };

      await runner.claimGames([epicGame('a')]);

      expect(seen).toContain(true);
      expect(fakeBrowser.tabs.onRemoved.hasListeners()).toBe(false);
    });

    it('takes a left gate tab out of the line, so it is not brought forward later', async () => {
      const { runner, closesAt, shown } = gateRunner();
      [7, 8, 9].forEach((tabId) => closesAt.set(tabId, Infinity));
      for (const tabId of [7, 8, 9]) await gateWaiting(runner, tabId);

      await gateLeft(runner, 8);
      closesAt.set(7, 0);
      await runner.handleTabRemoved(7);

      expect(shown).toEqual([7, 9]);
    });

    it.each<[string, number, number | null]>([
      ['frees the checkout a left gate tab holds', 7, null],
      ["leaves another tab's checkout alone", 9, 9],
    ])('%s, and starts no 15 s', async (_, holder, holderAfter) => {
      const { runner, closesAt } = gateRunner();
      closesAt.set(holder, Infinity);
      await gateWaiting(runner, 7);
      runner.epicCheckoutHolder = holder;
      await checkoutStarted(runner, holder);

      await gateLeft(runner, 7);

      expect(runner.epicCheckoutHolder).toBe(holderAfter);
      expect(runner.lastEpicCheckoutEndedAt).toBeNull();
    });

    // The run sees a tab's gate at its next 3 s check: a tab left by then is still not waited for.
    it("doesn't hold the run for a tab whose gate page was left before the run saw it wait", async () => {
      const { runner, opened } = gateRunner((runner, tabId) => gateLeft(runner, tabId));

      await runner.claimGames([epicGame('a'), epicGame('b')]);

      expect(opened.map((tab) => tab.at)).toEqual([0, 6_000]);
    });

    // A PIN being typed must not lose its tab; a tab past its gate only waits for its turn.
    it('lets a stalled checkout come forward over a selected gate tab once that tab is past its gate', async () => {
      const { runner, closesAt } = gateRunner();
      closesAt.set(100, Infinity);
      runner.epicCheckoutHolder = 100;
      spies.push(vi.spyOn(fakeBrowser.windows, 'getLastFocused').mockResolvedValue({ id: 3, focused: false } as never));
      spies.push(vi.spyOn(fakeBrowser.tabs, 'query').mockResolvedValue([{ id: 7, windowId: 3, active: true }] as never));
      const showStalled = () =>
        runner.handleMessage({ target: 'background', action: 'showStalledCheckout' }, { tab: { id: 100, windowId: 3 } } as never);

      await gateWaiting(runner, 7);
      expect(await showStalled()).toBe('left');

      expect(await askTurn(runner, 7)).toEqual({ waitMs: 3_000 });
      expect(await showStalled()).toBe('shown');
    });

    it('skips a waiting gate tab that was closed before its time came', async () => {
      const { runner, closesAt, shown } = gateRunner();
      [7, 8, 9].forEach((tabId) => closesAt.set(tabId, Infinity));
      for (const tabId of [7, 8, 9]) await gateWaiting(runner, tabId);

      closesAt.set(8, 0);
      await runner.handleTabRemoved(8);
      closesAt.set(7, 0);
      await runner.handleTabRemoved(7);

      expect(shown).toEqual([7, 9]);
    });

    it.each<[string, number | 'opening']>([
      ["a run's tab holds the checkout", 100],
      ["a run's tab is opening", 'opening'],
    ])('answers a gate tab asking for its turn with a wait while %s', async (_, holder) => {
      const { runner, closesAt } = gateRunner();
      closesAt.set(100, Infinity);
      runner.epicCheckoutHolder = holder;

      expect(await askTurn(runner, 7)).toEqual({ waitMs: 3_000 });
      expect(runner.epicCheckoutHolder).toBe(holder);
    });

    it("answers with the order window's wait after three orders in 5 minutes, and shows it in the popup", async () => {
      await setStorageItem('epicRecentOrders', [-2_000, -1_000, 0]);
      const { runner } = gateRunner();

      expect(await askTurn(runner, 7)).toEqual({ waitMs: 298_000 });
      expect(await nextClaimAt()).toBe(298_000);
      expect(runner.epicCheckoutHolder).toBeNull();
    });

    it('gives the checkout to a gate tab with nothing to wait for', async () => {
      const { runner } = gateRunner();

      expect(await askTurn(runner, 7)).toEqual({ waitMs: 0 });
      expect(runner.epicCheckoutHolder).toBe(7);
    });

    // Its run's note told the wait before its tab opened, minutes and orders ago.
    it("gives a gate tab's reports the wait for its own turn, from its first ask, with the orders at its turn", async () => {
      await setStorageItem('epicRecentOrders', [-2_000, -1_000, 0]);
      const { runner } = gateRunner();
      runner.epicClaimWaitNotes.set(7, '0 orders in 5 min');
      await gateWaiting(runner, 7);
      await askTurn(runner, 7);
      await runner.wait(150_000);
      await askTurn(runner, 7);
      await runner.wait(148_000);

      expect(await askTurn(runner, 7)).toEqual({ waitMs: 0 });
      await runner.handleMessage(
        { target: 'background', action: 'reportHealth', data: { platform: Platforms.Epic, note: 'Get 0s' } },
        { tab: { id: 7 }, url: epicLink('a') } as never,
      );

      expect(await logTexts()).toContain('Epic Games claim store.epicgames.com/en-US/p/a: OK (waited 4:58 for the order window; 3 orders in 5 min; Get 0s)');
    });

    it("says in a gate tab's note how long it waited for another tab's checkout, and how long after it it came", async () => {
      const { runner, closesAt } = gateRunner();
      closesAt.set(100, 30_000);
      runner.epicCheckoutHolder = 100;
      await checkoutStarted(runner, 100);
      await askTurn(runner, 7);
      await runner.wait(30_000);
      runner.endEpicCheckout(100, 'closed');
      await askTurn(runner, 7);
      await runner.wait(15_000);

      expect(await askTurn(runner, 7)).toEqual({ waitMs: 0 });
      expect(runner.epicClaimWaitNotes.get(7)).toBe('waited 30 s for another Epic claim; 15 s after the last checkout; 0 orders in 5 min');
    });

    // A clock set back after a checkout stamped its end in the future.
    it('answers no more than 15 s after a checkout that ended later than now', async () => {
      const { runner } = gateRunner();
      runner.lastEpicCheckoutEndedAt = 10 * MINUTE;

      expect(await askTurn(runner, 7)).toEqual({ waitMs: 15_000 });
    });

    it.each<[string, (runner: typeof background) => Promise<unknown>]>([
      ['it waits for another tab instead', async (runner) => {
        runner.epicCheckoutHolder = 'opening';
        await runner.wait(298_000);
        await askTurn(runner, 7);
      }],
      ['it gets its turn', async (runner) => {
        await runner.wait(298_000);
        await askTurn(runner, 7);
      }],
      ['its tab is removed', (runner) => runner.handleTabRemoved(7)],
    ])("drops a gate tab's countdown once %s", async (_, then) => {
      await setStorageItem('epicRecentOrders', [-2_000, -1_000, 0]);
      const { runner } = gateRunner();
      await gateWaiting(runner, 7);
      await askTurn(runner, 7);

      await then(runner);

      expect(await nextClaimAt()).toBeNull();
    });

    // A stale end, already past, would hide another wait's countdown.
    it("drops a claim's countdown once it waits for a gate tab's checkout instead of the order window", async () => {
      await setStorageItem('epicRecentOrders', [-2_000, -1_000, 0]);
      const { runner, keepAlive, closesAt, now } = gateRunner();
      closesAt.set(7, 330_000);
      const wait = runner.wait;
      let isAsked = false;
      runner.wait = async (ms: number) => {
        await wait(ms);
        if (!isAsked && now() >= 298_000) {
          isAsked = true;
          await askTurn(runner, 7);
        }
      };
      const seenWhileHeld: unknown[] = [];
      keepAlive.mockImplementation((async () => {
        if (runner.epicCheckoutHolder === 7) seenWhileHeld.push(await nextClaimAt());
        return { os: 'mac', arch: 'arm' };
      }) as never);

      await runner.waitForEpicTurn(async () => null);

      expect(seenWhileHeld.length).toBeGreaterThan(0);
      expect(seenWhileHeld.every((value) => value === null)).toBe(true);
    });

    it.each([
      ['started a checkout', true, 45_000],
      ['never clicked "Get"', false, 30_000],
    ])("holds a run's next Epic tab while a gate tab has the checkout, until that tab, which %s, is removed", async (_, isStarted, openedAt) => {
      const { runner, opened, closesAt, now } = gateRunner();
      closesAt.set(7, 30_000);
      await gateWaiting(runner, 7);
      await askTurn(runner, 7);
      if (isStarted) await checkoutStarted(runner, 7);
      const wait = runner.wait;
      let isRemoved = false;
      runner.wait = async (ms: number) => {
        await wait(ms);
        if (!isRemoved && now() >= 30_000) {
          isRemoved = true;
          await runner.handleTabRemoved(7);
        }
      };

      await runner.claimGames([epicGame('b')]);

      expect(opened.map((tab) => tab.at)).toEqual([openedAt]);
    });

    it('frees the checkout a removed gate tab held, and starts the 15 s from its removal', async () => {
      const { runner } = gateRunner();
      await gateWaiting(runner, 7);
      await askTurn(runner, 7);
      await checkoutStarted(runner, 7);
      runner.epicClaimWaitNotes.set(7, '0 orders in 5 min');
      await runner.wait(50_000);

      await runner.handleTabRemoved(7);

      expect(runner.epicCheckoutHolder).toBeNull();
      expect(runner.lastEpicCheckoutEndedAt).toBe(50_000);
      expect(runner.epicGateTabs.has(7)).toBe(false);
      expect(runner.epicCheckoutTabs.has(7)).toBe(false);
      expect(runner.epicClaimWaitNotes.has(7)).toBe(false);
    });

    // Its own claim's wait sees it close.
    it("only drops the wait note of a removed tab that met no gate", async () => {
      const { runner } = gateRunner();
      runner.epicCheckoutHolder = 9;
      await checkoutStarted(runner, 9);
      runner.epicClaimWaitNotes.set(9, '0 orders in 5 min');

      await runner.handleTabRemoved(9);

      expect(runner.epicCheckoutHolder).toBe(9);
      expect(runner.lastEpicCheckoutEndedAt).toBeNull();
      expect(runner.epicClaimWaitNotes.has(9)).toBe(false);
    });

    it("keeps a gate tab's wait note for its report after the run moved on, until the tab is removed", async () => {
      const { runner } = gateRunner();
      await runner.claimGames([epicGame('a')]);

      await runner.handleMessage(
        { target: 'background', action: 'reportHealth', data: { platform: Platforms.Epic, note: 'Get 0s' } },
        { tab: { id: 100 }, url: epicLink('a') } as never,
      );
      await runner.handleTabRemoved(100);

      expect(await logTexts()).toContain('Epic Games claim store.epicgames.com/en-US/p/a: OK (0 orders in 5 min; Get 0s)');
      expect(runner.epicClaimWaitNotes.has(100)).toBe(false);
    });

    it('takes the checkout back from a tab that meets a gate again after its turn', async () => {
      const { runner } = gateRunner();
      await gateWaiting(runner, 7);
      await askTurn(runner, 7);

      await gateWaiting(runner, 7);

      expect(runner.epicCheckoutHolder).toBeNull();
    });

    // The next game's OK clears Epic's claim warning, while a gate tab waits up to 30 minutes.
    describe("keeping a gate's warning while its tab waits", () => {
      const START = Date.UTC(2026, 11, 19, 15, 0);
      const claimHealth = () => getStorageItem<PlatformHealth>(healthKey(Platforms.Epic, 'claim'));
      const report = (runner: typeof background, tabId: number, data: object, slug = 'a') =>
        runner.handleMessage({ target: 'background', action: 'reportHealth', data: { platform: Platforms.Epic, ...data } }, { tab: { id: tabId }, url: epicLink(slug) } as never);
      const gateReport = { problem: 'action', detailKey: 'healthEpicGate', note: 'date of birth' };
      const at = (seconds: number) => vi.setSystemTime(START + seconds * 1000);

      beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        at(0);
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it("records the gate's warning again at the tab's next report once a later game's OK cleared it", async () => {
        const { runner, closesAt } = gateRunner();
        closesAt.set(7, Infinity);
        runner.epicClaimWaitNotes.set(7, '0 orders in 5 min');
        runner.showRunResult = vi.fn(async () => {});
        await report(runner, 7, gateReport);
        await gateWaiting(runner, 7, { since: START, note: 'date of birth' });
        at(30);
        await report(runner, 8, { note: 'Get 0s' }, 'b');
        expect(activeProblem(await claimHealth())).toBeNull();
        const badgeChecks = vi.mocked(runner.showRunResult).mock.calls.length;

        at(40);
        await gateWaiting(runner, 7, { since: START, note: 'date of birth' });

        expect(activeProblem(await claimHealth())).toMatchObject({
          problem: 'action', detailKey: 'healthEpicGate', detail: '0 orders in 5 min; date of birth', game: 'p/a',
        });
        expect(runner.showRunResult).toHaveBeenCalledTimes(badgeChecks + 1);
      });

      it('leaves the badge to the run during one', async () => {
        const { runner, closesAt } = gateRunner();
        closesAt.set(7, Infinity);
        runner.showRunResult = vi.fn(async () => {});
        await recordHealthOk(Platforms.Epic, new Date(START + 1000), 'claim');
        runner.isRunInProgress = true;
        at(40);

        await gateWaiting(runner, 7, { since: START, note: 'date of birth' });

        expect(activeProblem(await claimHealth())?.problem).toBe('action');
        expect(runner.showRunResult).not.toHaveBeenCalled();
      });

      // Dismiss and the switch going off are the user's own; a later error drops the record's mark of them.
      it.each([
        ['Dismiss', (runner: typeof background) => runner.handleMessage({ target: 'background', action: 'dismissHealthWarning', data: { platform: Platforms.Epic } }, {} as never)],
        ["Epic's switch going off", (runner: typeof background) => runner.handleStoreSwitchOff(Platforms.Epic)],
      ])('keeps a gate warning set aside by %s through a later error and OK, and a restarted worker', async (_, setAside) => {
        const { runner, closesAt } = gateRunner();
        closesAt.set(7, Infinity);
        runner.showRunResult = vi.fn(async () => {});
        await report(runner, 7, gateReport);
        await gateWaiting(runner, 7, { since: START, note: 'date of birth' });
        at(10);
        await setAside(runner);
        expect(activeProblem(await claimHealth())).toBeNull();

        at(15);
        await report(runner, 8, { problem: 'captcha', note: 'Get 0s > captcha 1s' }, 'b');
        at(16);
        await report(runner, 9, { note: 'Get 0s' }, 'c');
        at(20);
        expect(await gateWaiting(runner, 7, { since: START, note: 'date of birth' })).toMatchObject({ isWarningSetAside: true });
        expect(activeProblem(await claimHealth())).toBeNull();

        runner.gateWarningsSetAside = new Set<number>();
        at(40);
        await gateWaiting(runner, 7, { note: 'date of birth' });
        expect(activeProblem(await claimHealth())).toBeNull();
      });

      // The popup's Dismiss sets aside only up to the warning its dialog showed.
      it("keeps the warning of a gate tab that first reported after the warning Dismiss was pressed on", async () => {
        const { runner, closesAt } = gateRunner();
        [7, 8].forEach((tabId) => closesAt.set(tabId, Infinity));
        runner.showRunResult = vi.fn(async () => {});
        await report(runner, 7, gateReport);
        await gateWaiting(runner, 7, { since: START, note: 'date of birth' });
        const shownAt = (await claimHealth())?.lastError?.at;
        at(20);
        await gateWaiting(runner, 8, { since: START + 20_000, note: 'age verification' });
        at(30);
        await runner.handleMessage({ target: 'background', action: 'dismissHealthWarning', data: { platform: Platforms.Epic, at: shownAt } }, {} as never);
        expect(activeProblem(await claimHealth())).toBeNull();

        at(35);
        await report(runner, 9, { problem: 'captcha', note: 'Get 0s > captcha 1s' }, 'b');
        at(40);
        await report(runner, 10, { note: 'Get 0s' }, 'c');
        at(60);
        expect(await gateWaiting(runner, 7, { since: START, note: 'date of birth' })).toMatchObject({ isWarningSetAside: true });
        expect(await gateWaiting(runner, 8, { since: START + 20_000, note: 'age verification' })).toMatchObject({ isWarningSetAside: false });

        expect(activeProblem(await claimHealth())).toMatchObject({ problem: 'action', detail: 'age verification' });
      });

      it("forgets a gate tab's first report time once the tab closes", async () => {
        const { runner, closesAt } = gateRunner();
        closesAt.set(7, Infinity);
        await gateWaiting(runner, 7, { since: START });

        await runner.handleTabRemoved(7);

        expect(runner.gateWarningSince.has(7)).toBe(false);
      });

      it('leaves the gate warnings alone when another store is dismissed', async () => {
        const { runner, closesAt } = gateRunner();
        closesAt.set(7, Infinity);
        await gateWaiting(runner, 7, { since: START, note: 'date of birth' });

        await runner.handleMessage({ target: 'background', action: 'dismissHealthWarning', data: { platform: Platforms.Steam } }, {} as never);

        expect(runner.gateWarningsSetAside.has(7)).toBe(false);
      });

      it('records nothing for a report without the time of its first one', async () => {
        const { runner, closesAt } = gateRunner();
        closesAt.set(7, Infinity);
        await recordHealthOk(Platforms.Epic, new Date(START), 'claim');
        at(40);

        await gateWaiting(runner, 7, { note: 'date of birth' });

        expect((await claimHealth())?.lastError).toBeNull();
      });
    });

    // No claim waits for a gate tab's own checkout, so the background watches it: that keeps Chrome's worker up
    // (a restarted one would forget who holds the checkout) and frees the checkout when the tab closes.
    describe("watching a gate tab's checkout", () => {
      const stillOpenLine = 'Epic Games claim store.epicgames.com/en-US/p/a: tab still open after 15 minutes, so the next claim goes on';

      function watchRunner() {
        const gate = gateRunner(undefined, { isScheduled: true });
        delete (gate.runner as { watchGateCheckout?: unknown }).watchGateCheckout;
        return gate;
      }
      const stillOpenLines = async () => (await logTexts()).filter((text) => text === stillOpenLine);

      it('makes an API call at least every 3 s until the tab closes, then frees the checkout and shows the next gate tab', async () => {
        const { runner, apiCalls, closesAt, shown, now, runAll } = watchRunner();
        closesAt.set(7, 2 * MINUTE);
        closesAt.set(8, Infinity);
        await gateWaiting(runner, 7);
        await gateWaiting(runner, 8);

        await askTurn(runner, 7);
        await checkoutStarted(runner, 7);
        await runAll();

        expect(runner.epicCheckoutHolder).toBeNull();
        expect(now()).toBe(2 * MINUTE);
        expect(longestGap(apiCalls)).toBeLessThanOrEqual(3_000);
        expect(runner.lastEpicCheckoutEndedAt).toBe(2 * MINUTE);
        expect(shown).toEqual([7, 8]);
      });

      // After a worker restart while the user was at the gate, nothing remembers the tab met one.
      it('frees the checkout of a tab the worker had not seen at a gate', async () => {
        const { runner, closesAt, runAll } = watchRunner();
        closesAt.set(7, 30_000);

        await askTurn(runner, 7);
        await runAll();

        expect(runner.epicCheckoutHolder).toBeNull();
      });

      it("stops at 15 minutes with the checkout freed, and logs the tab like a run's claim tab", async () => {
        const { runner, closesAt, now, runAll } = watchRunner();
        closesAt.set(7, Infinity);
        await gateWaiting(runner, 7);

        await askTurn(runner, 7);
        await checkoutStarted(runner, 7);
        await runAll();

        expect(await stillOpenLines()).toHaveLength(1);
        expect(now()).toBe(15 * MINUTE);
        expect(runner.epicCheckoutHolder).toBeNull();
        expect(runner.lastEpicCheckoutEndedAt).toBeNull();
      });

      it('starts no second watch when a tab it watches asks for its turn again', async () => {
        const { runner, closesAt, now, runAll } = watchRunner();
        closesAt.set(7, Infinity);

        await askTurn(runner, 7);
        await askTurn(runner, 7);
        await runAll();

        expect(now()).toBe(15 * MINUTE);
        expect(await stillOpenLines()).toHaveLength(1);
      });

      // Past a second gate the tab asks again: that checkout is a new turn, with 15 minutes of its own.
      it('ends the watch when its tab meets a second gate, and watches its next turn for a fresh 15 minutes', async () => {
        const { runner, closesAt, at, runAll } = watchRunner();
        closesAt.set(7, 18 * MINUTE);
        await gateWaiting(runner, 7);
        await askTurn(runner, 7);
        at(5 * MINUTE, async () => {
          await gateWaiting(runner, 7);
          await askTurn(runner, 7);
          await checkoutStarted(runner, 7);
        });
        let holderAt16Minutes: unknown;
        at(16 * MINUTE, () => { holderAt16Minutes = runner.epicCheckoutHolder; });

        await runAll();

        expect(holderAt16Minutes).toBe(7);
        expect(runner.epicCheckoutHolder).toBeNull();
        expect(runner.lastEpicCheckoutEndedAt).toBe(18 * MINUTE);
        expect(await stillOpenLines()).toHaveLength(0);
      });

      it("holds a run's next Epic game while a gate tab's watched checkout goes on, and spaces it 15 s from the close", async () => {
        const { runner, opened, closesAt, runAll } = watchRunner();
        closesAt.set(7, MINUTE);
        await gateWaiting(runner, 7);
        await askTurn(runner, 7);
        await checkoutStarted(runner, 7);

        await Promise.all([runner.claimGames([epicGame('b')]), runAll()]);

        expect(opened.map((tab) => tab.at)).toEqual([MINUTE + 15_000]);
      });
    });
  });

  // #183: Epic's claims can take many minutes, and the other stores no longer wait for them.
  describe("Epic's track beside the other stores", () => {
    const steamGame = (id: string) =>
      ({ title: id, platform: Platforms.Steam, link: `https://store.steampowered.com/app/${id}/`, img: '' });
    const storeOf = (url: string) => (isOnHost(url, 'store.epicgames.com') ? 'Epic' : 'Steam');

    // Each store's listing stubbed: it lists `afterMs` into the run (on the virtual clock) and claims `games`.
    function tracksRunner(...args: Parameters<typeof pacedRunner>) {
      const paced = pacedRunner(...args);
      const { runner, now, runAll } = paced;
      const listedAt: Record<string, number> = {};
      const listing = (store: string, games: object[], afterMs = 0) =>
        async function (this: typeof background, shouldClaim: boolean) {
          if (afterMs > 0) await this.wait(afterMs);
          listedAt[store] = now();
          if (shouldClaim) await this.claimGames(games as never);
        };
      runner.getEpicGamesList = listing('Epic', []);
      runner.getSteamGamesList = listing('Steam', []);
      runner.checkGog = async () => {};
      runner.checkIndieGalaWheel = async () => {};
      runner.getIndieGalaGamesList = async () => {};
      runner.checkPrimeGaming = async () => {};
      const runToEnd = async () => {
        let endedAt = -1;
        await Promise.all([
          runner.getFreeGamesList(true, undefined, 'Claim now').then(() => { endedAt = now(); }),
          runAll(),
        ]);
        return endedAt;
      };
      // What the popup's header reads as each claim tab opens.
      const progressAtTabs: { at: number; store: string; progress: unknown }[] = [];
      const open = runner.openTabAndSendActionToContent;
      runner.openTabAndSendActionToContent = async (url: string) => {
        progressAtTabs.push({ at: now(), store: storeOf(url), progress: await getStorageItem(CLAIM_PROGRESS_KEY) });
        return open(url);
      };
      return { ...paced, listing, listedAt, runToEnd, progressAtTabs };
    }
    const runLine = async () => (await logTexts()).filter((text) => text.startsWith('run (')).at(-1);

    it("lists and claims Steam's games in the first minute while a captcha holds an Epic claim tab for 10 minutes, and ends the run once that tab closes", async () => {
      const { runner, opened, listing, listedAt, runToEnd } = tracksRunner(
        (url) => (isOnHost(url, 'store.epicgames.com') ? 10 * MINUTE : MINUTE), undefined, { isScheduled: true },
      );
      runner.getEpicGamesList = listing('Epic', [epicGame('a')]);
      runner.getSteamGamesList = listing('Steam', [steamGame('1')]);

      const endedAt = await runToEnd();

      expect(listedAt.Steam).toBeLessThan(MINUTE);
      const tabTimes = (store: string) => opened.filter((tab) => storeOf(tab.url) === store).map((tab) => tab.at);
      expect(tabTimes('Steam')).toEqual([0]);
      expect(tabTimes('Epic')).toEqual([0]);
      expect(endedAt).toBeGreaterThanOrEqual(10 * MINUTE);
      expect(await runLine()).toBe('run (Claim now): Epic Games OK, Steam OK; 2 claim tabs');
    });

    it("lists Epic first in the run's log line though the other stores finished first", async () => {
      const { runner, listing, runToEnd } = tracksRunner(undefined, undefined, { isScheduled: true });
      await setStorageItem('gogCheck', true);
      runner.getEpicGamesList = listing('Epic', [], MINUTE);
      runner.checkGog = async function (this: typeof background) { await this.recordStoreOk(Platforms.GOG); };
      runner.checkPrimeGaming = async function (this: typeof background) {
        await this.recordStoreFailure(Platforms.PrimeGaming, new NetworkError('Failed to fetch'));
      };

      await runToEnd();

      expect(await runLine()).toBe('run (Claim now): Epic Games OK, Steam OK, GOG OK, Prime Gaming network');
    });

    it("keeps Epic's count in the header while Steam's claims open their tabs and end", async () => {
      const { runner, at, listing, runToEnd, progressAtTabs } = tracksRunner(
        (url) => (isOnHost(url, 'store.epicgames.com') ? 20_000 : MINUTE), undefined, { isScheduled: true },
      );
      runner.getEpicGamesList = listing('Epic', [epicGame('a'), epicGame('b'), epicGame('c')]);
      runner.getSteamGamesList = listing('Steam', [steamGame('1'), steamGame('2')], 40_000);
      let afterSteam: unknown = 'unread';
      at(50_000, async () => { afterSteam = await getStorageItem(CLAIM_PROGRESS_KEY); });

      await runToEnd();

      expect(progressAtTabs).toEqual([
        { at: 0, store: 'Epic', progress: { current: 1, total: 3 } },
        { at: 36_000, store: 'Epic', progress: { current: 2, total: 3 } },
        { at: 40_000, store: 'Steam', progress: { current: 2, total: 3 } },
        { at: 43_000, store: 'Steam', progress: { current: 2, total: 3 } },
        { at: 72_000, store: 'Epic', progress: { current: 3, total: 3 } },
      ]);
      expect(afterSteam).toEqual({ current: 2, total: 3 });
      expect(await getStorageItem(CLAIM_PROGRESS_KEY)).toBeNull();
    });

    it("shows Steam's count while Epic isn't claiming, gives way to Epic's, and shows it again once Epic's claims end", async () => {
      const { runner, listing, runToEnd, progressAtTabs } = tracksRunner(() => 1_000, () => false, { isScheduled: true });
      runner.getEpicGamesList = listing('Epic', [epicGame('a'), epicGame('b')], 1_000);
      runner.getSteamGamesList = listing('Steam', ['1', '2', '3', '4', '5'].map(steamGame));

      await runToEnd();

      expect(progressAtTabs).toEqual([
        { at: 0, store: 'Steam', progress: { current: 1, total: 5 } },
        { at: 1_000, store: 'Epic', progress: { current: 1, total: 2 } },
        { at: 3_000, store: 'Steam', progress: { current: 1, total: 2 } },
        { at: 6_000, store: 'Steam', progress: { current: 1, total: 2 } },
        { at: 7_000, store: 'Epic', progress: { current: 2, total: 2 } },
        { at: 9_000, store: 'Steam', progress: { current: 2, total: 2 } },
        { at: 12_000, store: 'Steam', progress: { current: 5, total: 5 } },
      ]);
      expect(await getStorageItem(CLAIM_PROGRESS_KEY)).toBeNull();
    });

    // One game has no count to show ("Claiming…"), so it takes the line from no one.
    it("shows Steam's count while the tab of Epic's one game is open", async () => {
      const { runner, at, listing, runToEnd, progressAtTabs } = tracksRunner(() => MINUTE, undefined, { isScheduled: true });
      runner.getEpicGamesList = listing('Epic', [epicGame('a')], 1_000);
      runner.getSteamGamesList = listing('Steam', ['1', '2', '3'].map(steamGame));
      let whileEpicOpen: unknown = 'unread';
      at(5_000, async () => { whileEpicOpen = await getStorageItem(CLAIM_PROGRESS_KEY); });

      await runToEnd();

      expect(progressAtTabs).toEqual([
        { at: 0, store: 'Steam', progress: { current: 1, total: 3 } },
        { at: 1_000, store: 'Epic', progress: { current: 1, total: 3 } },
        { at: 3_000, store: 'Steam', progress: { current: 2, total: 3 } },
        { at: 6_000, store: 'Steam', progress: { current: 3, total: 3 } },
      ]);
      expect(whileEpicOpen).toEqual({ current: 2, total: 3 });
      expect(await getStorageItem(CLAIM_PROGRESS_KEY)).toBeNull();
    });

    it("writes no count for Epic's one game that comes first, and shows Steam's while its tab is open", async () => {
      const { runner, at, listing, runToEnd, progressAtTabs } = tracksRunner(() => MINUTE, undefined, { isScheduled: true });
      runner.getEpicGamesList = listing('Epic', [epicGame('a')]);
      runner.getSteamGamesList = listing('Steam', ['1', '2', '3'].map(steamGame), 1_000);
      let whileEpicOpen: unknown = 'unread';
      at(5_000, async () => { whileEpicOpen = await getStorageItem(CLAIM_PROGRESS_KEY); });

      await runToEnd();

      expect(progressAtTabs).toEqual([
        { at: 0, store: 'Epic', progress: null },
        { at: 1_000, store: 'Steam', progress: { current: 1, total: 3 } },
        { at: 4_000, store: 'Steam', progress: { current: 2, total: 3 } },
        { at: 7_000, store: 'Steam', progress: { current: 3, total: 3 } },
      ]);
      expect(whileEpicOpen).toEqual({ current: 2, total: 3 });
      expect(await getStorageItem(CLAIM_PROGRESS_KEY)).toBeNull();
    });

    // A store's own failure is recorded by runStoreCheck; this is a throw past it.
    it.each([
      ["the other stores' track", Platforms.Steam, 'other stores track', Platforms.Epic, epicGame('a')],
      ["Epic's track", Platforms.Epic, 'Epic track', Platforms.Steam, steamGame('1')],
    ])('goes on with the other track when %s throws, and logs the error', async (_, failing, track, other, otherGame) => {
      const { runner, opened, listing, runToEnd } = tracksRunner(undefined, undefined, { isScheduled: true });
      const listings = { [Platforms.Epic]: 'getEpicGamesList', [Platforms.Steam]: 'getSteamGamesList' } as Record<Platforms, string>;
      runner[listings[other]] = listing(other, [otherGame], MINUTE);
      const runStoreCheck = runner.runStoreCheck;
      runner.runStoreCheck = async function (this: typeof background, platform: Platforms, ...rest: unknown[]) {
        if (platform === failing) throw new Error(`${platform} broke`);
        return runStoreCheck.call(this, platform, ...rest);
      };

      await runToEnd();

      expect(opened.map((tab) => ({ url: tab.url, at: tab.at }))).toEqual([
        { url: expect.stringContaining(new URL(otherGame.link).pathname), at: MINUTE },
      ]);
      expect((await logTexts()).some((text) => text.startsWith(`error in ${track}: Error: ${failing} broke`))).toBe(true);
      expect(await runLine()).toBe(`run (Claim now): ${other} OK; 1 claim tab`);
    });
  });
});

// Epic's store search and mobile store, each answering by URL next to the
// curated feed.
type EpicAnswer = (url: string) => Response | Promise<Response>;

function saleElement(slug: string, title = slug) {
  return {
    title,
    description: 'from the store search',
    offerType: 'BASE_GAME',
    catalogNs: { mappings: [{ pageSlug: slug }] },
    price: { totalPrice: { discountPrice: 0, originalPrice: 449 } },
    promotions: {
      promotionalOffers: [{ promotionalOffers: [{ startDate: '2026-11-17T10:00:00Z', endDate: '2026-12-02T10:00:00Z' }] }],
    },
  };
}

const salesAnswer = (...slugs: string[]): EpicAnswer => () =>
  new Response(JSON.stringify({ data: { Catalog: { searchStore: { elements: slugs.map((slug) => saleElement(slug)) } } } }));

// Each slug with the countries its offer isn't sold in.
const blockedSalesAnswer = (blacklists: Record<string, string[]>): EpicAnswer => () =>
  new Response(JSON.stringify({ data: { Catalog: { searchStore: {
    elements: Object.entries(blacklists).map(([slug, countriesBlacklist]) => ({ ...saleElement(slug), countriesBlacklist })),
  } } } }));

// Each platform's copy has its own slug, e.g. a-tiny-sticker-tale-android-7c58b7.
const mobileAnswer: EpicAnswer = (url) => new Response(JSON.stringify({
  data: [{
    type: 'freeGame',
    offers: [{
      content: {
        title: 'A Tiny Sticker Tale',
        mapping: { slug: `a-tiny-sticker-tale-${new URL(url).searchParams.get('platform')}` },
        media: {},
        purchase: [{ purchaseType: 'Claim', purchaseStateEffectiveDate: '2026-11-30T12:03:00Z' }],
      },
    }],
  }],
}));

// `country`: what Epic's edge names on the store's front page (x-egs-edge-ip-country).
function epicSources(answers: { curated: EpicAnswer; sales?: EpicAnswer; mobile?: EpicAnswer; country?: string }) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === 'https://store.epicgames.com/') {
      return new Response(null, { headers: answers.country ? { 'x-egs-edge-ip-country': answers.country } : {} });
    }
    if (url.startsWith('https://store.epicgames.com/graphql')) return (answers.sales ?? salesAnswer())(url);
    if (url.startsWith('https://egs-platform-service.store.epicgames.com/')) return (answers.mobile ?? mobileAnswer)(url);
    return answers.curated(url);
  });
}

const curatedAnswer = (...slugs: string[]): EpicAnswer => () => epicPromotions(...slugs)();
const requestedHosts = (fetchMock: ReturnType<typeof epicSources>) =>
  fetchMock.mock.calls.map(([input]) => new URL(String(input)).host);

describe('Epic sales and mobile giveaways', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.spyOn(fakeBrowser.action, 'setBadgeText').mockResolvedValue(undefined as never);
    vi.spyOn(fakeBrowser.action, 'setBadgeBackgroundColor').mockResolvedValue(undefined as never);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function epicRunner() {
    const runner = Object.create(background);
    runner.fetchStore = (input: RequestInfo | URL, init?: RequestInit) => fetchWithRetry(input, init, []);
    const claimed = recordClaimBatches(runner);
    runner.openEpicProductKeys = async () => new Set();
    // Every other store out of the way, for runFreeGamesChecks.
    runner.getSteamGamesList = async () => {};
    runner.checkGog = async () => {};
    runner.checkIndieGalaWheel = async () => {};
    runner.getIndieGalaGamesList = async () => {};
    runner.checkPrimeGaming = async () => {};
    return { runner, claimed };
  }

  const listedLinks = async () => (await getStorageItem<{ link: string }[]>('epicGames'))?.map((g) => g.link);
  const setBothMobileSwitches = async (isOn: boolean) => {
    await setStorageItem('epicAndroidCheck', isOn);
    await setStorageItem('epicIosCheck', isOn);
  };
  const epicProblem = async () => activeProblem(await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.Epic]));

  // A publisher's -100% sale never shows up in the curated feed.
  it('lists and claims a game on a -100% sale after the curated ones', async () => {
    vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer('bread-and-fred-1db362'), sales: salesAnswer('contractor-1b1b57') }));
    const { runner, claimed } = epicRunner();

    await runner.getEpicGamesList(true);

    const expected = [epicLink('bread-and-fred-1db362'), epicLink('contractor-1b1b57')];
    expect(await listedLinks()).toEqual(expected);
    expect(claimed).toEqual([expected]);
  });

  // #153: publishers block some sales by country, and Epic's region gate stops their claim tab.
  describe("a sale Epic's list blocks in the visitor's country", () => {
    const sales = blockedSalesAnswer({ 'pinlody-midnight-gold-0befd9': ['BR', 'DE'], 'contractor-1b1b57': ['KR'] });

    it('is listed as not available, and gets no claim tab', async () => {
      vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer('bread-and-fred-1db362'), sales, country: 'BR' }));
      const { runner, claimed } = epicRunner();

      await runner.getEpicGamesList(true, true);

      const listed = await getStorageItem<{ link: string; unavailable?: boolean }[]>('epicGames');
      expect(listed?.map((game) => [game.link, game.unavailable])).toEqual([
        [epicLink('bread-and-fred-1db362'), undefined],
        [epicLink('pinlody-midnight-gold-0befd9'), true],
        [epicLink('contractor-1b1b57'), undefined],
      ]);
      expect(claimed).toEqual([[epicLink('bread-and-fred-1db362'), epicLink('contractor-1b1b57')]]);
    });

    it('marks the curated entry of a game both list', async () => {
      vi.stubGlobal('fetch', epicSources({
        curated: curatedAnswer('bread-and-fred-1db362'),
        sales: blockedSalesAnswer({ 'bread-and-fred-1db362': ['RU'] }),
        country: 'RU',
      }));
      const { runner, claimed } = epicRunner();

      await runner.getEpicGamesList(true);

      const listed = await getStorageItem<{ description?: string; unavailable?: boolean }[]>('epicGames');
      expect(listed).toHaveLength(1);
      expect(listed?.[0].description).not.toBe('from the store search');
      expect(listed?.[0].unavailable).toBe(true);
      expect(claimed).toEqual([]);
    });

    it('says so in the activity log, once a day', async () => {
      vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer('bread-and-fred-1db362'), sales, country: 'DE' }));
      const { runner } = epicRunner();

      await runner.getEpicGamesList(true);
      await runner.getEpicGamesList(true);

      const notes = (await readActivityLog()).filter((entry) => entry.text.includes('not sold in this region'));
      expect(notes.map((entry) => entry.text)).toEqual([
        'Epic Games: not sold in this region by Epic\'s list, so no claim tab opened: store.epicgames.com/en-US/p/pinlody-midnight-gold-0befd9',
      ]);
    });

    it('is claimed like any other where the list allows it', async () => {
      vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer('bread-and-fred-1db362'), sales, country: 'SI' }));
      const { runner, claimed } = epicRunner();

      await runner.getEpicGamesList(true);

      expect(claimed[0]).toContain(epicLink('pinlody-midnight-gold-0befd9'));
    });

    it('is claimed like any other when the country is not known', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer('bread-and-fred-1db362'), sales }));
      const { runner, claimed } = epicRunner();

      await runner.getEpicGamesList(true);

      expect(claimed[0]).toContain(epicLink('pinlody-midnight-gold-0befd9'));
    });
  });

  it('keeps the curated entry of a game both list', async () => {
    vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer('bread-and-fred-1db362'), sales: salesAnswer('bread-and-fred-1db362') }));
    const { runner } = epicRunner();

    await runner.getEpicGamesList(true);

    const listed = await getStorageItem<{ link: string; description?: string }[]>('epicGames');
    expect(listed).toHaveLength(1);
    expect(listed?.[0].description).not.toBe('from the store search');
  });

  it('still lists and claims the curated games when the sales search fails, and reports it', async () => {
    vi.stubGlobal('fetch', epicSources({
      curated: curatedAnswer('bread-and-fred-1db362'),
      sales: () => new Response('{"errors":[{"message":"Cannot query field"}]}', { status: 400 }),
    }));
    const { runner, claimed } = epicRunner();

    await runner.runFreeGamesChecks();

    expect(await listedLinks()).toEqual([epicLink('bread-and-fred-1db362')]);
    expect(claimed).toEqual([[epicLink('bread-and-fred-1db362')]]);
    expect((await epicProblem())?.problem).toBe('changed');
  });

  it('reports a sales search that could not reach the store as unreachable', async () => {
    vi.stubGlobal('fetch', epicSources({
      curated: curatedAnswer('bread-and-fred-1db362'),
      sales: () => { throw new TypeError('Failed to fetch'); },
    }));
    const { runner } = epicRunner();

    await runner.runFreeGamesChecks();

    expect((await epicProblem())?.problem).toBe('network');
  });

  // Their games aren't listed this run, but they're no less claimed: a
  // forgotten record would reopen a claim tab once the source is back.
  it('keeps the claim records of games a failed source could not list', async () => {
    const contractor = epicLink('contractor-1b1b57');
    await setStorageItem('epicClaimed', ['p/contractor-1b1b57']);
    await setStorageItem('epicClaimAttempts', { [contractor]: new Date().toISOString() });
    vi.stubGlobal('fetch', epicSources({
      curated: curatedAnswer('bread-and-fred-1db362'),
      sales: () => new Response('', { status: 400 }),
    }));
    const { runner } = epicRunner();

    await expect(runner.getEpicGamesList(true)).rejects.toBeInstanceOf(StoreChangedError);

    expect(await getStorageItem('epicClaimed')).toEqual(['p/contractor-1b1b57']);
    expect(Object.keys((await getStorageItem<Record<string, string>>('epicClaimAttempts')) ?? {}))
        .toEqual(expect.arrayContaining([contractor, epicLink('bread-and-fred-1db362')]));
  });

  it('searches no sales once that switch is off', async () => {
    await setStorageItem('epicSalesCheck', false);
    const fetchMock = epicSources({ curated: curatedAnswer('bread-and-fred-1db362'), sales: salesAnswer('contractor-1b1b57') });
    vi.stubGlobal('fetch', fetchMock);
    const { runner } = epicRunner();

    await runner.getEpicGamesList(true);

    expect(requestedHosts(fetchMock)).not.toContain('store.epicgames.com');
    expect(await listedLinks()).toEqual([epicLink('bread-and-fred-1db362')]);
  });

  // Firefox, until the user grants store.epicgames.com from the popup.
  it('searches no sales without access to the store', async () => {
    const fetchMock = epicSources({ curated: curatedAnswer('bread-and-fred-1db362'), sales: salesAnswer('contractor-1b1b57') });
    vi.stubGlobal('fetch', fetchMock);
    const { runner } = epicRunner();
    withAccess(runner, []);

    await runner.getEpicGamesList(true);

    expect(requestedHosts(fetchMock)).not.toContain('store.epicgames.com');
  });

  it('asks neither extra source while Epic is off', async () => {
    await setBothMobileSwitches(true);
    const fetchMock = epicSources({ curated: curatedAnswer('bread-and-fred-1db362') });
    vi.stubGlobal('fetch', fetchMock);
    const { runner } = epicRunner();

    await runner.getEpicGamesList(false);

    expect(requestedHosts(fetchMock)).toEqual(['store-site-backend-static-ipv4.ak.epicgames.com']);
  });

  it('checks no mobile store until the user switches it on', async () => {
    const fetchMock = epicSources({ curated: curatedAnswer('bread-and-fred-1db362') });
    vi.stubGlobal('fetch', fetchMock);
    const { runner } = epicRunner();

    await runner.getEpicGamesList(true);

    expect(requestedHosts(fetchMock)).not.toContain('egs-platform-service.store.epicgames.com');
  });

  it("lists and claims Epic's mobile giveaways once switched on, one per platform", async () => {
    await setBothMobileSwitches(true);
    vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer('bread-and-fred-1db362') }));
    const { runner, claimed } = epicRunner();

    await runner.getEpicGamesList(true);

    const listed = await getStorageItem<{ title: string; link: string }[]>('epicGames');
    expect(listed?.map((g) => g.title)).toEqual([
      'bread-and-fred-1db362', 'A Tiny Sticker Tale (Android)', 'A Tiny Sticker Tale (iOS)',
    ]);
    expect(claimed[0]).toEqual(expect.arrayContaining([
      epicLink('a-tiny-sticker-tale-android'), epicLink('a-tiny-sticker-tale-ios'),
    ]));
  });

  // Most people own only one kind of phone.
  it('asks only the mobile store of the platform switched on', async () => {
    await setStorageItem('epicAndroidCheck', true);
    const fetchMock = epicSources({ curated: curatedAnswer('bread-and-fred-1db362') });
    vi.stubGlobal('fetch', fetchMock);
    const { runner } = epicRunner();

    await runner.getEpicGamesList(true);

    const mobileRequests = fetchMock.mock.calls.map(([input]) => String(input)).filter((url) => url.includes('egs-platform-service'));
    expect(mobileRequests.map((url) => new URL(url).searchParams.get('platform'))).toEqual(['android']);
    expect((await getStorageItem<{ title: string }[]>('epicGames'))?.map((g) => g.title))
        .toEqual(['bread-and-fred-1db362', 'A Tiny Sticker Tale (Android)']);
  });

  it('checks no mobile store without its access, even switched on', async () => {
    await setBothMobileSwitches(true);
    const fetchMock = epicSources({ curated: curatedAnswer('bread-and-fred-1db362') });
    vi.stubGlobal('fetch', fetchMock);
    const { runner } = epicRunner();
    withAccess(runner, ['epicStore']);

    await runner.getEpicGamesList(true);

    expect(requestedHosts(fetchMock)).not.toContain('egs-platform-service.store.epicgames.com');
  });

  // A worker stopped while an extra source is slow must still leave this
  // week's curated games listed.
  it('stores the curated list before the extra sources answer', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    vi.stubGlobal('fetch', epicSources({
      curated: curatedAnswer('bread-and-fred-1db362'),
      sales: async (url) => { await gate; return salesAnswer('contractor-1b1b57')(url); },
    }));
    const { runner, claimed } = epicRunner();

    const listing = runner.getEpicGamesList(true);
    await vi.waitFor(async () => expect(await listedLinks()).toEqual([epicLink('bread-and-fred-1db362')]));
    release();
    await listing;

    expect(await listedLinks()).toEqual([epicLink('bread-and-fred-1db362'), epicLink('contractor-1b1b57')]);
    expect(claimed).toEqual([[epicLink('bread-and-fred-1db362'), epicLink('contractor-1b1b57')]]);
  });

  it('gives up on an extra source that never answers, and still claims the curated games', async () => {
    vi.stubGlobal('fetch', epicSources({
      curated: curatedAnswer('bread-and-fred-1db362'),
      sales: () => new Promise<Response>(() => {}),
    }));
    const { runner, claimed } = epicRunner();
    runner.epicExtraTimeoutMs = 30;

    await runner.runFreeGamesChecks();

    expect(claimed).toEqual([[epicLink('bread-and-fred-1db362')]]);
    expect((await epicProblem())?.problem).toBe('network');
    expect(activeProblem(await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.Epic]))?.detail)
        .toMatch(/^Epic's store search: /);
  });

  // Epic sells iOS games in the EU only: its iOS store is the likelier to fail.
  it("still lists and claims Android's giveaways when the iOS store fails, and reports it", async () => {
    await setBothMobileSwitches(true);
    vi.stubGlobal('fetch', epicSources({
      curated: curatedAnswer('bread-and-fred-1db362'),
      mobile: (url) => url.includes('platform=ios') ? new Response('', { status: 400 }) : mobileAnswer(url),
    }));
    const { runner, claimed } = epicRunner();

    await runner.runFreeGamesChecks();

    expect(await listedLinks()).toEqual([epicLink('bread-and-fred-1db362'), epicLink('a-tiny-sticker-tale-android')]);
    expect(claimed).toEqual([[epicLink('bread-and-fred-1db362'), epicLink('a-tiny-sticker-tale-android')]]);
    expect(activeProblem(await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.Epic]))?.detail)
        .toBe("Epic's iOS store answered 400");
  });

  it('still lists the sales when the mobile store fails, and reports it', async () => {
    await setBothMobileSwitches(true);
    vi.stubGlobal('fetch', epicSources({
      curated: curatedAnswer('bread-and-fred-1db362'),
      sales: salesAnswer('contractor-1b1b57'),
      mobile: () => new Response('{"data":{}}'),
    }));
    const { runner } = epicRunner();

    await runner.runFreeGamesChecks();

    expect(await listedLinks()).toEqual([epicLink('bread-and-fred-1db362'), epicLink('contractor-1b1b57')]);
    expect((await epicProblem())?.problem).toBe('changed');
  });
});

// A claim tab's warning clears when a later claim tab reports OK, but with every
// listed game claimed no tab ever opens, so the warning would stay.
describe('a claim warning nothing is left to act on', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.spyOn(fakeBrowser.action, 'setBadgeText').mockResolvedValue(undefined as never);
    vi.spyOn(fakeBrowser.action, 'setBadgeBackgroundColor').mockResolvedValue(undefined as never);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // Three games, each claimed OK.
  const WEEK = ['julai-03ca17', 'strange-antiquities-e37660', 'next-game-c139be'];
  const CLEARED_LOG = 'Epic Games: every listed game is claimed or not available here, and no claim tab is open, so the claim warning (unfinished) is cleared';

  function settledRunner(openKeys: string[] = []) {
    const runner = Object.create(background);
    runner.fetchStore = (input: RequestInfo | URL, init?: RequestInit) => fetchWithRetry(input, init, []);
    const claimed: string[][] = [];
    runner.claimGames = async (games: { link: string }[]) => { claimed.push(games.map((g) => g.link)); };
    runner.openEpicProductKeys = async () => new Set(openKeys);
    runner.getSteamGamesList = async () => {};
    runner.checkGog = async () => {};
    runner.checkIndieGalaWheel = async () => {};
    runner.getIndieGalaGamesList = async () => {};
    runner.checkPrimeGaming = async () => {};
    return { runner, claimed };
  }

  const claimProblem = async () => activeProblem(await getStorageItem<PlatformHealth>(healthKey(Platforms.Epic, 'claim')));
  const logTexts = async () => (await readActivityLog()).map((entry) => entry.text);

  // An Android game's tab ended "unfinished" after its captcha, a minute ago.
  async function leaveUnfinishedClaim() {
    await recordHealthError(Platforms.Epic, 'unfinished',
        { key: 'healthEpicCheckoutUnfinished', note: 'Get 0s > captcha 12s > captcha passed 22s; 60s in all' },
        new Date(Date.now() - 60_000), 'claim');
  }

  async function claimWholeWeek() {
    vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer(...WEEK) }));
    await setStorageItem('epicClaimed', WEEK.map((slug) => `p/${slug}`));
  }

  it('clears it on "Try again" once every listed game is claimed and no claim tab is open', async () => {
    await claimWholeWeek();
    await leaveUnfinishedClaim();
    const { runner, claimed } = settledRunner();

    await runner.handleMessage({ target: 'background', action: 'retryEpicClaim' });

    expect(claimed).toEqual([]);
    expect(await claimProblem()).toBeNull();
    expect(await logTexts()).toContain(CLEARED_LOG);
  });

  // Epic's region gate on two of the week's games; nothing will claim them.
  it('clears it once every listed game is claimed or not available in the region', async () => {
    vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer(...WEEK) }));
    await setStorageItem('epicClaimed', ['p/julai-03ca17']);
    await setStorageItem('epicUnavailable', ['p/strange-antiquities-e37660', 'p/next-game-c139be']);
    await leaveUnfinishedClaim();
    const { runner, claimed } = settledRunner();

    await runner.getEpicGamesList(true);

    expect(claimed).toEqual([]);
    expect(await claimProblem()).toBeNull();
    expect(await logTexts()).toContain(CLEARED_LOG);
  });

  it('clears it on a scheduled run too', async () => {
    await claimWholeWeek();
    await leaveUnfinishedClaim();
    const { runner } = settledRunner();

    await runner.getEpicGamesList(true);

    expect(await claimProblem()).toBeNull();
  });

  // Nothing is left to claim, signed in or not.
  it('clears it while Epic is recorded signed out', async () => {
    await claimWholeWeek();
    await leaveUnfinishedClaim();
    await setStorageItem('epicLoggedIn', false);
    const { runner } = settledRunner();

    await runner.getEpicGamesList(true);

    expect(await claimProblem()).toBeNull();
  });

  // The priced game is settled the moment its tab reports, so this warning would go on the next run, unseen.
  it('keeps a "not free" warning', async () => {
    vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer(...WEEK) }));
    await setStorageItem('epicClaimed', ['p/julai-03ca17', 'p/strange-antiquities-e37660']);
    await setStorageItem('epicUnavailable', ['p/next-game-c139be']);
    await recordHealthError(Platforms.Epic, 'notFree', { key: 'healthEpicNotFree', note: 'Get 0s > total MX$129.99 4s; 4s in all' },
        new Date(Date.now() - 60_000), 'claim');
    const { runner } = settledRunner();

    await runner.getEpicGamesList(true);

    expect((await claimProblem())?.problem).toBe('notFree');
  });

  // A captcha may be waiting there, even for a game no longer listed.
  it('keeps it while an Epic claim tab is open', async () => {
    await claimWholeWeek();
    await leaveUnfinishedClaim();
    const { runner } = settledRunner(['p/hidden-around-the-world-android-11f5f3']);

    await runner.getEpicGamesList(true, true);

    expect((await claimProblem())?.problem).toBe('unfinished');
    expect(await logTexts()).not.toContain(CLEARED_LOG);
  });

  // Its "Try again" still has a game to claim, even one waiting for its daily retry.
  it('keeps it while a listed game is unclaimed', async () => {
    vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer(...WEEK) }));
    await setStorageItem('epicClaimed', ['p/julai-03ca17', 'p/strange-antiquities-e37660']);
    await setStorageItem('epicClaimAttempts', { [epicLink('next-game-c139be')]: new Date().toISOString() });
    await leaveUnfinishedClaim();
    const { runner, claimed } = settledRunner();

    await runner.getEpicGamesList(true);

    expect(claimed).toEqual([]);
    expect((await claimProblem())?.problem).toBe('unfinished');
  });

  // Its games aren't listed this run, and may well be unclaimed.
  it('keeps it when a source failed this run', async () => {
    vi.stubGlobal('fetch', epicSources({
      curated: curatedAnswer(...WEEK),
      sales: () => new Response('', { status: 400 }),
    }));
    await setStorageItem('epicClaimed', WEEK.map((slug) => `p/${slug}`));
    await leaveUnfinishedClaim();
    const { runner } = settledRunner();

    await expect(runner.getEpicGamesList(true)).rejects.toBeInstanceOf(StoreChangedError);

    expect((await claimProblem())?.problem).toBe('unfinished');
  });

  // Every run would otherwise add a line to the 30-entry activity log.
  it('records and logs nothing when there is no warning', async () => {
    await claimWholeWeek();
    const { runner } = settledRunner();

    await runner.getEpicGamesList(true);

    expect(await getStorageItem(healthKey(Platforms.Epic, 'claim'))).toBeNull();
    expect(await logTexts()).toEqual([]);
  });
});

// The captcha warning's "Try again".
describe('retryEpicClaim', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.spyOn(fakeBrowser.action, 'setBadgeText').mockResolvedValue(undefined as never);
    vi.spyOn(fakeBrowser.action, 'setBadgeBackgroundColor').mockResolvedValue(undefined as never);
  });

  function retryRunner() {
    const runner = Object.create(background);
    const calls: string[] = [];
    const isClaimingDuring: unknown[] = [];
    runner.getEpicGamesList = async (shouldClaim: boolean, force: boolean) => {
      isClaimingDuring.push(await getStorageItem('isClaiming'));
      calls.push(`epic:${shouldClaim}:${force}`);
    };
    runner.getSteamGamesList = async () => { calls.push('steam'); };
    runner.checkGog = async () => { calls.push('gog'); };
    runner.checkIndieGalaWheel = async () => { calls.push('wheel'); };
    runner.getIndieGalaGamesList = async () => { calls.push('indiegala'); };
    runner.checkPrimeGaming = async () => { calls.push('prime'); };
    return { runner, calls, isClaimingDuring };
  }

  // Forced like "Claim now" (past the once-a-day retry limit), for Epic only.
  it("reruns Epic's claim right away, and no other store", async () => {
    const { runner, calls } = retryRunner();

    await runner.handleMessage({ target: 'background', action: 'retryEpicClaim' });

    expect(calls).toEqual(['epic:true:true']);
  });

  it('shows the run in progress like any other', async () => {
    const { runner, isClaimingDuring } = retryRunner();

    await runner.handleMessage({ target: 'background', action: 'retryEpicClaim' });

    expect(isClaimingDuring).toEqual([true]);
    expect(await getStorageItem('isClaiming')).toBe(false);
  });

  it('records how the check went in Epic\'s health', async () => {
    const { runner } = retryRunner();
    runner.getEpicGamesList = async () => { throw new StoreChangedError('no game list'); };

    await runner.handleMessage({ target: 'background', action: 'retryEpicClaim' });

    expect(activeProblem(await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.Epic]))?.problem).toBe('changed');
  });

  it('does nothing while Epic is switched off', async () => {
    await setStorageItem('epicCheck', false);
    const { runner, calls } = retryRunner();

    await runner.handleMessage({ target: 'background', action: 'retryEpicClaim' });

    expect(calls).toEqual([]);
  });
});

// "Claim now" and "Try again" while a run is going: a second run would open
// a second claim tab for every game the first is still claiming.
describe('overlapping runs', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.spyOn(fakeBrowser.action, 'setBadgeText').mockResolvedValue(undefined as never);
    vi.spyOn(fakeBrowser.action, 'setBadgeBackgroundColor').mockResolvedValue(undefined as never);
  });

  // A run held open until release() is called.
  function busyRunner() {
    const runner = Object.create(background);
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const runs: string[] = [];
    runner.runFreeGamesChecks = async () => { runs.push('all'); await gate; };
    runner.getEpicGamesList = async () => { runs.push('epic'); };
    return { runner, runs, release: () => release() };
  }

  it('ignores "Claim now" while a run is in progress', async () => {
    const { runner, runs, release } = busyRunner();
    const first = runner.handleMessage({ target: 'background', action: 'claim' });
    await vi.waitFor(() => expect(runs).toEqual(['all']));

    await runner.handleMessage({ target: 'background', action: 'claim' });
    release();
    await first;

    expect(runs).toEqual(['all']);
  });

  it('ignores "Try again" while a run is in progress', async () => {
    const { runner, runs, release } = busyRunner();
    const first = runner.handleMessage({ target: 'background', action: 'claim' });
    await vi.waitFor(() => expect(runs).toEqual(['all']));

    await runner.handleMessage({ target: 'background', action: 'retryEpicClaim' });
    release();
    await first;

    expect(runs).toEqual(['all']);
  });

  // A double click: the second message arrives before the first run has
  // got as far as starting its checks.
  it('starts one run for two requests a moment apart', async () => {
    const { runner, runs, release } = busyRunner();
    release();

    await Promise.all([
      runner.handleMessage({ target: 'background', action: 'claim' }),
      runner.handleMessage({ target: 'background', action: 'claim' }),
      runner.handleMessage({ target: 'background', action: 'retryEpicClaim' }),
    ]);

    expect(runs).toEqual(['all']);
  });

  // A paced Epic run can take many minutes: the popup's message is answered
  // at once instead of being held open for it.
  it('answers "Claim now" and "Try again" before their run ends', async () => {
    for (const action of ['claim', 'retryEpicClaim']) {
      const runner = Object.create(background);
      runner.isRunInProgress = false;
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => { release = resolve; });
      const runs: string[] = [];
      runner.runFreeGamesChecks = async () => { runs.push('all'); await gate; };
      runner.getEpicGamesList = async () => { runs.push('epic'); await gate; };

      await expect(runner.answerMessage({ target: 'background', action })).resolves.toBeUndefined();
      await vi.waitFor(() => expect(runs).toHaveLength(1));
      expect(runner.isRunInProgress).toBe(true);
      release();
      await vi.waitFor(() => expect(runner.isRunInProgress).toBe(false));
    }
  });

  it('answers a failed "Claim now" run without an error', async () => {
    const runner = Object.create(background);
    runner.isRunInProgress = false;
    runner.runFreeGamesChecks = async () => { throw new Error('boom'); };

    await expect(runner.answerMessage({ target: 'background', action: 'claim' })).resolves.toBeUndefined();
    await vi.waitFor(() => expect(runner.isRunInProgress).toBe(false));
  });

  it('still waits for the answer of any other message', async () => {
    const runner = Object.create(background);
    runner.handleMessage = vi.fn(async () => 'sent');

    await expect(runner.answerMessage({ target: 'background', action: 'steamAddFreeLicense' })).resolves.toBe('sent');
  });

  it('takes "Claim now" again once the run is over', async () => {
    const { runner, runs, release } = busyRunner();
    release();

    await runner.handleMessage({ target: 'background', action: 'claim' });
    await runner.handleMessage({ target: 'background', action: 'retryEpicClaim' });

    expect(runs).toEqual(['all', 'epic']);
  });

  // A second run started there would reset the run's outcomes before its log line.
  it('ignores "Claim now" while a run finishes (its notice, badge and log line), and logs the run that finished', async () => {
    const runner = Object.create(background);
    runner.setBadgeText = async () => {};
    let runs = 0;
    runner.runFreeGamesChecks = async function (this: typeof background) {
      runs++;
      if (runs > 1) return;
      await this.recordStoreOk(Platforms.Epic);
      await this.recordStoreFailure(Platforms.Steam, new NetworkError('Failed to fetch'));
    };
    let isSent = false;
    runner.notifyNewGames = async () => {
      if (isSent) return;
      isSent = true;
      await runner.handleMessage({ target: 'background', action: 'claim' });
    };

    await runner.handleMessage({ target: 'background', action: 'claim' });

    expect(isSent).toBe(true);
    expect(runs).toBe(1);
    expect((await readActivityLog()).map((entry) => entry.text).filter((text) => text.startsWith('run ('))).toEqual([
      'run (Claim now): Epic Games OK, Steam network',
    ]);
    expect(runner.isRunInProgress).toBe(false);
    expect(await getStorageItem('isClaiming')).toBe(false);
  });

  it('ends the run even when a step after its checks throws', async () => {
    const runner = Object.create(background);
    runner.setBadgeText = async () => {};
    runner.runFreeGamesChecks = async () => {};
    runner.scheduleUnlockCheck = async () => { throw new Error('alarms gone'); };

    await expect(runner.getFreeGamesList()).rejects.toThrow('alarms gone');

    expect(runner.isRunInProgress).toBe(false);
    expect(await getStorageItem('isClaiming')).toBe(false);
  });

  // A worker stopped mid-run never cleared the stored flag; a new worker has
  // no run going, whatever storage says.
  it('is not held up by an "in progress" flag a stopped worker left behind', async () => {
    await setStorageItem('isClaiming', true);
    const { runner, runs, release } = busyRunner();
    release();

    await runner.handleMessage({ target: 'background', action: 'retryEpicClaim' });

    expect(runs).toEqual(['epic']);
  });
});

// A run that never ends keeps the popup's buttons disabled, through a browser
// restart too, until the next scheduled run.
describe('a run left unfinished', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is looked for whenever the background starts', async () => {
    const runner = Object.create(background);
    runner.watchErrors = () => {};
    runner.syncContentScripts = async () => {};
    runner.initializeAlarms = async () => {};
    runner.clearUnfinishedRun = vi.fn(async () => {});
    // fake-browser has no permissions events.
    const permissionEvent = { addListener: () => {} };
    vi.spyOn(fakeBrowser.permissions, 'onAdded', 'get').mockReturnValue(permissionEvent as never);
    vi.spyOn(fakeBrowser.permissions, 'onRemoved', 'get').mockReturnValue(permissionEvent as never);

    await runner.main();

    expect(runner.clearUnfinishedRun).toHaveBeenCalledOnce();
  });

  // WXT warns, on Chrome's Errors page, at every worker start whose main() returns a promise.
  it('starts the background synchronously', () => {
    const runner = Object.create(background);
    runner.watchErrors = () => {};
    runner.syncContentScripts = async () => {};
    runner.initializeAlarms = async () => {};
    runner.clearUnfinishedRun = async () => {};
    const permissionEvent = { addListener: () => {} };
    vi.spyOn(fakeBrowser.permissions, 'onAdded', 'get').mockReturnValue(permissionEvent as never);
    vi.spyOn(fakeBrowser.permissions, 'onRemoved', 'get').mockReturnValue(permissionEvent as never);

    expect(runner.main()).toBeUndefined();
  });

  it('logs the alarm setup failing at start as an error', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const runner = Object.create(background);
    runner.watchErrors = () => {};
    runner.syncContentScripts = async () => {};
    runner.initializeAlarms = async () => { throw new Error('alarms unavailable'); };
    runner.clearUnfinishedRun = async () => {};
    const permissionEvent = { addListener: () => {} };
    vi.spyOn(fakeBrowser.permissions, 'onAdded', 'get').mockReturnValue(permissionEvent as never);
    vi.spyOn(fakeBrowser.permissions, 'onRemoved', 'get').mockReturnValue(permissionEvent as never);

    runner.main();
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));

    expect(errors).toHaveBeenCalledWith('initializeAlarms failed:', expect.any(Error));
  });

  // A worker stopped during Epic's order-window wait leaves its end behind; no wait outlives it.
  it("clears Epic's next claim time when the background starts", async () => {
    await setStorageItem(EPIC_NEXT_CLAIM_AT_KEY, Date.now() + 3 * 60_000);
    const runner = Object.create(background);
    runner.watchErrors = () => {};
    runner.syncContentScripts = async () => {};
    runner.initializeAlarms = async () => {};
    runner.clearUnfinishedRun = async () => {};
    const permissionEvent = { addListener: () => {} };
    vi.spyOn(fakeBrowser.permissions, 'onAdded', 'get').mockReturnValue(permissionEvent as never);
    vi.spyOn(fakeBrowser.permissions, 'onRemoved', 'get').mockReturnValue(permissionEvent as never);

    await runner.main();

    await vi.waitFor(async () => expect(await getStorageItem(EPIC_NEXT_CLAIM_AT_KEY)).toBeNull());
  });

  // Closing any tab in the browser starts the worker.
  it("writes nothing for Epic's next claim time when the background starts with none stored", async () => {
    const runner = Object.create(background);
    runner.watchErrors = () => {};
    runner.syncContentScripts = async () => {};
    runner.initializeAlarms = async () => {};
    runner.clearUnfinishedRun = async () => {};
    const permissionEvent = { addListener: () => {} };
    vi.spyOn(fakeBrowser.permissions, 'onAdded', 'get').mockReturnValue(permissionEvent as never);
    vi.spyOn(fakeBrowser.permissions, 'onRemoved', 'get').mockReturnValue(permissionEvent as never);
    const written: unknown[] = [];
    const writes = [
      vi.spyOn(fakeBrowser.storage.local, 'set').mockImplementation((async (items: unknown) => { written.push(items); }) as never),
      vi.spyOn(fakeBrowser.storage.local, 'remove').mockImplementation((async (keys: unknown) => { written.push(keys); }) as never),
    ];
    try {
      await runner.main();
      for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
    } finally {
      writes.forEach((spy) => spy.mockRestore());
    }

    expect(JSON.stringify(written)).not.toContain(EPIC_NEXT_CLAIM_AT_KEY);
  });

  it('is cleared when the background starts, and logged', async () => {
    await setStorageItem('isClaiming', true);
    await setStorageItem(CLAIM_PROGRESS_KEY, { current: 2, total: 5 });
    const runner = Object.create(background);
    vi.mocked(fakeBrowser.action.setBadgeText).mockClear();

    await runner.clearUnfinishedRun();

    expect(await getStorageItem('isClaiming')).toBe(false);
    expect(await getStorageItem(CLAIM_PROGRESS_KEY)).toBeNull();
    expect((await readActivityLog()).map((entry) => entry.text)).toContain('the last run stopped before it ended');
    expect(fakeBrowser.action.setBadgeText).toHaveBeenCalled();
  });

  // The browser restarted 12 s into a claim (Dec 25 2026): the game free for that day waited for a retry that
  // came after it ended.
  it('lets the Epic game whose tab the stop took be tried again', async () => {
    const earlier = 'https://store.epicgames.com/en-US/p/bunnyhop-a179fb';
    const cutShort = 'https://store.epicgames.com/en-US/p/sea-of-stars-c9cf97';
    await setStorageItem('isClaiming', true);
    await setStorageItem('epicClaimAttempts', { [cutShort]: '2026-12-25T09:13:41.215Z', [earlier]: '2026-12-25T08:00:00.000Z' });
    const runner = Object.create(background);
    runner.openEpicProductKeys = async () => new Set();

    await runner.clearUnfinishedRun();

    expect(await getStorageItem('epicClaimAttempts')).toEqual({ [earlier]: '2026-12-25T08:00:00.000Z' });
  });

  // A restarted Firefox brings the claim tab back unloaded: nothing in it finishes the claim.
  it('does not count an unloaded tab as a claim in progress', async () => {
    const url = 'https://store.epicgames.com/en-US/p/sea-of-stars-c9cf97';
    const query = vi.spyOn(fakeBrowser.tabs, 'query');
    const runner = Object.create(background);
    try {
      query.mockResolvedValue([{ url, discarded: true }] as never);
      expect(await runner.openEpicProductKeys()).toEqual(new Set());
      query.mockResolvedValue([{ url, discarded: false }] as never);
      expect(await runner.openEpicProductKeys()).toEqual(new Set(['p/sea-of-stars-c9cf97']));
    } finally {
      query.mockRestore();
    }
  });

  it('keeps the attempt whose tab is still open after the worker stopped', async () => {
    const attempts = { 'https://store.epicgames.com/en-US/p/sea-of-stars-c9cf97': '2026-12-25T09:13:41.215Z' };
    await setStorageItem('isClaiming', true);
    await setStorageItem('epicClaimAttempts', attempts);
    const runner = Object.create(background);
    runner.openEpicProductKeys = async () => new Set(['p/sea-of-stars-c9cf97']);

    await runner.clearUnfinishedRun();

    expect(await getStorageItem('epicClaimAttempts')).toEqual(attempts);
  });

  it('leaves a run this background started alone', async () => {
    await setStorageItem('isClaiming', true);
    const runner = Object.create(background);
    runner.isRunInProgress = true;

    await runner.clearUnfinishedRun();

    expect(await getStorageItem('isClaiming')).toBe(true);
    expect(await readActivityLog()).toEqual([]);
  });

  it('logs nothing when the last run ended', async () => {
    await setStorageItem('isClaiming', false);
    const runner = Object.create(background);

    await runner.clearUnfinishedRun();

    expect(await readActivityLog()).toEqual([]);
  });

  // A request that never settles: only its signal ends it.
  const hangingFetch = (_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
  });

  it('a store request gets a time limit when the caller set none', async () => {
    vi.stubGlobal('fetch', vi.fn(hangingFetch));
    const runner = Object.create(background);
    runner.storeRequestTimeoutMs = 20;

    await expect(runner.fetchStore('https://freebies.indiegala.com/')).rejects.toBeInstanceOf(NetworkError);
  });

  it("a store request keeps the caller's own time limit", async () => {
    const fetchMock = vi.fn(async () => new Response('ok'));
    vi.stubGlobal('fetch', fetchMock);
    const signal = new AbortController().signal;

    await background.fetchStore('https://example.test/', { signal });

    expect((fetchMock.mock.calls[0] as unknown[])[1]).toMatchObject({ signal });
  });

  it('a store that never answers no longer holds the run open', async () => {
    vi.stubGlobal('fetch', vi.fn(hangingFetch));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const runner = Object.create(background);
    runner.storeRequestTimeoutMs = 20;

    await runner.getFreeGamesList(false, () =>
        runner.runStoreCheck(Platforms.IndieGala, true, () => runner.getIndieGalaGamesList(false)));

    expect(await getStorageItem('isClaiming')).toBe(false);
    expect((await getStorageItem<PlatformHealth>(healthKey(Platforms.IndieGala)))?.lastError?.problem).toBe('network');
  });
});

describe('store health', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.spyOn(fakeBrowser.action, 'setBadgeText').mockResolvedValue(undefined as never);
    vi.spyOn(fakeBrowser.action, 'setBadgeBackgroundColor').mockResolvedValue(undefined as never);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // Every other store's check stubbed out, so only the one under test runs.
  function healthRunner() {
    const runner = Object.create(background);
    runner.fetchStore = (input: RequestInfo | URL, init?: RequestInit) => fetchWithRetry(input, init, []);
    runner.getSteamGamesList = async () => {};
    runner.checkGog = async () => {};
    runner.checkIndieGalaWheel = async () => {};
    runner.getIndieGalaGamesList = async () => {};
    runner.checkPrimeGaming = async () => {};
    runner.claimGames = async () => {};
    runner.openEpicProductKeys = async () => new Set();
    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };
    return { runner, opened };
  }

  const epicProblem = async () => activeProblem(await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.Epic]));

  // A tab on the store home page finds nothing: Epic's redesign removed the
  // selectors it would read.
  it('records Epic as unreachable and opens no tab when its API cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    const { runner, opened } = healthRunner();

    await runner.runFreeGamesChecks();

    expect((await epicProblem())?.problem).toBe('network');
    expect(opened).toEqual([]);
  });

  it('records Epic as changed when its API answers without a game list', async () => {
    vi.stubGlobal('fetch', respondWith(200, '{"data":{}}'));
    const { runner } = healthRunner();

    await runner.runFreeGamesChecks();

    expect((await epicProblem())?.problem).toBe('changed');
  });

  it('records a working Epic check, clearing an earlier problem', async () => {
    await recordHealthError(Platforms.Epic, 'network', 'Failed to fetch', new Date(Date.now() - 60_000));
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    const { runner } = healthRunner();

    await runner.runFreeGamesChecks();

    expect(await epicProblem()).toBeNull();
  });

  it('records nothing for a store the user has switched off', async () => {
    await setStorageItem('epicCheck', false);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    const { runner } = healthRunner();

    await runner.runFreeGamesChecks();

    expect(await getStorageItem(HEALTH_KEYS[Platforms.Epic])).toBeNull();
  });

  it('records Steam as changed when its search page has no result list', async () => {
    vi.stubGlobal('fetch', respondWith(200, '<div id="global_actions"></div><p>new layout</p>'));
    const runner = Object.create(background);
    runner.fetchStore = (input: RequestInfo | URL, init?: RequestInit) => fetchWithRetry(input, init, []);

    await expect(runner.getSteamGamesList(true)).rejects.toBeInstanceOf(StoreChangedError);
  });

  it('does not count a signed-out GOG account as a store problem', async () => {
    vi.stubGlobal('fetch', gogRespondWith(401, '{"message":"Unauthorized"}'));
    const runner = Object.create(background);
    runner.fetchStore = (input: RequestInfo | URL, init?: RequestInit) => fetchWithRetry(input, init, []);
    runner.openTabAndSendActionToContent = async () => {};

    await runner.checkGog();

    expect(activeProblem(await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.GOG]))).toBeNull();
  });

  // Chrome lists console.warn and console.error on the extension's Errors page.
  it('logs no error or warning for a signed-out GOG account', async () => {
    vi.stubGlobal('fetch', gogRespondWith(401, '{"message":"Unauthorized"}'));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const runner = Object.create(background);
    runner.fetchStore = (input: RequestInfo | URL, init?: RequestInit) => fetchWithRetry(input, init, []);
    runner.openTabAndSendActionToContent = async () => {};

    await runner.checkGog();

    // Earlier tests' runs may still be logging their own stores here.
    const aboutGog = (calls: unknown[][]) => calls.filter((args) => args.some((arg) => String(arg).includes('GOG')));
    expect(aboutGog(errors.mock.calls)).toEqual([]);
    expect(aboutGog(warnings.mock.calls)).toEqual([]);
  });

  it('still logs a store check that failed as an error', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const runner = Object.create(background);

    await runner.recordStoreFailure(Platforms.Steam, new StoreChangedError('no result list'));

    expect(errors).toHaveBeenCalled();
  });

  it('shows "!" on the toolbar after a run where a store check failed and nothing was claimed', async () => {
    const runner = Object.create(background);
    runner.runFreeGamesChecks = async function (this: typeof background) {
      await this.recordStoreFailure(Platforms.Epic, new StoreChangedError('no game list'));
    };
    const badges: string[] = [];
    runner.setBadgeText = async (text: string) => { badges.push(text); };

    await runner.getFreeGamesList();

    expect(badges.at(-1)).toBe('!');
  });

  // The toolbar's "!" follows the popup's warning: a store that worked within
  // the day before is having a moment.
  describe('the "!" after a run where a store could not be reached', () => {
    const HOUR_MS = 60 * 60 * 1000;

    async function badgeAfterRun(failure: unknown) {
      const runner = Object.create(background);
      runner.runFreeGamesChecks = async function (this: typeof background) {
        await this.recordStoreOk(Platforms.Steam);
        await this.recordStoreFailure(Platforms.Epic, failure);
      };
      const badges: string[] = [];
      runner.setBadgeText = async (text: string) => { badges.push(text); };
      await runner.getFreeGamesList();
      return badges.at(-1);
    }

    it('is not shown for one failure after an OK', async () => {
      await recordHealthOk(Platforms.Epic, new Date(Date.now() - 24 * HOUR_MS));

      expect(await badgeAfterRun(new NetworkError("Epic's store search: no answer within 15 s"))).toBe('✓');
    });

    it('is shown once the store has been failing for 20 hours', async () => {
      await recordHealthOk(Platforms.Epic, new Date(Date.now() - 48 * HOUR_MS));
      await recordHealthError(Platforms.Epic, 'network', 'Failed to fetch', new Date(Date.now() - 24 * HOUR_MS));

      expect(await badgeAfterRun(new NetworkError('Failed to fetch'))).toBe('!');
    });

    it('is shown for a store that never worked', async () => {
      expect(await badgeAfterRun(new NetworkError('Failed to fetch'))).toBe('!');
    });

    it('is hidden for one odd answer from a store that worked', async () => {
      await recordHealthOk(Platforms.Epic, new Date(Date.now() - 2 * HOUR_MS));

      expect(await badgeAfterRun(new StoreChangedError('no game list'))).not.toBe('!');
    });

    it('is shown once a store\'s odd answer has repeated for 2 hours', async () => {
      await recordHealthOk(Platforms.Epic, new Date(Date.now() - 4 * HOUR_MS));
      await recordHealthError(Platforms.Epic, 'changed', 'no game list', new Date(Date.now() - 3 * HOUR_MS));
      expect(await badgeAfterRun(new StoreChangedError('no game list'))).toBe('!');
    });
  });

  // The same rule for a claim tab's report.
  it('flags a claim tab that could not reach its store only once that has lasted 20 hours', async () => {
    const runner = Object.create(background);
    const badges: string[] = [];
    runner.setBadgeText = async (text: string) => { badges.push(text); };
    const report = { target: 'background', action: 'reportHealth', data: { platform: Platforms.Steam, problem: 'network' } };
    const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000);

    await recordHealthOk(Platforms.Steam, hoursAgo(48), 'claim');
    await runner.handleMessage(report);
    expect(badges).toEqual([]);

    // Failing since 21 hours ago.
    const since = hoursAgo(21).toISOString();
    await setStorageItem(healthKey(Platforms.Steam, 'claim'), {
      lastOkAt: hoursAgo(48).toISOString(),
      lastError: { problem: 'network', detail: "Steam didn't answer", at: since, since },
    });
    await runner.handleMessage(report);
    expect(badges).toEqual(['!']);
  });

  // While IndieGala's site is down its freebies page answers 404, and its own
  // page would not load either.
  it('records IndieGala\'s freebies page answering 404 as unreachable, and opens no fallback tab', async () => {
    vi.stubGlobal('fetch', respondWith(404, 'Not Found'));
    const runner = Object.create(background);
    runner.fetchStore = (input: RequestInfo | URL, init?: RequestInit) => fetchWithRetry(input, init, []);
    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };

    await runner.runStoreCheck(Platforms.IndieGala, true, () => runner.getIndieGalaGamesList(true), INDIEGALA_FREEBIES_URL);

    const health = await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.IndieGala]);
    expect(health?.lastError).toMatchObject({ problem: 'network', detail: "IndieGala's freebies page answered 404" });
    expect(opened).toEqual([]);
  });

  // A tab, with the user's session and a real browser, often gets past the check that refused the worker.
  it("records IndieGala's freebies page answering 403 as unreachable, and still opens the fallback tab", async () => {
    vi.stubGlobal('fetch', respondWith(403, 'Forbidden'));
    const runner = Object.create(background);
    runner.fetchStore = (input: RequestInfo | URL, init?: RequestInit) => fetchWithRetry(input, init, []);
    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };

    await runner.runStoreCheck(Platforms.IndieGala, true, () => runner.getIndieGalaGamesList(true), INDIEGALA_FREEBIES_URL);

    const health = await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.IndieGala]);
    expect(health?.lastError).toMatchObject({ problem: 'network', detail: "IndieGala's freebies page answered 403" });
    expect(opened).toEqual([INDIEGALA_FREEBIES_URL]);
  });

  it('stores the game a claim tab was about, read from its address', async () => {
    const runner = Object.create(background);
    runner.setBadgeText = async () => {};
    const report = (platform: Platforms, url: string, data: object = {}) =>
      runner.handleMessage({ target: 'background', action: 'reportHealth', data: { platform, problem: 'unfinished', ...data } }, { url });

    await report(Platforms.Epic, 'https://store.epicgames.com/en-US/p/some-game?x=1', { game: 'p/other' });
    await report(Platforms.Steam, 'https://store.steampowered.com/agecheck/app/620/');
    await report(Platforms.GOG, 'https://www.gog.com/en/game/x');

    const lastError = async (platform: Platforms) =>
      (await getStorageItem<PlatformHealth>(healthKey(platform, 'claim')))?.lastError;
    expect((await lastError(Platforms.Epic))?.game).toBe('p/some-game');
    expect((await lastError(Platforms.Steam))?.game).toBe('620');
    expect(await lastError(Platforms.GOG)).not.toHaveProperty('game');
  });

  it('records what a claim tab reports and flags a problem on the toolbar', async () => {
    const runner = Object.create(background);
    const badges: string[] = [];
    runner.setBadgeText = async (text: string) => { badges.push(text); };

    await runner.handleMessage({
      target: 'background',
      action: 'reportHealth',
      data: { platform: Platforms.Epic, problem: 'changed', detailKey: 'healthEpicOrderUnchecked' },
    });

    const claimProblem = async () => activeProblem(await getStorageItem<PlatformHealth>(healthKey(Platforms.Epic, 'claim')));
    expect((await claimProblem())?.detailKey).toBe('healthEpicOrderUnchecked');
    expect(badges).toEqual(['!']);

    await runner.handleMessage({ target: 'background', action: 'reportHealth', data: { platform: Platforms.Epic } });
    expect(await claimProblem()).toBeNull();
  });

  // A card's pick that worked after an "unfinished" one: the tab confirms the claim before its OK, so the
  // badge worked out then still read the warning and kept "!".
  it('works the badge out again when a claim tab reports OK outside a run', async () => {
    const runner = Object.create(background);
    const badges: string[] = [];
    runner.setBadgeText = async (text: string) => { badges.push(text); };
    await runner.handleMessage({
      target: 'background',
      action: 'reportHealth',
      data: { platform: Platforms.Epic, problem: 'unfinished', detailKey: 'healthEpicCheckoutUnfinished' },
    });

    await runner.handleMessage({ target: 'background', action: 'reportHealth', data: { platform: Platforms.Epic } });

    expect(badges).toEqual(['!', '✓']);
  });

  it("leaves the badge to the run's end while a run is going", async () => {
    const runner = Object.create(background);
    runner.isRunInProgress = true;
    const badges: string[] = [];
    runner.setBadgeText = async (text: string) => { badges.push(text); };

    await runner.handleMessage({ target: 'background', action: 'reportHealth', data: { platform: Platforms.Epic } });

    expect(badges).toEqual([]);
  });

  // It cleared by itself on fresh installs' first claims (#209, #227): flagged only once it repeats.
  it('records a first missing buy button without flagging it', async () => {
    const runner = Object.create(background);
    const badges: string[] = [];
    runner.setBadgeText = async (text: string) => { badges.push(text); };

    await runner.handleMessage({
      target: 'background',
      action: 'reportHealth',
      data: { platform: Platforms.Epic, problem: 'changed', detailKey: 'healthEpicGetButtonMissing', note: 'no buy button' },
    });

    const health = await getStorageItem<PlatformHealth>(healthKey(Platforms.Epic, 'claim'));
    expect(health?.lastError).toMatchObject({ problem: 'changed', detailKey: 'healthEpicGetButtonMissing' });
    expect(activeProblem(health)).toBeNull();
    expect(badges).toEqual([]);
  });

  // What the page showed goes in the record for problem reports, and in the
  // activity log with the page it was on (no query: it can hold a purchase token).
  it('keeps a claim tab\'s note on its page and logs the outcome with the page', async () => {
    const runner = Object.create(background);
    runner.setBadgeText = async () => {};
    const sender = { url: 'https://store.epicgames.com/p/game?lang=en-US&purchaseToken=secret' };

    await runner.handleMessage({
      target: 'background',
      action: 'reportHealth',
      data: { platform: Platforms.Epic, problem: 'changed', detailKey: 'healthEpicGetButtonMissing', note: 'buy button "Unavailable"' },
    }, sender);
    await runner.handleMessage({ target: 'background', action: 'reportHealth', data: { platform: Platforms.Epic } }, sender);

    const health = await getStorageItem<PlatformHealth>(healthKey(Platforms.Epic, 'claim'));
    expect(health?.lastError).toMatchObject({ detail: 'buy button "Unavailable"', detailKey: 'healthEpicGetButtonMissing' });
    expect((await readActivityLog()).map((entry) => entry.text)).toEqual([
      'Epic Games claim store.epicgames.com/p/game: changed healthEpicGetButtonMissing (buy button "Unavailable")',
      'Epic Games claim store.epicgames.com/p/game: OK',
    ]);
  });

  // The steps a claim took, for learning what Epic's checkout asks of real accounts.
  it('logs the note a successful claim sends', async () => {
    const runner = Object.create(background);
    const sender = { url: 'https://store.epicgames.com/p/game' };

    await runner.handleMessage({
      target: 'background',
      action: 'reportHealth',
      data: { platform: Platforms.Epic, note: 'Get 0s > Add to library 3s > confirmed 8s' },
    }, sender);

    expect((await readActivityLog()).at(-1)?.text).toBe('Epic Games claim store.epicgames.com/p/game: OK (Get 0s > Add to library 3s > confirmed 8s)');
  });

  it('drops a claim tab\'s report with a problem it doesn\'t know', async () => {
    const runner = Object.create(background);
    runner.setBadgeText = async () => {};

    await runner.handleMessage({ target: 'background', action: 'reportHealth', data: { platform: Platforms.Epic, problem: 'bogus' } });

    expect(await getStorageItem(healthKey(Platforms.Epic, 'claim'))).toBeNull();
  });

  it('sums each run up in the activity log: what started it, each store and the claim tabs', async () => {
    const runner = Object.create(background);
    runner.setBadgeText = async () => {};
    runner.wait = async () => {};
    runner.openTabAndSendActionToContent = async () => {};
    runner.runFreeGamesChecks = async function (this: typeof background) {
      await this.recordStoreOk(Platforms.Epic);
      await this.recordStoreFailure(Platforms.Steam, new NetworkError('Failed to fetch'));
      await this.claimGames([
        { title: 'A', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/a', img: '' },
        { title: 'B', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/b', img: '' },
      ]);
    };

    await runner.getFreeGamesList(true, undefined, 'Claim now');

    expect((await readActivityLog()).at(-1)?.text).toBe('run (Claim now): Epic Games OK, Steam network; 2 claim tabs');
  });

  it('logs a claim tab that got no answer, and where it was instead', async () => {
    const runner = Object.create(background);
    vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({ id: 7 } as never);
    vi.spyOn(fakeBrowser.tabs, 'get').mockResolvedValue({ id: 7, url: 'https://www.epicgames.com/id/login?redirectUrl=x' } as never);
    vi.spyOn(fakeBrowser.tabs, 'remove').mockResolvedValue(undefined as never);
    runner.waitForTabToLoad = async () => {};
    runner.sendMessageWithRetry = async () => { throw new Error('Could not establish connection. Receiving end does not exist.'); };

    await expect(runner.openTabAndSendActionToContent('https://store.epicgames.com/en-US/p/game?lang=en-US', 'claimGames')).rejects.toThrow();

    expect((await readActivityLog()).at(-1)?.text).toBe(
      'claimGames tab for store.epicgames.com/en-US/p/game got no answer; it was on www.epicgames.com/id/login ' +
      '(Could not establish connection. Receiving end does not exist.)'
    );
  });

  // Checked at the message boundary: the popup would show whatever key it got.
  it('keeps a claim tab\'s report but drops an explanation it doesn\'t know', async () => {
    const runner = Object.create(background);
    runner.setBadgeText = async () => {};

    await runner.handleMessage({
      target: 'background',
      action: 'reportHealth',
      data: { platform: Platforms.Epic, problem: 'captcha', detailKey: 'extName' },
    });

    const problem = activeProblem(await getStorageItem<PlatformHealth>(healthKey(Platforms.Epic, 'claim')));
    expect(problem).toMatchObject({ problem: 'captcha', detail: '' });
    expect(problem?.detailKey).toBeUndefined();
  });

  // A signed-out answer proves GOG is reachable.
  it('clears an earlier GOG warning once GOG answers, even signed out', async () => {
    await recordHealthError(Platforms.GOG, 'network', 'Failed to fetch', new Date(Date.now() - 60_000));
    vi.stubGlobal('fetch', gogRespondWith(401, '{"message":"Unauthorized"}'));
    const runner = Object.create(background);
    runner.fetchStore = (input: RequestInfo | URL, init?: RequestInit) => fetchWithRetry(input, init, []);
    runner.openTabAndSendActionToContent = async () => {};

    await runner.checkGog();

    expect(activeProblem(await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.GOG]))).toBeNull();
  });

  it('reads an overloaded GOG (503) as unreachable, not changed', async () => {
    vi.stubGlobal('fetch', respondWith(503, ''));
    const runner = Object.create(background);
    runner.fetchStore = (input: RequestInfo | URL, init?: RequestInit) => fetchWithRetry(input, init, []);
    runner.openTabAndSendActionToContent = async () => {};

    await runner.checkGog();

    expect(activeProblem(await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.GOG]))?.problem).toBe('network');
  });

  // A page that can't load offline would only add a dead tab.
  it('opens no fallback tab when the store could not be reached', async () => {
    const runner = Object.create(background);
    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };

    await runner.runStoreCheck(Platforms.Steam, true, async () => { throw new NetworkError('Failed to fetch'); }, 'https://store.steampowered.com/');
    await runner.runStoreCheck(Platforms.Steam, true, async () => { throw new StoreChangedError('no result list'); }, 'https://store.steampowered.com/');

    expect(opened).toEqual(['https://store.steampowered.com/']);
  });

  describe('Steam requests', () => {
    const STEAM_REFUSED_AT_KEY = 'steamRefusedAt';
    const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60_000).toISOString();
    const EMPTY_LISTING = '<div id="search_result_container"></div>';

    // Steam's own check runs; Epic's is stubbed, so every request counted is Steam's.
    function steamRunner(status: number, body: string = EMPTY_LISTING) {
      const requests: string[] = [];
      vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
        requests.push(String(input));
        return new Response(body, { status });
      }));
      const { runner, opened } = healthRunner();
      runner.getEpicGamesList = async () => {};
      runner.getSteamGamesList = background.getSteamGamesList;
      return { runner, opened, requests };
    }

    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    it('sends nothing to Steam while its switch is off, "Claim now" included', async () => {
      await setStorageItem('steamCheck', false);
      const { runner, opened, requests } = steamRunner(200);

      await runner.runFreeGamesChecks();
      await runner.runFreeGamesChecks(true);

      expect(requests).toEqual([]);
      expect(opened).toEqual([]);
    });

    it('stops asking for a day once Steam refuses, and opens no Steam tab', async () => {
      const { runner, opened, requests } = steamRunner(403);

      await runner.runFreeGamesChecks();
      await runner.runFreeGamesChecks();
      await runner.runFreeGamesChecks();

      expect(requests).toHaveLength(1);
      expect(opened).toEqual([]);
      expect((await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.Steam]))?.lastError?.problem).toBe('network');
      const log = (await readActivityLog()).map((entry) => entry.text);
      expect(log.filter((text) => text.startsWith('Steam: refused a check, so not asked again before'))).toHaveLength(1);
    });

    it('asks Steam again on the next daily run, and keeps going once it answers', async () => {
      await setStorageItem(STEAM_REFUSED_AT_KEY, hoursAgo(23.9));
      const { runner, requests } = steamRunner(200);

      await runner.runFreeGamesChecks();
      await runner.runFreeGamesChecks();

      expect(requests).toHaveLength(2);
      expect(await getStorageItem(STEAM_REFUSED_AT_KEY)).toBeNull();
    });

    it('"Claim now" asks once during the pause, and an answer ends it', async () => {
      await setStorageItem(STEAM_REFUSED_AT_KEY, hoursAgo(1));
      const { runner, requests } = steamRunner(200);

      await runner.runFreeGamesChecks();
      expect(requests).toEqual([]);
      await runner.runFreeGamesChecks(true);
      expect(requests).toHaveLength(1);
      await runner.runFreeGamesChecks();
      expect(requests).toHaveLength(2);
    });

    it.each([['an unreadable time', 'not a date'], ['a time in the future', hoursAgo(-5)]])('%s never pauses Steam', async (_name, stored) => {
      await setStorageItem(STEAM_REFUSED_AT_KEY, stored);
      const { runner, requests } = steamRunner(200);

      await runner.runFreeGamesChecks();

      expect(requests).toHaveLength(1);
    });

    it('an unreachable Steam (503) starts no pause', async () => {
      const { runner, requests } = steamRunner(503, '');

      await runner.runFreeGamesChecks();
      await runner.runFreeGamesChecks();

      expect(requests).toHaveLength(2);
    });

    it('a refused IndieGala check still opens its tab', async () => {
      const { runner, opened } = healthRunner();

      await runner.runStoreCheck(Platforms.IndieGala, true, async () => { throw new StoreRefusedError('403'); }, 'https://freebies.indiegala.com/');

      expect(opened).toEqual(['https://freebies.indiegala.com/']);
    });
  });

  // A check at browser start may come before the network is up; it must not
  // use up the whole day.
  it('does not count a run where no store could be reached, and retries it soon', async () => {
    const runner = Object.create(background);
    runner.runFreeGamesChecks = async function (this: typeof background) {
      await this.recordStoreFailure(Platforms.Epic, new NetworkError('Failed to fetch'));
      await this.recordStoreFailure(Platforms.Steam, new NetworkError('Failed to fetch'));
    };
    runner.setBadgeText = async () => {};

    await runner.getFreeGamesAndSetOpenedFlag(new Date().toISOString());

    expect(await getStorageItem('lastOpened')).toBeNull();
    expect(await fakeBrowser.alarms.get('retryAfterOffline')).toBeDefined();
  });

  it('counts a run where at least one store answered', async () => {
    const runner = Object.create(background);
    runner.runFreeGamesChecks = async function (this: typeof background) {
      await this.recordStoreFailure(Platforms.Epic, new NetworkError('Failed to fetch'));
      await this.recordStoreOk(Platforms.Steam);
    };
    runner.setBadgeText = async () => {};
    const opened = new Date().toISOString();

    await runner.getFreeGamesAndSetOpenedFlag(opened);

    expect(await getStorageItem('lastOpened')).toBe(opened);
  });
});

describe('bringing a captcha tab to the user', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // A captcha only the user can solve: selected and flagged (dock bounce / taskbar
  // flash), but not raised over what the user is doing, and with no notifications permission.
  it('selects the tab in its window and flags the window', async () => {
    const tabUpdates: unknown[] = [];
    const windowUpdates: unknown[] = [];
    vi.spyOn(fakeBrowser.tabs, 'update').mockImplementation((async (id: number, props: unknown) => { tabUpdates.push([id, props]); }) as never);
    vi.spyOn(fakeBrowser.windows, 'update').mockImplementation((async (id: number, props: unknown) => { windowUpdates.push([id, props]); }) as never);
    const runner = Object.create(background);

    await runner.handleMessage({ target: 'background', action: 'bringTabToFront' }, { tab: { id: 7, windowId: 3 } });

    expect(tabUpdates).toEqual([[7, { active: true }]]);
    expect(windowUpdates).toEqual([[3, { drawAttention: true }]]);
  });

  it('does nothing for a message that did not come from a tab', async () => {
    const tabsUpdate = vi.spyOn(fakeBrowser.tabs, 'update').mockResolvedValue(undefined as never);
    const runner = Object.create(background);

    await runner.handleMessage({ target: 'background', action: 'bringTabToFront' }, {});

    expect(tabsUpdate).not.toHaveBeenCalled();
  });

  it('survives the tab having been closed meanwhile', async () => {
    vi.spyOn(fakeBrowser.tabs, 'update').mockRejectedValue(new Error('No tab with id: 7') as never);
    const runner = Object.create(background);

    await expect(runner.handleMessage({ target: 'background', action: 'bringTabToFront' }, { tab: { id: 7, windowId: 3 } }))
        .resolves.toBeUndefined();
  });
});

// Firefox and Edge stall Epic's checkout in a background tab (#386): the claim tab asks to be shown. It is
// selected in its window, nothing more, and the tab the user was on is selected again when it closes. Not
// while the user is in the browser, unless they started the claim.
describe('showing a stalled checkout', () => {
  let calls: unknown[];
  let isBrowserFocused: boolean;

  beforeEach(() => {
    fakeBrowser.reset();
    background.stalledCheckoutReturnTabs.clear();
    background.userStartedClaimTabs.clear();
    calls = [];
    isBrowserFocused = false;
    vi.spyOn(fakeBrowser.windows, 'getLastFocused').mockImplementation((async () => ({ id: 3, focused: isBrowserFocused })) as never);
    vi.spyOn(fakeBrowser.tabs, 'query').mockImplementation((async (query: unknown) => {
      calls.push(['query', query]);
      return [{ id: 4, windowId: 3, active: true }];
    }) as never);
    vi.spyOn(fakeBrowser.tabs, 'update').mockImplementation((async (id: number, props: unknown) => { calls.push(['update', id, props]); }) as never);
    vi.spyOn(fakeBrowser.tabs, 'remove').mockImplementation((async (id: number) => { calls.push(['remove', id]); }) as never);
    vi.spyOn(fakeBrowser.windows, 'update').mockImplementation((async (id: number, props: unknown) => { calls.push(['window', id, props]); }) as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("selects a scheduled claim's tab in its window while the user is in another app, without flagging the window", async () => {
    const runner = Object.create(background);

    const answer = await runner.handleMessage({ target: 'background', action: 'showStalledCheckout' }, { tab: { id: 7, windowId: 3, active: false } });

    expect(answer).toBe('shown');
    expect(calls).toEqual([['query', { active: true, windowId: 3 }], ['update', 7, { active: true }]]);
  });

  it("leaves a scheduled claim's tab in the background while the user is in the browser", async () => {
    isBrowserFocused = true;
    const runner = Object.create(background);

    const answer = await runner.handleMessage({ target: 'background', action: 'showStalledCheckout' }, { tab: { id: 7, windowId: 3, active: false } });

    expect(answer).toBe('left');
    expect(calls).toEqual([]);
  });

  it('selects the tab of a claim the user started, even while they are in the browser', async () => {
    isBrowserFocused = true;
    background.userStartedClaimTabs.add(7);
    const runner = Object.create(background);

    const answer = await runner.handleMessage({ target: 'background', action: 'showStalledCheckout' }, { tab: { id: 7, windowId: 3, active: false } });

    expect(answer).toBe('shown');
    expect(calls).toContainEqual(['update', 7, { active: true }]);
  });

  // One gate tab in front at a time, and a PIN being typed must not lose its tab.
  it('leaves the tab in the background while the selected tab waits for the user at a gate', async () => {
    const runner = Object.create(background);
    runner.tabsAtGate = new Set([4]);

    const answer = await runner.handleMessage({ target: 'background', action: 'showStalledCheckout' }, { tab: { id: 7, windowId: 3, active: false } });

    expect(answer).toBe('left');
    expect(calls).toEqual([['query', { active: true, windowId: 3 }]]);
  });

  it('leaves the tab in the background while the selected tab waits for the user to solve a captcha', async () => {
    const runner = Object.create(background);
    runner.tabsAtCheck = new Map([[4, null]]);

    const answer = await runner.handleMessage({ target: 'background', action: 'showStalledCheckout' }, { tab: { id: 7, windowId: 3, active: false } });

    expect(answer).toBe('left');
    expect(calls).toEqual([['query', { active: true, windowId: 3 }]]);
  });

  it("leaves the tab in the background when it can't tell whether the user is in the browser", async () => {
    vi.spyOn(fakeBrowser.windows, 'getLastFocused').mockRejectedValue(new Error('No window') as never);
    const runner = Object.create(background);

    const answer = await runner.handleMessage({ target: 'background', action: 'showStalledCheckout' }, { tab: { id: 7, windowId: 3, active: false } });

    expect(answer).toBe('left');
    expect(calls).toEqual([]);
  });

  it("selects the user's tab again when the claim tab closes while it is selected", async () => {
    const runner = Object.create(background);
    await runner.handleMessage({ target: 'background', action: 'showStalledCheckout' }, { tab: { id: 7, windowId: 3, active: false } });
    calls = [];

    await runner.handleMessage({ target: 'background', action: 'closeTab' }, { tab: { id: 7, windowId: 3, active: true } });

    expect(calls).toEqual([['update', 4, { active: true }], ['remove', 7]]);
  });

  it('leaves the tab the user moved to meanwhile', async () => {
    const runner = Object.create(background);
    await runner.handleMessage({ target: 'background', action: 'showStalledCheckout' }, { tab: { id: 7, windowId: 3, active: false } });
    calls = [];

    await runner.handleMessage({ target: 'background', action: 'closeTab' }, { tab: { id: 7, windowId: 3, active: false } });

    expect(calls).toEqual([['remove', 7]]);
  });

  it('closes any other claim tab without selecting another', async () => {
    const runner = Object.create(background);

    await runner.handleMessage({ target: 'background', action: 'closeTab' }, { tab: { id: 9, windowId: 3, active: true } });

    expect(calls).toEqual([['remove', 9]]);
  });

  it('does nothing for a message that did not come from a tab in a window', async () => {
    const runner = Object.create(background);

    await runner.handleMessage({ target: 'background', action: 'showStalledCheckout' }, {});
    await runner.handleMessage({ target: 'background', action: 'showStalledCheckout' }, { tab: { id: 7 } });

    expect(calls).toEqual([]);
  });

  it('survives the tabs having been closed meanwhile', async () => {
    vi.spyOn(fakeBrowser.tabs, 'update').mockRejectedValue(new Error('No tab with id: 7') as never);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const runner = Object.create(background);

    await expect(runner.handleMessage({ target: 'background', action: 'showStalledCheckout' }, { tab: { id: 7, windowId: 3, active: false } }))
        .resolves.toBe('left');
    await expect(runner.handleMessage({ target: 'background', action: 'closeTab' }, { tab: { id: 7, windowId: 3, active: true } }))
        .resolves.toBeUndefined();
    expect(calls).toContainEqual(['remove', 7]);
  });
});

describe('background errors', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('logs an error a message caused and still hands it back to the sender', async () => {
    const runner = Object.create(background);
    const error = new Error('No tab with id: 12');
    error.stack = '';
    runner.handleMessage = async () => { throw error; };

    await expect(runner.receiveMessage({ target: 'background', action: 'closeTab' })).rejects.toBe(error);

    expect((await readActivityLog()).map((entry) => entry.text)).toEqual(['error in message "closeTab": Error: No tab with id: 12']);
  });

  it("logs errors and rejections nothing caught", async () => {
    const listeners: Record<string, (event: unknown) => void> = {};
    vi.stubGlobal('addEventListener', (type: string, listener: (event: unknown) => void) => { listeners[type] = listener; });
    const thrown = new TypeError('x is undefined');
    thrown.stack = '';

    Object.create(background).watchErrors();
    listeners.error({ error: thrown, message: 'Uncaught TypeError: x is undefined' });
    listeners.unhandledrejection({ reason: 'quota exceeded' });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect((await readActivityLog()).map((entry) => entry.text)).toEqual([
      'error in background: TypeError: x is undefined',
      'error in background: quota exceeded',
    ]);
  });

  it('logs a GOG check that failed outside its own health record', async () => {
    await setStorageItem('gogCheck', true);
    const runner = Object.create(background);
    runner.runStoreCheck = async () => {};
    runner.checkIndieGalaWheel = async () => {};
    runner.checkPrimeGaming = async () => {};
    const error = new Error('GOG blew up');
    error.stack = '';
    runner.checkGog = async () => { throw error; };
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});

    await runner.runFreeGamesChecks(true);
    errors.mockRestore();

    expect((await readActivityLog()).map((entry) => entry.text)).toContain('error in checkGog: Error: GOG blew up');
  });
});

describe('listing after install', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  // Steam and IndieGala claim only games missing from their stored list, so
  // listing them before the first claim would make that claim skip them.
  it('lists Epic with its extras and claims nothing', async () => {
    const calls: unknown[][] = [];
    const runner = Object.create(background);
    runner.getEpicGamesList = async (...args: unknown[]) => { calls.push(args); };

    await runner.listGamesAfterInstall();

    expect(calls).toEqual([[false, false, true]]);
  });

  it("leaves Steam's and IndieGala's lists alone", async () => {
    const runner = Object.create(background);
    runner.getEpicGamesList = async () => {};
    runner.getSteamGamesList = async () => { throw new Error('Steam must not be listed'); };
    runner.getIndieGalaGamesList = async () => { throw new Error('IndieGala must not be listed'); };

    await runner.listGamesAfterInstall();

    expect(await getStorageItem('steamGames')).toBeNull();
    expect(await getStorageItem('indieGalaGames')).toBeNull();
  });

  it('does nothing with Epic switched off', async () => {
    await setStorageItem('epicCheck', false);
    const getEpicGamesList = vi.fn();
    const runner = Object.create(background);
    runner.getEpicGamesList = getEpicGamesList;

    await runner.listGamesAfterInstall();

    expect(getEpicGamesList).not.toHaveBeenCalled();
  });

  it("never throws when Epic's list fails", async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const runner = Object.create(background);
    runner.getEpicGamesList = async () => { throw new Error('Epic is down'); };

    await expect(runner.listGamesAfterInstall()).resolves.toBeUndefined();
    errors.mockRestore();

    expect((await readActivityLog()).map((entry) => entry.text).join('\n')).toContain('listGamesAfterInstall');
  });

  it('getEpicGamesList loads the extras when asked to, though it claims nothing', async () => {
    const asked: boolean[] = [];
    const runner = Object.create(background);
    runner.loadEpicExtras = async (isEpicOn: boolean) => {
      asked.push(isEpicOn);
      return { games: [], failures: [], failedSources: [] };
    };
    runner.fetchStore = async () => new Response(JSON.stringify({ data: { Catalog: { searchStore: { elements: [] } } } }));
    runner.claimEpicGames = async () => { throw new Error('must not claim'); };

    await runner.getEpicGamesList(false, false, true);
    await runner.getEpicGamesList(false);

    expect(asked).toEqual([true, false]);
  });
});

// "List only, don't claim": every run lists the stores that are switched on and
// claims nothing; the user claims what they want from its card.
describe('list-only mode', () => {
  beforeEach(async () => {
    fakeBrowser.reset();
    vi.spyOn(fakeBrowser.action, 'setBadgeText').mockResolvedValue(undefined as never);
    vi.spyOn(fakeBrowser.action, 'setBadgeBackgroundColor').mockResolvedValue(undefined as never);
    await setStorageItem('listOnly', true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const switchEveryStoreOn = async () => {
    for (const key of ['gogCheck', 'indieGalaCheck', 'indieGalaWheelCheck', 'primeGamingCheck']) await setStorageItem(key, true);
  };

  // Every store's check stubbed, recording whether it was asked to claim.
  function listingRunner() {
    const runner = Object.create(background);
    const calls: string[] = [];
    runner.getEpicGamesList = async (shouldClaim: boolean, _force: boolean, listExtras: boolean) => { calls.push(`epic:${shouldClaim}:${listExtras}`); };
    runner.getSteamGamesList = async (shouldClaim: boolean) => { calls.push(`steam:${shouldClaim}`); };
    runner.checkGog = async (_force: boolean, shouldClaim: boolean) => { calls.push(`gog:${shouldClaim}`); };
    runner.checkIndieGalaWheel = async (shouldSpin: boolean) => { calls.push(`wheel:${shouldSpin}`); };
    runner.getIndieGalaGamesList = async (shouldClaim: boolean) => { calls.push(`indiegala:${shouldClaim}`); };
    runner.checkPrimeGaming = async (shouldCheck: boolean, _force: boolean, shouldClaim: boolean) => { calls.push(`prime:${shouldCheck}:${shouldClaim}`); };
    return { runner, calls };
  }

  // Every store's check stubbed but the one under test, which runs for real;
  // claim tabs and any other tab are recorded.
  function storeRunner(keep: 'epic' | 'steam' | 'fab' | 'gog' | 'indiegala' | 'prime') {
    const runner = Object.create(background);
    runner.fetchStore = (input: RequestInfo | URL, init?: RequestInit) => fetchWithRetry(input, init, []);
    const checks: Record<typeof keep, string[]> = {
      epic: ['getEpicGamesList'],
      steam: ['getSteamGamesList'],
      fab: ['getFabGamesList'],
      gog: ['checkGog'],
      indiegala: ['getIndieGalaGamesList', 'checkIndieGalaWheel'],
      prime: ['checkPrimeGaming'],
    };
    for (const [store, methods] of Object.entries(checks)) {
      if (store !== keep) methods.forEach((method) => { runner[method] = async () => {}; });
    }
    const claimed: string[] = [];
    runner.claimGames = async (games: { title: string }[]) => { claimed.push(...games.map((g) => g.title)); };
    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };
    runner.openEpicProductKeys = async () => new Set();
    return { runner, claimed, opened };
  }

  const titles = async (key: string) => (await getStorageItem<{ title: string }[]>(key))?.map((g) => g.title);

  it('lists every store that is switched on and claims at none of them', async () => {
    await switchEveryStoreOn();
    const { runner, calls } = listingRunner();

    await runner.runFreeGamesChecks();

    expect(calls).toEqual(['epic:false:true', 'steam:false', 'gog:false', 'wheel:false', 'indiegala:false', 'prime:true:false']);
  });

  // Epic's claims can take minutes, time enough to switch it on. Steam was asked as the run began, beside Epic.
  it("claims at none of the other track's stores still to come once it is switched on during Epic's", async () => {
    await switchEveryStoreOn();
    await setStorageItem('listOnly', false);
    const { runner, calls } = listingRunner();
    let switchedOn = () => {};
    const isSwitchedOn = new Promise<void>((resolve) => { switchedOn = resolve; });
    runner.getEpicGamesList = async (shouldClaim: boolean, _force: boolean, listExtras: boolean) => {
      calls.push(`epic:${shouldClaim}:${listExtras}`);
      await setStorageItem('listOnly', true);
      switchedOn();
    };
    runner.getSteamGamesList = async (shouldClaim: boolean) => {
      calls.push(`steam:${shouldClaim}`);
      await isSwitchedOn;
    };

    await runner.runFreeGamesChecks();

    expect(calls).toEqual(['epic:true:true', 'steam:true', 'gog:false', 'wheel:false', 'indiegala:false', 'prime:true:false']);
  });

  it('claims as before once it is switched off', async () => {
    await switchEveryStoreOn();
    await setStorageItem('listOnly', false);
    const { runner, calls } = listingRunner();

    await runner.runFreeGamesChecks();

    expect(calls).toEqual(['epic:true:true', 'steam:true', 'gog:true', 'wheel:true', 'indiegala:true', 'prime:true:true']);
  });

  it("lists Epic's games, a sale included, with no claim tab", async () => {
    vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer('home-19212a'), sales: salesAnswer('contractor-1b1b57') }));
    const { runner, claimed, opened } = storeRunner('epic');

    await runner.runFreeGamesChecks();

    expect(await titles('epicGames')).toEqual(['home-19212a', 'contractor-1b1b57']);
    expect([claimed, opened]).toEqual([[], []]);
    expect(await getStorageItem('epicClaimAttempts')).toBeNull();
  });

  it("lists Steam's games with no claim tab", async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => String(input).includes('/dynamicstore/userdata/')
      ? new Response(JSON.stringify({ rgOwnedApps: [] }), { status: 200 })
      : new Response(`<div id="search_result_container">
          <a class="search_result_row" href="https://store.steampowered.com/app/30/New_Game/"><span class="title">New Game</span></a>
        </div>`, { status: 200 })));
    const { runner, claimed, opened } = storeRunner('steam');

    await runner.runFreeGamesChecks();

    expect(await titles('steamGames')).toEqual(['New Game']);
    expect([claimed, opened]).toEqual([[], []]);
  });

  it("lists GOG's giveaway with no claim tab", async () => {
    await setStorageItem('gogCheck', true);
    vi.stubGlobal('fetch', gogRespondWith(200, '{"isClaimed":false}'));
    const { runner, claimed, opened } = storeRunner('gog');

    await runner.runFreeGamesChecks();

    expect(await titles('gogGames')).toEqual(['Dead Age 2']);
    expect([claimed, opened]).toEqual([[], []]);
    expect(await getStorageItem('gogClaimAttempt')).toBeNull();
  });

  it("lists IndieGala's freebies, and neither claims them nor spins the wheel", async () => {
    await setStorageItem('indieGalaCheck', true);
    await setStorageItem('indieGalaWheelCheck', true);
    vi.stubGlobal('fetch', respondWith(200, indieGalaFreebiesPage(true)));
    const { runner, claimed, opened } = storeRunner('indiegala');

    await runner.runFreeGamesChecks();

    expect(await titles('indieGalaGames')).toEqual(['Leaper']);
    expect([claimed, opened]).toEqual([[], []]);
    expect(await getStorageItem('indieGalaClaimAttempts')).toBeNull();
    expect(await getStorageItem('indieGalaWheelLastCheck')).toBeNull();
  });

  it("stores Fab's period with health OK, and an empty period as an empty list", async () => {
    await setStorageItem('fabCheck', true);
    await setStorageItem('fabClaimed', ['d998e898-995e-4287-a765-7f60df233438']);
    const fetchMock = respondWith(200, JSON.stringify(fabBlade));
    vi.stubGlobal('fetch', fetchMock);
    const { runner, claimed, opened } = storeRunner('fab');

    await runner.runFreeGamesChecks();

    const listed = await getStorageItem<{ title: string; claimed?: boolean }[]>('fabGames');
    expect(listed?.map((g) => [g.title, g.claimed === true])).toEqual([
      ['Inspection System Pro by Moonville', false], ['Frostscape', true], ['VLGS 2D Sidescroller Framework', false],
    ]);
    expect(fetchMock).toHaveBeenCalledWith(FAB_BLADE_URL, expect.objectContaining({ credentials: 'omit' }));
    expect((await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.Fab]))?.lastOkAt).toEqual(expect.any(String));
    expect([claimed, opened]).toEqual([[], []]);

    const earlier = { problem: 'network', detail: "Fab's free content list answered 503", at: '2026-12-15T10:00:00.000Z', since: '2026-12-15T10:00:00.000Z' };
    await setStorageItem(HEALTH_KEYS[Platforms.Fab], { lastOkAt: null, lastError: earlier });
    vi.stubGlobal('fetch', respondWith(200, JSON.stringify({ ...fabBlade, tiles: [] })));

    await runner.runFreeGamesChecks();

    expect(await getStorageItem('fabGames')).toEqual([]);
    const health = await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.Fab]);
    expect(health?.lastOkAt).toEqual(expect.any(String));
    expect(health?.lastError).toEqual(earlier);
  });

  it('leaves Fab alone while Epic Games is off or fab.com is not granted', async () => {
    await setStorageItem('fabCheck', true);
    const fetchMock = respondWith(200, JSON.stringify(fabBlade));
    vi.stubGlobal('fetch', fetchMock);
    const { runner } = storeRunner('fab');

    withAccess(runner, ['gog', 'indieGala', 'primeGaming', 'epicStore', 'epicMobile']);
    await runner.runFreeGamesChecks();
    await setStorageItem('epicCheck', false);
    withAccess(runner, ['fab']);
    await runner.runFreeGamesChecks();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(await getStorageItem('fabGames')).toBeNull();
    expect(await getStorageItem(HEALTH_KEYS[Platforms.Fab])).toBeNull();
  });

  it("lists Prime Gaming's offers and claims none, so no code is revealed", async () => {
    await setStorageItem('primeGamingCheck', true);
    const { runner, claimed, opened } = storeRunner('prime');
    runner.loadPrimeLookup = async () => ({ status: 'ok', offers: [primeOffer('Zoria', false, null), primeOffer('DOOM', true, null)] });

    await runner.runFreeGamesChecks();

    expect(await titles('primeGamingGames')).toEqual(['Zoria', 'DOOM']);
    expect([claimed, opened]).toEqual([[], []]);
    expect(await getStorageItem('primeGamingClaimAttempts')).toBeNull();
    expect(await getStorageItem('primeGamingLoggedIn')).toBe(true);
  });

  // GOG's, Steam's, IndieGala's and Prime Gaming's own pages list too, when
  // the worker's check could not: what they report is listed already.
  it('claims nothing a store page reports from its listing', async () => {
    const runner = Object.create(background);
    const claimed: string[] = [];
    runner.claimGames = async (games: { title: string }[]) => { claimed.push(...games.map((g) => g.title)); };
    runner.claimIndieGalaFreebies = async (games: { title: string }[]) => { claimed.push(...games.map((g) => g.title)); };
    const game = (title: string, platform: Platforms, link: string) => ({ title, platform, link, img: '' });

    await runner.handleMessage({
      target: 'background',
      action: 'claimFreeGames',
      data: {
        loggedIn: true,
        freeGames: [
          game('Dead Age 2', Platforms.GOG, 'https://www.gog.com/en/game/dead_age_2'),
          game('Leaper', Platforms.IndieGala, 'https://freebies.indiegala.com/leaper'),
        ],
      },
    });

    expect(claimed).toEqual([]);
    expect((await readActivityLog()).at(-1)?.text).toBe('list only: 2 games a store page listed were not claimed');
  });

  it('"Check now" lists and claims nothing, and its run says it was list-only', async () => {
    const { runner, calls } = listingRunner();

    await runner.handleMessage({ target: 'background', action: 'claim' });

    expect(calls).toEqual(['epic:false:true', 'steam:false', 'wheel:false', 'indiegala:false', 'prime:false:false']);
    expect((await readActivityLog()).at(-1)?.text).toBe('run (Claim now, list only): Epic Games OK, Steam OK');
  });

  it('a scheduled run says it was list-only too', async () => {
    const { runner } = listingRunner();

    await runner.getFreeGamesList();

    expect((await readActivityLog()).at(-1)?.text).toBe('run (scheduled, list only): Epic Games OK, Steam OK');
  });

  // "Try again" would otherwise claim every game Epic lists.
  it('"Try again" only lists Epic again', async () => {
    const { runner, calls } = listingRunner();

    await runner.handleMessage({ target: 'background', action: 'retryEpicClaim' });

    expect(calls).toEqual(['epic:false:true']);
  });
});

// A card's "Claim" in list-only mode: one game, from that store's own list.
describe('claiming one listed game', () => {
  const LEAPER = 'https://freebies.indiegala.com/leaper';
  const DEAD_AGE = 'https://www.gog.com/en/game/dead_age_2';
  const STEAM_GAME = 'https://store.steampowered.com/app/30/New_Game/';

  beforeEach(async () => {
    fakeBrowser.reset();
    vi.spyOn(fakeBrowser.action, 'setBadgeText').mockClear().mockResolvedValue(undefined as never);
    await setStorageItem('listOnly', true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const listed = (platform: Platforms, link: string, extra: object = {}) => ({ title: link.split('/').filter(Boolean).at(-1), platform, link, img: '', ...extra });
  const epicGame = (slug: string) => listed(Platforms.Epic, epicLink(slug));

  function pickRunner(openEpicKeys: string[] = []) {
    const runner = Object.create(background);
    const claimed: string[][] = [];
    runner.claimGames = async (games: { link: string }[]) => { claimed.push(games.map((g) => g.link)); };
    runner.openEpicProductKeys = async () => new Set(openEpicKeys);
    return { runner, claimed };
  }

  const pick = (runner: typeof background, platform: string, link: string) =>
    runner.handleMessage({ target: 'background', action: 'claimListedGame', data: { platform, link } });

  it('opens one claim tab for a listed Epic game and records the attempt', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T10:00:00Z'));
    await setStorageItem('epicGames', [epicGame('home-19212a'), epicGame('sker-ritual-aac702')]);
    const { runner, claimed } = pickRunner();

    await pick(runner, Platforms.Epic, epicLink('sker-ritual-aac702'));

    expect(claimed).toEqual([[epicLink('sker-ritual-aac702')]]);
    expect(await getStorageItem('epicClaimAttempts')).toEqual({ [epicLink('sker-ritual-aac702')]: '2026-12-10T10:00:00.000Z' });
    expect((await readActivityLog()).at(-1)?.text).toBe('Epic Games: claiming store.epicgames.com/en-US/p/sker-ritual-aac702, picked in the popup');
  });

  it('claims a game tried less than a day ago, keeping the other attempts', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T10:00:00Z'));
    await setStorageItem('epicGames', [epicGame('home-19212a')]);
    await setStorageItem('epicClaimAttempts', {
      [epicLink('home-19212a')]: '2026-12-10T09:00:00.000Z',
      [epicLink('sker-ritual-aac702')]: '2026-12-10T08:00:00.000Z',
    });
    const { runner, claimed } = pickRunner();

    await pick(runner, Platforms.Epic, epicLink('home-19212a'));

    expect(claimed).toEqual([[epicLink('home-19212a')]]);
    expect(await getStorageItem('epicClaimAttempts')).toEqual({
      [epicLink('home-19212a')]: '2026-12-10T10:00:00.000Z',
      [epicLink('sker-ritual-aac702')]: '2026-12-10T08:00:00.000Z',
    });
  });

  // Runs and "Claim now" skip a game behind Epic's region gate; the card is
  // how a user tries it again (a VPN, a moved account).
  it('still claims a game a claim tab found unavailable in the region', async () => {
    await setStorageItem('epicGames', [epicGame('pinlody-midnight-gold-0befd9')]);
    await setStorageItem('epicUnavailable', ['p/pinlody-midnight-gold-0befd9']);
    const { runner, claimed } = pickRunner();

    await pick(runner, Platforms.Epic, epicLink('pinlody-midnight-gold-0befd9'));

    expect(claimed).toEqual([[epicLink('pinlody-midnight-gold-0befd9')]]);
  });

  // claimEpicGames and claimIndieGalaFreebies prune these records to the
  // games they're given: with one game, every other game's would go.
  it('leaves the claimed records of every other game alone', async () => {
    await setStorageItem('indieGalaCheck', true);
    await setStorageItem('epicGames', [epicGame('home-19212a'), epicGame('sker-ritual-aac702')]);
    await setStorageItem('epicClaimed', ['p/sker-ritual-aac702', 'p/last-weeks-game']);
    await setStorageItem('indieGalaGames', [listed(Platforms.IndieGala, LEAPER), listed(Platforms.IndieGala, 'https://freebies.indiegala.com/hoa')]);
    await setStorageItem('indieGalaClaimed', ['hoa', 'last-weeks-freebie']);
    const { runner, claimed } = pickRunner();

    await pick(runner, Platforms.Epic, epicLink('home-19212a'));
    await pick(runner, Platforms.IndieGala, LEAPER);

    expect(claimed).toEqual([[epicLink('home-19212a')], [LEAPER]]);
    expect(await getStorageItem('epicClaimed')).toEqual(['p/sker-ritual-aac702', 'p/last-weeks-game']);
    expect(await getStorageItem('indieGalaClaimed')).toEqual(['hoa', 'last-weeks-freebie']);
  });

  it('claims an IndieGala freebie and records the attempt', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T10:00:00Z'));
    await setStorageItem('indieGalaCheck', true);
    await setStorageItem('indieGalaGames', [listed(Platforms.IndieGala, LEAPER)]);
    // Claim tabs are skipped while signed out on a run; a pick is the
    // user's own request, like "Claim now".
    await setStorageItem('indieGalaLoggedIn', false);
    const { runner, claimed } = pickRunner();

    await pick(runner, Platforms.IndieGala, LEAPER);

    expect(claimed).toEqual([[LEAPER]]);
    expect(await getStorageItem('indieGalaClaimAttempts')).toEqual({ [LEAPER]: '2026-12-10T10:00:00.000Z' });
  });

  it("claims GOG's giveaway and records the attempt", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T10:00:00Z'));
    await setStorageItem('gogCheck', true);
    await setStorageItem('gogGames', [{ ...listed(Platforms.GOG, DEAD_AGE), title: 'Dead Age 2', claimed: false }]);
    await setStorageItem('gogClaimAttempt', { title: 'Dead Age 2', at: '2026-12-10T09:00:00.000Z' });
    const { runner, claimed } = pickRunner();

    await pick(runner, Platforms.GOG, DEAD_AGE);

    expect(claimed).toEqual([[DEAD_AGE]]);
    expect(await getStorageItem('gogClaimAttempt')).toEqual({ title: 'Dead Age 2', at: '2026-12-10T10:00:00.000Z' });
  });

  // The minimum rating picks for the user on a run; here the user picked.
  it("opens a Steam game's claim tab whatever its rating, and leaves the toolbar badge alone", async () => {
    await setStorageItem('steamMinPositivePercent', 95);
    await setStorageItem('steamGames', [listed(Platforms.Steam, STEAM_GAME)]);
    const reviewLookup = vi.fn(async () => new Response('', { status: 500 }));
    vi.stubGlobal('fetch', reviewLookup);
    const runner = Object.create(background);
    runner.wait = async () => {};
    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string, action: string) => { opened.push(`${action} ${url}`); };

    await pick(runner, Platforms.Steam, STEAM_GAME);

    expect(opened).toEqual([`claimGames ${STEAM_GAME}`]);
    expect(reviewLookup).not.toHaveBeenCalled();
    expect(fakeBrowser.action.setBadgeText).not.toHaveBeenCalled();
  });

  // So a run after list-only mode doesn't open it again that day.
  it('records the attempt of a picked Steam game', async () => {
    await setStorageItem('steamGames', [listed(Platforms.Steam, STEAM_GAME)]);
    const { runner, claimed } = pickRunner();

    await pick(runner, Platforms.Steam, STEAM_GAME);

    expect(claimed).toEqual([[STEAM_GAME]]);
    expect(Object.keys((await getStorageItem<Record<string, string>>('steamClaimAttempts')) ?? {})).toEqual([STEAM_GAME]);
  });

  it('refuses a link that is not in the store\'s list', async () => {
    await setStorageItem('epicGames', [epicGame('home-19212a')]);
    const { runner, claimed } = pickRunner();

    await pick(runner, Platforms.Epic, 'https://store.epicgames.com/en-US/p/something-else');
    await pick(runner, Platforms.Steam, epicLink('home-19212a'));

    expect(claimed).toEqual([]);
    expect((await readActivityLog()).at(-1)?.text).toBe('Steam: a game picked in the popup is not in its list, so not claimed');
  });

  it('refuses an upcoming game', async () => {
    await setStorageItem('epicGames', [{ ...epicGame('home-19212a'), future: true }]);
    const { runner, claimed } = pickRunner();

    await pick(runner, Platforms.Epic, epicLink('home-19212a'));

    expect(claimed).toEqual([]);
  });

  it('refuses Prime Gaming: its claims page claims every offer at once', async () => {
    await setStorageItem('primeGamingCheck', true);
    await setStorageItem('primeGamingGames', [listed(Platforms.PrimeGaming, PRIME_GAMING_HOME_URL)]);
    const { runner, claimed } = pickRunner();

    await pick(runner, Platforms.PrimeGaming, PRIME_GAMING_HOME_URL);

    expect(claimed).toEqual([]);
  });

  it('refuses a game already on the account', async () => {
    await setStorageItem('epicGames', [epicGame('home-19212a')]);
    await setStorageItem('epicClaimed', ['p/home-19212a']);
    await setStorageItem('steamGames', [listed(Platforms.Steam, STEAM_GAME, { claimed: true })]);
    const { runner, claimed } = pickRunner();

    await pick(runner, Platforms.Epic, epicLink('home-19212a'));
    await pick(runner, Platforms.Steam, STEAM_GAME);

    expect(claimed).toEqual([]);
  });

  it('opens no second tab for an Epic game whose claim tab is still open', async () => {
    await setStorageItem('epicGames', [epicGame('home-19212a')]);
    const { runner, claimed } = pickRunner(['p/home-19212a']);

    await pick(runner, Platforms.Epic, epicLink('home-19212a'));

    expect(claimed).toEqual([]);
  });

  it('refuses a store that is switched off or lacks its site access', async () => {
    await setStorageItem('epicCheck', false);
    await setStorageItem('indieGalaCheck', true);
    await setStorageItem('epicGames', [epicGame('home-19212a')]);
    await setStorageItem('indieGalaGames', [listed(Platforms.IndieGala, LEAPER)]);
    const { runner, claimed } = pickRunner();
    withAccess(runner, []);

    await pick(runner, Platforms.Epic, epicLink('home-19212a'));
    await pick(runner, Platforms.IndieGala, LEAPER);

    expect(claimed).toEqual([]);
  });

  // Runs claim outside list-only mode, and a pick alongside one could open the same claim tab.
  it('is refused during a run once list-only mode is off', async () => {
    await setStorageItem('listOnly', false);
    await setStorageItem('epicGames', [epicGame('home-19212a')]);
    const { runner, claimed } = pickRunner();
    runner.isRunInProgress = true;

    await pick(runner, Platforms.Epic, epicLink('home-19212a'));

    expect(claimed).toEqual([]);
    expect(await getStorageItem('epicClaimAttempts')).toBeNull();
  });

  // A list-only run opens no claim tab, so the two can't meet.
  it('claims while a list-only run is going', async () => {
    await setStorageItem('epicGames', [epicGame('home-19212a')]);
    const { runner, claimed } = pickRunner();
    runner.isRunInProgress = true;

    await pick(runner, Platforms.Epic, epicLink('home-19212a'));

    expect(claimed).toEqual([[epicLink('home-19212a')]]);
  });

  // Two quick clicks on two cards: both claim, one tab after the other, and
  // the second sees the first's tab (Epic opens no second tab for a game).
  it('takes picks one at a time, so a second click waits for the first', async () => {
    await setStorageItem('epicGames', [epicGame('home-19212a'), epicGame('sker-ritual-aac702')]);
    const { runner } = pickRunner();
    const events: string[] = [];
    let finishFirst = () => {};
    runner.claimGames = async (games: { link: string }[]) => {
      events.push(`start ${games[0].link}`);
      if (events.length === 1) await new Promise<void>((resolve) => { finishFirst = resolve; });
      events.push(`end ${games[0].link}`);
    };

    const first = pick(runner, Platforms.Epic, epicLink('home-19212a'));
    const second = pick(runner, Platforms.Epic, epicLink('sker-ritual-aac702'));
    await vi.waitFor(() => expect(events).toEqual([`start ${epicLink('home-19212a')}`]));
    finishFirst();
    await Promise.all([first, second]);

    expect(events).toEqual([
      `start ${epicLink('home-19212a')}`, `end ${epicLink('home-19212a')}`,
      `start ${epicLink('sker-ritual-aac702')}`, `end ${epicLink('sker-ritual-aac702')}`,
    ]);
  });

  // An Epic pick waits for its tab to close, which can take minutes: "Check
  // now" must still run meanwhile.
  it('leaves the run flag alone, so "Check now" runs alongside', async () => {
    await setStorageItem('epicGames', [epicGame('home-19212a')]);
    const { runner } = pickRunner();
    let flagWhileClaiming: boolean | undefined;
    runner.claimGames = async () => { flagWhileClaiming = runner.isRunInProgress; };

    await pick(runner, Platforms.Epic, epicLink('home-19212a'));

    expect(flagWhileClaiming).toBe(false);
  });

  it("answers a card's Claim at once while its tab is still open", async () => {
    await setStorageItem('epicGames', [epicGame('home-19212a')]);
    const { runner } = pickRunner();
    let finish = () => {};
    let started = false;
    runner.claimGames = async () => { started = true; await new Promise<void>((resolve) => { finish = resolve; }); };

    await expect(runner.answerMessage({
      target: 'background', action: 'claimListedGame', data: { platform: Platforms.Epic, link: epicLink('home-19212a') },
    })).resolves.toBeUndefined();
    await vi.waitFor(() => expect(started).toBe(true));
    finish();
  });

  it('frees the queue and the flag when a pick fails', async () => {
    await setStorageItem('epicGames', [epicGame('home-19212a'), epicGame('sker-ritual-aac702')]);
    const { runner, claimed } = pickRunner();
    const claimOne = runner.claimGames;
    runner.claimGames = async () => { throw new Error('tab failed'); };

    await expect(runner.claimListedGame({ platform: Platforms.Epic, link: epicLink('home-19212a') })).rejects.toThrow('tab failed');
    runner.claimGames = claimOne;
    await pick(runner, Platforms.Epic, epicLink('sker-ritual-aac702'));

    expect(runner.isRunInProgress).toBe(false);
    expect(claimed).toEqual([[epicLink('sker-ritual-aac702')]]);
  });
});

// Content scripts send their changes to the pending codes here, so
// changes from several tabs are made one at a time.
describe('pending codes a content script or the popup changes', () => {
  const entry = {
    code: 'ABC123',
    platform: 'GOG',
    title: 'Some Game',
    redeemUrl: 'https://www.gog.com/redeem/ABC123',
    addedAt: '2026-12-11T00:00:00.000Z',
  };
  const send = (data: unknown) =>
    Object.create(background).handleMessage({ target: 'background', action: 'pendingRedemption', data }, { url: 'https://www.gog.com/redeem' } as never);

  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('stores what is added and removes it again, answering true each time', async () => {
    await expect(send({ add: entry })).resolves.toBe(true);
    expect(await getStorageItem('pendingRedemptions')).toEqual([entry]);

    await expect(send({ remove: 'ABC123' })).resolves.toBe(true);
    expect(await getStorageItem('pendingRedemptions')).toEqual([]);
  });

  it('keeps every code when several tabs add at once', async () => {
    await Promise.all(['AAA', 'BBB', 'CCC'].map((code) => send({ add: { ...entry, code } })));

    const stored = await getStorageItem<{ code: string }[]>('pendingRedemptions');
    expect(stored?.map((item) => item.code)).toEqual(['AAA', 'BBB', 'CCC']);
  });

  it('turns down what is no entry', async () => {
    await expect(send({ add: { code: 'ABC123' } })).resolves.toBe(false);
    await expect(send({ remove: 42 })).resolves.toBe(false);
    await expect(send('junk')).resolves.toBe(false);

    expect(await getStorageItem('pendingRedemptions')).toBeNull();
  });
});

// A claim tab on Steam's age check asks the background to press
// the page's own View Page button.
describe("a Steam claim tab on Steam's age check", () => {
  const AGE_CHECK = 'https://store.steampowered.com/agecheck/app/204450/?snr=1_7_7_2300_150_1';

  beforeEach(() => {
    fakeBrowser.reset();
  });

  function ageCheckRunner(outcome: string) {
    const runner = Object.create(background);
    const tabs: number[] = [];
    runner.steamPassAgeCheck = async (tabId: number) => { tabs.push(tabId); return outcome; };
    return { runner, tabs };
  }

  it('answers it in that tab and logs it', async () => {
    const { runner, tabs } = ageCheckRunner('sent');

    const answer = await runner.handleMessage({ target: 'background', action: 'steamPassAgeCheck' }, { url: AGE_CHECK, tab: { id: 7 } } as never);

    expect(answer).toBe('sent');
    expect(tabs).toEqual([7]);
    expect((await readActivityLog()).at(-1)?.text).toBe("Steam claim store.steampowered.com/agecheck/app/204450/: answered Steam's age check");
  });

  it('logs an age check it could not answer', async () => {
    const { runner } = ageCheckRunner('no-form');

    await runner.handleMessage({ target: 'background', action: 'steamPassAgeCheck' }, { url: AGE_CHECK, tab: { id: 7 } } as never);

    expect((await readActivityLog()).at(-1)?.text).toBe("Steam claim store.steampowered.com/agecheck/app/204450/: Steam's age check not answered (no-form)");
  });

  it.each([
    ['a Steam page that is no age check', { url: 'https://store.steampowered.com/app/204450/', tab: { id: 7 } }],
    ['another site', { url: 'https://example.com/agecheck/app/204450/', tab: { id: 7 } }],
    ['no tab', { url: AGE_CHECK }],
  ])('runs nothing for %s', async (_case, sender) => {
    const { runner, tabs } = ageCheckRunner('sent');

    const answer = await runner.handleMessage({ target: 'background', action: 'steamPassAgeCheck' }, sender as never);

    expect(answer).toBe('failed');
    expect(tabs).toEqual([]);
  });
});

describe('skip rules', () => {
  const CLEAN = 'https://store.steampowered.com/app/30/Clean_Game/';
  const MATURE = 'https://store.steampowered.com/app/40/Mature_Game/';
  const searchPage = `<div id="application_config" data-config="{&quot;COUNTRY&quot;:&quot;SI&quot;}"></div>
    <div id="search_result_container">
    <a class="search_result_row" href="${CLEAN}?snr=1" data-ds-tagids="[19]"><span class="title">Clean Game</span></a>
    <a class="search_result_row" href="${MATURE}?snr=1" data-ds-tagids="[19]" data-ds-descids="[2,5]"><span class="title">Mature Game</span></a>
  </div>`;

  type Route = (url: string) => Response | undefined;
  function stubSteam(route: Route = () => undefined) {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      const routed = route(url);
      if (routed) return routed;
      if (url.includes('/dynamicstore/userdata/')) return new Response(JSON.stringify({ rgOwnedApps: [] }), { status: 200 });
      if (url.includes('/search/')) return new Response(searchPage, { status: 200 });
      throw new Error(`unexpected request ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  function claimRecorder() {
    const runner = Object.create(background);
    const claimed: string[] = [];
    runner.claimGames = async (games: { title: string }[]) => { claimed.push(...games.map((g) => g.title)); };
    return { runner, claimed };
  }

  const lastLogs = async (count: number) => (await readActivityLog()).slice(-count).map((entry) => entry.text);
  const storedSteam = async () => (await getStorageItem<{ title: string; traits?: object }[]>('steamGames')) ?? [];

  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("stores what Steam's search page says about each game, with no rule on", async () => {
    stubSteam();
    const { runner, claimed } = claimRecorder();

    await runner.getSteamGamesList(true);

    expect((await storedSteam()).map((game) => game.traits)).toEqual([
      { tagIds: [19], contentDescriptorIds: [] },
      { tagIds: [19], contentDescriptorIds: [2, 5] },
    ]);
    expect(claimed).toEqual(['Clean Game', 'Mature Game']);
  });

  it('claims only the games no rule skips, and logs the others without trying them', async () => {
    await setStorageItem('skipMature', true);
    stubSteam();
    const { runner, claimed } = claimRecorder();

    await runner.getSteamGamesList(true);

    expect(claimed).toEqual(['Clean Game']);
    expect(Object.keys((await getStorageItem<Record<string, string>>('steamClaimAttempts')) ?? {})).toEqual([CLEAN]);
    expect(await lastLogs(1)).toEqual(['Steam: 1 game skipped by your rules (mature content)']);
  });

  it('skips games on "Claim now" too', async () => {
    await setStorageItem('skipMature', true);
    stubSteam();
    const { runner, claimed } = claimRecorder();

    await runner.getSteamGamesList(true, true);

    expect(claimed).toEqual(['Clean Game']);
  });

  it('looks up the ratings while a minimum rating is on, through the time-limited store fetch', async () => {
    await setStorageItem('steamMinPositivePercent', 70);
    const fetchMock = stubSteam((url) => {
      if (url.includes('/app/')) return new Response('<html></html>', { status: 200 });
      if (url.includes('/appreviews/30')) return new Response(JSON.stringify({ success: 1, query_summary: { total_positive: 90, total_reviews: 100 } }), { status: 200 });
      if (url.includes('/appreviews/40')) return new Response(JSON.stringify({ success: 1, query_summary: { total_positive: 50, total_reviews: 100 } }), { status: 200 });
      return undefined;
    });
    const { runner, claimed } = claimRecorder();

    await runner.getSteamGamesList(true);

    expect(claimed).toEqual(['Clean Game']);
    expect((await storedSteam()).map((game) => (game.traits as { positivePercent?: number }).positivePercent)).toEqual([90, 50]);
    const pageCall = fetchMock.mock.calls.find(([input]) => String(input) === 'https://store.steampowered.com/app/30/');
    expect(pageCall?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("asks Steam's API about AI disclosures in the visitor's country, while that rule is on and granted", async () => {
    await setStorageItem('skipAiDisclosed', true);
    const fetchMock = stubSteam((url) => isOnHost(url, 'api.steampowered.com')
        ? new Response(JSON.stringify({ response: { store_items: [
            { appid: 30, success: 1, extra_details: { content_survey_ai_notes: 'We used AI-generated art.' } },
            { appid: 40, success: 1, extra_details: {} },
          ] } }), { status: 200 })
        : undefined);
    const { runner, claimed } = claimRecorder();
    withAccess(runner, ['steamApi']);

    await runner.getSteamGamesList(true);

    expect(claimed).toEqual(['Mature Game']);
    const apiCall = fetchMock.mock.calls.find(([input]) => isOnHost(String(input), 'api.steampowered.com'));
    const input = JSON.parse(new URL(String(apiCall?.[0])).searchParams.get('input_json') ?? '{}');
    expect(input.context).toEqual({ language: 'english', country_code: 'SI' });
    expect(await lastLogs(1)).toEqual(['Steam: 1 game skipped by your rules (AI disclosure)']);
  });

  it("doesn't ask about AI disclosures without access to Steam's API", async () => {
    await setStorageItem('skipAiDisclosed', true);
    const fetchMock = stubSteam();
    const { runner, claimed } = claimRecorder();
    withAccess(runner, []);

    await runner.getSteamGamesList(true);

    expect(claimed).toEqual(['Clean Game', 'Mature Game']);
    expect(fetchMock.mock.calls.some(([input]) => isOnHost(String(input), 'api.steampowered.com'))).toBe(false);
  });

  it('claims the games and says so when a lookup fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await setStorageItem('skipAiDisclosed', true);
    stubSteam((url) => isOnHost(url, 'api.steampowered.com') ? new Response('', { status: 403 }) : undefined);
    const { runner, claimed } = claimRecorder();
    withAccess(runner, ['steamApi']);

    await runner.getSteamGamesList(true);

    expect(claimed).toEqual(['Clean Game', 'Mature Game']);
    expect(await lastLogs(1)).toEqual(['Steam: the AI disclosure lookup failed, so no game was skipped for it']);
  });

  it('looks each game up once while it stays listed', async () => {
    await setStorageItem('steamMinPositivePercent', 70);
    const fetchMock = stubSteam((url) => {
      if (url.includes('/app/')) return new Response('<html></html>', { status: 200 });
      if (url.includes('/appreviews/')) return new Response(JSON.stringify({ success: 1, query_summary: { total_positive: 90, total_reviews: 100 } }), { status: 200 });
      return undefined;
    });
    const { runner } = claimRecorder();

    await runner.getSteamGamesList(false);
    await runner.getSteamGamesList(false);

    expect(fetchMock.mock.calls.filter(([input]) => String(input).includes('/appreviews/'))).toHaveLength(2);
  });

  it('logs the same skipped games once a day', async () => {
    await setStorageItem('skipMature', true);
    stubSteam();
    const { runner } = claimRecorder();

    await runner.getSteamGamesList(true);
    await runner.getSteamGamesList(true);

    const skipLines = (await readActivityLog()).filter((entry) => entry.text.includes('skipped by your rules'));
    expect(skipLines).toHaveLength(1);
  });

  describe("a Steam store tab's listing, when the background couldn't read the page", () => {
    const tabGames = [
      { title: 'Clean Game', platform: Platforms.Steam, link: CLEAN, img: '', traits: { tagIds: [19], contentDescriptorIds: [] } },
      { title: 'Mature Game', platform: Platforms.Steam, link: MATURE, img: '', traits: { tagIds: [19], contentDescriptorIds: [2, 5] } },
    ];
    const listedByTab = (runner: typeof background) =>
      runner.handleMessage({ target: 'background', action: 'claimFreeGames', data: { freeGames: tabGames } });

    it('claims only the games no rule skips, and keeps what it learned for the popup', async () => {
      await setStorageItem('skipMature', true);
      const { runner, claimed } = claimRecorder();
      withAccess(runner, []);

      await listedByTab(runner);

      expect(claimed).toEqual(['Clean Game']);
      expect((await storedSteam()).map((game) => game.traits)).toEqual([tabGames[0].traits, tabGames[1].traits]);
      expect(await lastLogs(1)).toEqual(['Steam: 1 game skipped by your rules (mature content)']);
    });

    it('looks up the ratings while a minimum rating is on', async () => {
      await setStorageItem('steamMinPositivePercent', 70);
      stubSteam((url) => {
        if (url.includes('/app/')) return new Response('<html></html>', { status: 200 });
        if (url.includes('/appreviews/30')) return new Response(JSON.stringify({ success: 1, query_summary: { total_positive: 90, total_reviews: 100 } }), { status: 200 });
        if (url.includes('/appreviews/40')) return new Response(JSON.stringify({ success: 1, query_summary: { total_positive: 50, total_reviews: 100 } }), { status: 200 });
        return undefined;
      });
      const { runner, claimed } = claimRecorder();
      withAccess(runner, []);

      await listedByTab(runner);

      expect(claimed).toEqual(['Clean Game']);
    });
  });

  describe("a card's Claim outside list-only mode", () => {
    const steamGame = (link: string, traits: object) => ({ title: link.split('/').at(-2), platform: Platforms.Steam, link, img: '', traits });

    function pickRunner() {
      const runner = Object.create(background);
      const claimed: string[] = [];
      runner.claimGames = async (games: { link: string }[]) => { claimed.push(...games.map((g) => g.link)); };
      return { runner, claimed };
    }

    const pick = (runner: typeof background, link: string) =>
      runner.handleMessage({ target: 'background', action: 'claimListedGame', data: { platform: Platforms.Steam, link } });

    beforeEach(async () => {
      await setStorageItem('skipMature', true);
      await setStorageItem('steamGames', [steamGame(CLEAN, { contentDescriptorIds: [] }), steamGame(MATURE, { contentDescriptorIds: [2] })]);
    });

    it('claims a game the rules skip', async () => {
      const { runner, claimed } = pickRunner();

      await pick(runner, MATURE);

      expect(claimed).toEqual([MATURE]);
      expect(Object.keys((await getStorageItem<Record<string, string>>('steamClaimAttempts')) ?? {})).toEqual([MATURE]);
    });

    // A run may have tried it less than a day ago, or the first run may still be waiting.
    it('claims a game no rule skips too', async () => {
      const { runner, claimed } = pickRunner();

      await pick(runner, CLEAN);

      expect(claimed).toEqual([CLEAN]);
    });

    it('refuses while a run is going', async () => {
      const { runner, claimed } = pickRunner();
      runner.isRunInProgress = true;

      await pick(runner, MATURE);

      expect(claimed).toEqual([]);
      expect(await lastLogs(1)).toEqual(['Steam: a game picked in the popup was not claimed, a run is going']);
    });
  });

  // Epic's list or a claim tab can be wrong for the account (a VPN, an account from another
  // country), so its card lets the user try.
  describe("a card's Claim on an Epic game not available in the region", () => {
    const PINLODY = epicLink('pinlody-midnight-gold-0befd9');
    const OPEN = epicLink('contractor-1b1b57');

    function pickRunner() {
      const runner = Object.create(background);
      const claimed: string[] = [];
      runner.claimGames = async (games: { link: string }[]) => { claimed.push(...games.map((g) => g.link)); };
      runner.openEpicProductKeys = async () => new Set();
      return { runner, claimed };
    }

    const pick = (runner: typeof background, link: string) =>
      runner.handleMessage({ target: 'background', action: 'claimListedGame', data: { platform: Platforms.Epic, link } });
    const epicGame = (link: string, extra: object = {}) => ({ title: link, platform: Platforms.Epic, link, img: '', ...extra });

    it("claims one Epic's list blocks here", async () => {
      await setStorageItem('epicGames', [epicGame(PINLODY, { unavailable: true }), epicGame(OPEN)]);
      const { runner, claimed } = pickRunner();

      await pick(runner, PINLODY);

      expect(claimed).toEqual([PINLODY]);
    });

    it('claims one a claim tab found behind the region gate', async () => {
      await setStorageItem('epicGames', [epicGame(PINLODY), epicGame(OPEN)]);
      await setStorageItem('epicUnavailable', ['p/pinlody-midnight-gold-0befd9']);
      const { runner, claimed } = pickRunner();

      await pick(runner, PINLODY);

      expect(claimed).toEqual([PINLODY]);
    });

    it('claims an available one too', async () => {
      await setStorageItem('epicGames', [epicGame(PINLODY, { unavailable: true }), epicGame(OPEN)]);
      const { runner, claimed } = pickRunner();

      await pick(runner, OPEN);

      expect(claimed).toEqual([OPEN]);
    });
  });

  it("leaves skipped games out of list-only mode's waiting count", async () => {
    await setStorageItem('listOnly', true);
    await setStorageItem('skipMature', true);
    await setStorageItem('steamGames', [
      { title: 'Clean', platform: Platforms.Steam, link: CLEAN, img: '', traits: { contentDescriptorIds: [] } },
      { title: 'Mature', platform: Platforms.Steam, link: MATURE, img: '', traits: { contentDescriptorIds: [2] } },
    ]);
    await setStorageItem('steamCheck', true);
    const runner = Object.create(background);
    withAccess(runner, []);

    const result = await runner.readRunResult();

    expect(result.waitingCount).toBe(1);
  });
});

describe('a sign-out in list-only mode', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("needs the user only for a day after that store's card was claimed", async () => {
    const runner = Object.create(background);
    withAccess(runner, []);
    await setStorageItem('steamCheck', true);
    await setStorageItem('steamLoggedIn', false);

    expect((await runner.readRunResult()).needsYou).toBe(true);

    await setStorageItem('listOnly', true);
    expect((await runner.readRunResult()).needsYou).toBe(false);

    await setStorageItem('cardClaimAt', { [Platforms.Steam]: new Date().toISOString() });
    expect((await runner.readRunResult()).needsYou).toBe(true);
  });
});

describe('a code that waits to be redeemed', () => {
  const waiting = { code: 'AAAA-BBBB', platform: 'GOG', title: 'A game', redeemUrl: 'https://example.com/redeem', addedAt: '2026-12-19T10:00:00.000Z' };

  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('keeps needsYou true with no store problem, and clears it with the list', async () => {
    const runner = Object.create(background);
    withAccess(runner, []);
    await setStorageItem('pendingRedemptions', [waiting]);

    expect((await runner.readRunResult()).needsYou).toBe(true);

    await setStorageItem('pendingRedemptions', []);

    expect((await runner.readRunResult()).needsYou).toBe(false);
  });
});

describe('claim warnings after an update, and a store switched off', () => {
  const warnAt = (platform: Platforms, stage: 'check' | 'claim') =>
    recordHealthError(platform, 'captcha', 'x', new Date(), stage);
  const healthOf = async (platform: Platforms, stage: 'check' | 'claim') =>
    await getStorageItem<PlatformHealth>(healthKey(platform, stage));
  const badge = () => vi.mocked(fakeBrowser.action.setBadgeText as never) as unknown as ReturnType<typeof vi.fn>;
  const lastBadgeText = () => badge().mock.calls.at(-1)?.[0]?.text;

  beforeEach(() => {
    fakeBrowser.reset();
  });

  describe('the update', () => {
    const updateRunner = () => Object.create(background);

    // Fab's too: a reload of the 4.4 test build kept a "Store changed" from before the licence-agreement fix (Dec 21 2026).
    it('sets aside the Epic, Steam and Fab claim warnings, leaves check warnings, and logs it', async () => {
      await warnAt(Platforms.Epic, 'claim');
      await warnAt(Platforms.Steam, 'claim');
      await warnAt(Platforms.Fab, 'claim');
      await warnAt(Platforms.Epic, 'check');

      await updateRunner().handleInstall({ reason: 'update', previousVersion: '4.3.3' });

      expect((await healthOf(Platforms.Epic, 'claim'))?.dismissedWhy).toBe('update');
      expect((await healthOf(Platforms.Steam, 'claim'))?.dismissedWhy).toBe('update');
      expect((await healthOf(Platforms.Fab, 'claim'))?.dismissedWhy).toBe('update');
      expect((await healthOf(Platforms.Epic, 'check'))?.dismissedAt).toBeUndefined();
      expect((await readActivityLog()).map((entry) => entry.text)).toContain('claim warnings from 4.3.3 set aside after the update');
    });

    it('logs nothing about it when there is nothing to set aside', async () => {
      await updateRunner().handleInstall({ reason: 'update', previousVersion: '4.3.3' });

      expect((await readActivityLog()).map((entry) => entry.text)).toEqual([`updated from 4.3.3 to ${fakeBrowser.runtime.getManifest().version}`]);
    });

    it('shows the update text when nothing needs the user', async () => {
      await warnAt(Platforms.Epic, 'claim');

      await updateRunner().handleInstall({ reason: 'update', previousVersion: '4.3.3' });

      expect(lastBadgeText()).toBe(t('badgeUpdated'));
    });

    it('shows "!" when a check warning still needs the user', async () => {
      await warnAt(Platforms.Epic, 'check');

      await updateRunner().handleInstall({ reason: 'update', previousVersion: '4.3.3' });

      expect(lastBadgeText()).toBe('!');
    });

    it('shows "!" for a recorded sign-out', async () => {
      await setStorageItem('epicLoggedIn', false);

      await updateRunner().handleInstall({ reason: 'update', previousVersion: '4.3.3' });

      expect(lastBadgeText()).toBe('!');
    });

    it('shows the update text when the run result cannot be worked out', async () => {
      const runner = updateRunner();
      runner.readRunResult = async () => { throw new Error('boom'); };

      await runner.handleInstall({ reason: 'update', previousVersion: '4.3.3' });

      expect(lastBadgeText()).toBe(t('badgeUpdated'));
    });

    it('sets the second record aside when the first fails', async () => {
      await warnAt(Platforms.Steam, 'claim');
      vi.spyOn(health, 'setAsideHealth').mockRejectedValueOnce(new Error('quota'));

      await updateRunner().handleInstall({ reason: 'update', previousVersion: '4.3.3' });

      expect((await healthOf(Platforms.Steam, 'claim'))?.dismissedWhy).toBe('update');
      const log = (await readActivityLog()).map((entry) => entry.text);
      expect(log).toContainEqual(expect.stringMatching(/^error in setAsideClaimWarningsAfterUpdate/));
      expect(log).toContain('claim warnings from 4.3.3 set aside after the update');
    });

    it('goes on with the update when setting aside fails, and logs the error', async () => {
      const runner = updateRunner();
      const uninstall = vi.spyOn(fakeBrowser.runtime, 'setUninstallURL' as never).mockResolvedValue(undefined as never);
      uninstall.mockClear();
      vi.spyOn(health, 'setAsideHealth').mockRejectedValueOnce(new Error('quota'));

      await runner.handleInstall({ reason: 'update', previousVersion: '4.3.3' });

      expect(uninstall).toHaveBeenCalledTimes(1);
      expect((await readActivityLog()).map((entry) => entry.text)).toContainEqual(expect.stringMatching(/^error in setAsideClaimWarningsAfterUpdate/));
    });
  });

  describe('the storage listener', () => {
    function listenerRunner() {
      const runner = Object.create(background);
      for (const name of ['handleCounterChange', 'handleNotifySwitch', 'handlePrimeSwitchOn', 'handleStoreSwitchOff']) {
        runner[name] = vi.fn().mockResolvedValue(undefined);
      }
      return runner;
    }

    it('still calls the counter, notify and Prime handlers under their conditions', async () => {
      const runner = listenerRunner();

      await runner.handleStorageChange({
        counter: { newValue: 2, oldValue: 1 },
        notifyNewGames: { newValue: true },
        primeGamingCheck: { newValue: true, oldValue: false },
      }, 'local');

      expect(runner.handleCounterChange).toHaveBeenCalledTimes(1);
      expect(runner.handleNotifySwitch).toHaveBeenCalledWith(true);
      expect(runner.handlePrimeSwitchOn).toHaveBeenCalledTimes(1);
      expect(runner.handleStoreSwitchOff).not.toHaveBeenCalled();
    });

    it('calls none of them for another area, or for Prime that was on already', async () => {
      const runner = listenerRunner();

      await runner.handleStorageChange({ counter: { newValue: 2 }, steamCheck: { newValue: false } }, 'sync');
      await runner.handleStorageChange({ primeGamingCheck: { newValue: true, oldValue: true } }, 'local');

      expect(runner.handleCounterChange).not.toHaveBeenCalled();
      expect(runner.handlePrimeSwitchOn).not.toHaveBeenCalled();
      expect(runner.handleStoreSwitchOff).not.toHaveBeenCalled();
    });
  });

  describe('an Epic sign-in that turned into a sign-out', () => {
    const changed = async (newValue: unknown, oldValue: unknown) => {
      await Object.create(background).handleStorageChange({ epicLoggedIn: { newValue, oldValue } }, 'local');
    };

    it('is recorded with its time', async () => {
      await setStorageItem('epicSignOuts', null);

      await changed(false, true);

      const record = await getStorageItem<string[]>('epicSignOuts');
      expect(record).toHaveLength(1);
      expect(Date.now() - Date.parse(record![0])).toBeLessThan(60_000);
    });

    // The 12-hour recheck clears the stored sign-out before its tab reads the header again: a sign-out
    // found then was already recorded.
    it('is not recorded from no answer, or from a sign-out stored again', async () => {
      await setStorageItem('epicSignOuts', null);

      await changed(false, null);
      await changed(false, undefined);
      await changed(false, false);
      await changed(true, false);

      expect(await getStorageItem('epicSignOuts')).toBeNull();
    });
  });

  describe('a store switched off', () => {
    const flags = [
      ['steamCheck', Platforms.Steam],
      ['epicCheck', Platforms.Epic],
      ['fabCheck', Platforms.Fab],
      ['gogCheck', Platforms.GOG],
      ['indieGalaCheck', Platforms.IndieGala],
      ['primeGamingCheck', Platforms.PrimeGaming],
    ] as const;

    const changed = async (key: string, newValue: boolean, oldValue: boolean) => {
      await Object.create(background).handleStorageChange({ [key]: { newValue, oldValue } }, 'local');
    };

    it.each(flags)('%s going false sets aside both its records', async (key, platform) => {
      await warnAt(platform, 'check');
      await warnAt(platform, 'claim');

      await changed(key, false, true);

      expect((await healthOf(platform, 'check'))?.dismissedWhy).toBe('storeOff');
      expect((await healthOf(platform, 'claim'))?.dismissedWhy).toBe('storeOff');
      expect((await readActivityLog()).map((entry) => entry.text)).toContain(`${platform} warnings set aside: its switch went off`);
    });

    it.each(flags)('%s going true sets nothing aside', async (key, platform) => {
      await warnAt(platform, 'check');
      await warnAt(platform, 'claim');

      await changed(key, true, false);

      expect((await healthOf(platform, 'check'))?.dismissedAt).toBeUndefined();
      expect((await healthOf(platform, 'claim'))?.dismissedAt).toBeUndefined();
    });

    // Fab is a store under Epic: Epic's switch going off turns it off too.
    it("epicCheck going false sets Fab's records aside as well", async () => {
      await setStorageItem('fabCheck', true);
      await warnAt(Platforms.Fab, 'check');
      await warnAt(Platforms.Fab, 'claim');

      await changed('epicCheck', false, true);

      expect((await healthOf(Platforms.Fab, 'check'))?.dismissedWhy).toBe('storeOff');
      expect((await healthOf(Platforms.Fab, 'claim'))?.dismissedWhy).toBe('storeOff');
      const lines = (await readActivityLog()).map((entry) => entry.text);
      expect(lines).toContain("Fab warnings set aside: Epic's switch went off");
      expect(lines).not.toContain('Fab warnings set aside: its switch went off');
    });

    it('sets Fab aside once when Epic and Fab go off in one change', async () => {
      const runner = Object.create(background);
      runner.handleStoreSwitchOff = vi.fn().mockResolvedValue(undefined);

      await runner.handleStorageChange({ epicCheck: { newValue: false, oldValue: true }, fabCheck: { newValue: false, oldValue: true } }, 'local');

      expect(runner.handleStoreSwitchOff.mock.calls).toEqual([[Platforms.Epic], [Platforms.Fab]]);
    });

    it('leaves the other stores alone and logs nothing when nothing was set aside', async () => {
      await warnAt(Platforms.Steam, 'claim');

      await changed('gogCheck', false, true);

      expect((await healthOf(Platforms.Steam, 'claim'))?.dismissedAt).toBeUndefined();
      expect(await readActivityLog()).toEqual([]);
    });

    it('clears a "!" that came from a recorded sign-out of the store switched off', async () => {
      await setStorageItem('gogLoggedIn', false);
      await setStorageItem('gogCheck', true);
      const runner = Object.create(background);
      await runner.showRunResult();
      expect(lastBadgeText()).toBe('!');
      await setStorageItem('gogCheck', false);

      await runner.handleStoreSwitchOff(Platforms.GOG);

      expect(lastBadgeText()).not.toBe('!');
      expect(await readActivityLog()).toEqual([]);
    });

    it('sets the second record aside when the first fails', async () => {
      await warnAt(Platforms.Epic, 'claim');
      vi.spyOn(health, 'setAsideHealth').mockRejectedValueOnce(new Error('quota'));

      await Object.create(background).handleStoreSwitchOff(Platforms.Epic);

      expect((await healthOf(Platforms.Epic, 'claim'))?.dismissedWhy).toBe('storeOff');
      expect((await readActivityLog()).map((entry) => entry.text)).toContainEqual(expect.stringMatching(/^error in handleStoreSwitchOff/));
    });

    it('logs a failure and does not throw', async () => {
      const runner = Object.create(background);
      runner.showRunResult = async () => { throw new Error('boom'); };
      await warnAt(Platforms.Epic, 'claim');

      await expect(runner.handleStoreSwitchOff(Platforms.Epic)).resolves.toBeUndefined();

      expect((await readActivityLog()).map((entry) => entry.text)).toContainEqual(expect.stringMatching(/^error in handleStoreSwitchOff/));
    });

    it('works the badge out again outside a run, not during one', async () => {
      const runner = Object.create(background);
      const shown = vi.spyOn(runner, 'showRunResult').mockResolvedValue(undefined);
      await warnAt(Platforms.Epic, 'claim');

      runner.isRunInProgress = true;
      await runner.handleStoreSwitchOff(Platforms.Epic);
      expect(shown).not.toHaveBeenCalled();

      await warnAt(Platforms.Steam, 'claim');
      runner.isRunInProgress = false;
      await runner.handleStoreSwitchOff(Platforms.Steam);
      expect(shown).toHaveBeenCalledTimes(1);
    });
  });
});

describe('dismissHealthWarning', () => {
  const warnAt = (platform: Platforms, stage: 'check' | 'claim') =>
    recordHealthError(platform, 'captcha', 'x', new Date(), stage);
  const healthOf = async (platform: Platforms, stage: 'check' | 'claim') =>
    await getStorageItem<PlatformHealth>(healthKey(platform, stage));
  const dismiss = (data: unknown, runner = Object.create(background)) =>
    runner.handleMessage({ target: 'background', action: 'dismissHealthWarning', data });

  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('sets aside both stages of the store, leaves the others, and logs it', async () => {
    await warnAt(Platforms.Epic, 'check');
    await warnAt(Platforms.Epic, 'claim');
    await warnAt(Platforms.Steam, 'claim');

    await dismiss({ platform: Platforms.Epic });

    expect((await healthOf(Platforms.Epic, 'check'))?.dismissedWhy).toBe('dismissed');
    expect((await healthOf(Platforms.Epic, 'claim'))?.dismissedWhy).toBe('dismissed');
    expect((await healthOf(Platforms.Steam, 'claim'))?.dismissedAt).toBeUndefined();
    expect((await readActivityLog()).map((entry) => entry.text)).toContain(`${Platforms.Epic} warning dismissed`);
  });

  it('keeps an error newer than the one the dialog showed', async () => {
    const shown = await recordHealthError(Platforms.Epic, 'captcha', 'x', new Date(Date.now() - 60_000), 'claim');
    await warnAt(Platforms.Epic, 'check');

    await dismiss({ platform: Platforms.Epic, at: shown.lastError?.at });

    expect((await healthOf(Platforms.Epic, 'claim'))?.dismissedWhy).toBe('dismissed');
    expect((await healthOf(Platforms.Epic, 'check'))?.dismissedAt).toBeUndefined();
  });

  it.each([{ platform: 'Nope' }, { platform: 5 }, {}, undefined])('ignores %j', async (data) => {
    await warnAt(Platforms.Epic, 'claim');

    await dismiss(data);

    expect((await healthOf(Platforms.Epic, 'claim'))?.dismissedAt).toBeUndefined();
    expect(await readActivityLog()).toEqual([]);
  });

  it('works the badge out again outside a run, not during one', async () => {
    const runner = Object.create(background);
    const shown = vi.spyOn(runner, 'showRunResult').mockResolvedValue(undefined);
    await warnAt(Platforms.Epic, 'claim');

    runner.isRunInProgress = true;
    await dismiss({ platform: Platforms.Epic }, runner);
    expect(shown).not.toHaveBeenCalled();

    runner.isRunInProgress = false;
    await dismiss({ platform: Platforms.Epic }, runner);
    expect(shown).toHaveBeenCalledTimes(1);
  });
});

describe('claim warning of a game that is gone or settled', () => {
  const CLAIM_KEY = healthKey(Platforms.Epic, 'claim');
  const STEAM_CLAIM_KEY = healthKey(Platforms.Steam, 'claim');
  const STEAM_PAGE = (ids: number[]) => `<div id="search_result_container">${ids.map((id) =>
    `<a class="search_result_row" href="https://store.steampowered.com/app/${id}/G/"><span class="title">G${id}</span></a>`).join('')}</div>`;

  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function epicRunner() {
    const runner = Object.create(background);
    runner.fetchStore = (input: RequestInfo | URL, init?: RequestInit) => fetchWithRetry(input, init, []);
    runner.claimGames = async () => {};
    runner.openEpicProductKeys = async () => new Set();
    return runner;
  }

  const claimHealth = async (key = CLAIM_KEY) => await getStorageItem<PlatformHealth>(key);
  const warn = (problem: 'captcha' | 'notFree' | 'unfinished', game?: string) =>
    recordHealthError(Platforms.Epic, problem, 'x', new Date(), 'claim', game);

  describe('Epic, list only', () => {
    it('sets aside the warning of a game that is no longer listed', async () => {
      vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer('home-19212a') }));
      await warn('captcha', 'p/last-weeks-game');

      await epicRunner().getEpicGamesList(false);

      expect((await claimHealth())?.dismissedWhy).toBe('gameGone');
      expect((await readActivityLog()).at(-1)?.text).toBe('Epic Games claim warning set aside: its game (p/last-weeks-game) is no longer listed or is settled');
    });

    it.each([
      ['claimed', async () => setStorageItem('epicClaimed', ['p/home-19212a'])],
      ['unavailable here', async () => setStorageItem('epicUnavailable', ['p/home-19212a'])],
    ])('sets aside the warning of a listed game that is %s', async (_name, settle) => {
      vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer('home-19212a') }));
      await settle();
      await warn('unfinished', 'p/home-19212a');

      await epicRunner().getEpicGamesList(false);

      expect((await claimHealth())?.dismissedWhy).toBe('gameGone');
    });

    it('sets aside the warning of a listed game Epic marks not available', async () => {
      vi.stubGlobal('fetch', epicSources({
        curated: curatedAnswer('bread-and-fred-1db362'),
        sales: blockedSalesAnswer({ 'bread-and-fred-1db362': ['BR'] }),
        country: 'BR',
      }));
      await warn('captcha', 'p/bread-and-fred-1db362');

      await epicRunner().getEpicGamesList(false, false, true);

      expect((await claimHealth())?.dismissedWhy).toBe('gameGone');
    });

    it.each(['captcha', 'notFree'] as const)('keeps a %s warning of a listed, unsettled game', async (problem) => {
      vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer('home-19212a') }));
      await warn(problem, 'p/home-19212a');

      await epicRunner().getEpicGamesList(false);

      expect((await claimHealth())?.dismissedAt).toBeUndefined();
    });

    it('keeps a warning that names no game', async () => {
      vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer('home-19212a') }));
      await warn('captcha');

      await epicRunner().getEpicGamesList(false);

      expect((await claimHealth())?.dismissedAt).toBeUndefined();
    });

    it('sets nothing aside when an extra source failed', async () => {
      vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer('home-19212a'), sales: () => new Response('', { status: 400 }) }));
      await setStorageItem('epicSalesCheck', true);
      await warn('captcha', 'p/last-weeks-game');

      await expect(epicRunner().getEpicGamesList(false, false, true)).rejects.toThrow();

      expect((await claimHealth())?.dismissedAt).toBeUndefined();
    });

    it('forgets unavailable games Epic stopped listing', async () => {
      vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer('home-19212a') }));
      await setStorageItem('epicUnavailable', ['p/last-weeks-game', 'p/home-19212a']);

      await epicRunner().getEpicGamesList(false);

      expect(await getStorageItem('epicUnavailable')).toEqual(['p/home-19212a']);
    });

    it('keeps the unavailable marks when an extra source failed', async () => {
      vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer('home-19212a'), sales: () => new Response('', { status: 400 }) }));
      await setStorageItem('epicSalesCheck', true);
      await setStorageItem('epicUnavailable', ['p/last-weeks-game']);

      await expect(epicRunner().getEpicGamesList(false, false, true)).rejects.toThrow();

      expect(await getStorageItem('epicUnavailable')).toEqual(['p/last-weeks-game']);
    });
  });

  describe('when the rule cannot run', () => {
    afterEach(() => {
      vi.mocked(health.setAsideHealth).mockRestore();
    });

    it('still lists Epic and claims', async () => {
      vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer('home-19212a') }));
      await warn('captcha', 'p/last-weeks-game');
      vi.spyOn(health, 'setAsideHealth').mockRejectedValue(new Error('storage broke'));
      const runner = epicRunner();
      const claimGames = vi.fn(async () => {});
      runner.claimGames = claimGames;

      await runner.getEpicGamesList(true);

      expect(claimGames).toHaveBeenCalledTimes(1);
    });

    it('still claims on Steam', async () => {
      await recordHealthError(Platforms.Steam, 'unfinished', 'x', new Date(), 'claim', '77');
      vi.spyOn(health, 'setAsideHealth').mockRejectedValue(new Error('storage broke'));
      vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) =>
          String(input).includes('/dynamicstore/userdata/')
              ? new Response(JSON.stringify({ rgOwnedApps: [] }), { status: 200 })
              : new Response(STEAM_PAGE([10]), { status: 200 })));
      const runner = Object.create(background);
      const claimSteamGames = vi.fn(async () => {});
      runner.claimSteamGames = claimSteamGames;

      await runner.getSteamGamesList(true);

      expect(claimSteamGames).toHaveBeenCalledTimes(1);
    });
  });

  // A claim tab can report another game between the rule's read of the warning and its write.
  it('keeps an error for another game recorded after the rule decided', async () => {
    await warn('captcha', 'p/gone');
    const runner = epicRunner();
    runner.openEpicProductKeys = async () => {
      await warn('unfinished', 'p/home-19212a');
      return new Set();
    };

    await runner.setAsideStaleClaimWarning(Platforms.Epic, new Set(['p/home-19212a']), new Set());

    const stored = await claimHealth();
    expect(stored?.dismissedAt).toBeUndefined();
    expect(activeProblem(stored)?.game).toBe('p/home-19212a');
  });

  it('works the badge out again outside a run, not during one', async () => {
    const runner = epicRunner();
    const shown = vi.spyOn(runner, 'showRunResult').mockResolvedValue(undefined);
    await warn('captcha', 'p/gone');

    runner.isRunInProgress = true;
    await runner.setAsideStaleClaimWarning(Platforms.Epic, new Set(['p/home-19212a']), new Set());
    expect((await claimHealth())?.dismissedWhy).toBe('gameGone');
    expect(shown).not.toHaveBeenCalled();

    await recordHealthError(Platforms.Epic, 'captcha', 'x', new Date(Date.now() + 1000), 'claim', 'p/gone');
    runner.isRunInProgress = false;
    await runner.setAsideStaleClaimWarning(Platforms.Epic, new Set(['p/home-19212a']), new Set());
    expect(shown).toHaveBeenCalledTimes(1);
  });

  it('keeps the warning of a game whose claim tab is open', async () => {
    vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer('home-19212a') }));
    await warn('captcha', 'p/last-weeks-game');
    const runner = epicRunner();
    runner.openEpicProductKeys = async () => new Set(['p/last-weeks-game']);

    await runner.getEpicGamesList(false);

    expect((await claimHealth())?.dismissedAt).toBeUndefined();
  });

  it('writes epicUnavailable only when pruning removes something', async () => {
    vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer('home-19212a') }));
    await setStorageItem('epicUnavailable', ['p/home-19212a']);
    const write = vi.spyOn(storage, 'setItem');

    await epicRunner().getEpicGamesList(false);

    expect(write.mock.calls.filter(([key]) => String(key).endsWith('epicUnavailable'))).toEqual([]);
  });

  describe('Epic, claiming', () => {
    it('sets aside the warning of a game that is no longer listed', async () => {
      vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer('home-19212a') }));
      await warn('captcha', 'p/last-weeks-game');

      await epicRunner().getEpicGamesList(true);

      expect((await claimHealth())?.dismissedWhy).toBe('gameGone');
    });
  });

  describe('Steam', () => {
    function steamRunner(ids: number[], owned: number[] = []) {
      vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) =>
          String(input).includes('/dynamicstore/userdata/')
              ? new Response(JSON.stringify({ rgOwnedApps: owned }), { status: 200 })
              : new Response(STEAM_PAGE(ids), { status: 200 })));
      return Object.create(background);
    }
    const steamWarn = (game?: string) => recordHealthError(Platforms.Steam, 'unfinished', 'x', new Date(), 'claim', game);

    it('sets aside the warning of a game no longer listed', async () => {
      await steamWarn('77');

      await steamRunner([10]).getSteamGamesList(false);

      expect((await claimHealth(STEAM_CLAIM_KEY))?.dismissedWhy).toBe('gameGone');
    });

    it('sets aside the warning of a listed game the account owns', async () => {
      await steamWarn('10');

      await steamRunner([10], [10]).getSteamGamesList(false);

      expect((await claimHealth(STEAM_CLAIM_KEY))?.dismissedWhy).toBe('gameGone');
    });

    it('keeps the warning of a listed game not yet claimed', async () => {
      await steamWarn('10');

      await steamRunner([10]).getSteamGamesList(false);

      expect((await claimHealth(STEAM_CLAIM_KEY))?.dismissedAt).toBeUndefined();
    });

    it('keeps a warning that names no game', async () => {
      await steamWarn();

      await steamRunner([10]).getSteamGamesList(false);

      expect((await claimHealth(STEAM_CLAIM_KEY))?.dismissedAt).toBeUndefined();
    });

    it('treats an empty list as every game gone', async () => {
      await steamWarn('10');

      await steamRunner([]).getSteamGamesList(false);

      expect((await claimHealth(STEAM_CLAIM_KEY))?.dismissedWhy).toBe('gameGone');
    });

    it("applies the same rule to a store page's list", async () => {
      await steamWarn('77');
      const runner = Object.create(background);

      await runner.storeSteamPageList([{ title: 'G10', link: 'https://store.steampowered.com/app/10/G/', img: '', platform: Platforms.Steam }], null);

      expect((await claimHealth(STEAM_CLAIM_KEY))?.dismissedWhy).toBe('gameGone');
    });
  });
});

// A checkout that navigates the tab away ends the claim script (#403, #412). Epic sends a session it no longer
// accepts from "Get" to its sign-in page: that is a sign-out, not an unfinished claim.
describe('a claim tab whose page was left', () => {
  const TAB_ID = 7;
  const GAME = epicLink('page-left-game');
  const NOTE = 'Get 0s > page left 5s';
  const SIGN_IN = 'https://www.epicgames.com/id/login?redirectUrl=https%3A%2F%2Fstore.epicgames.com%2F';
  const logTexts = async () => (await readActivityLog()).map((entry) => entry.text);
  const claimError = async () =>
    (await getStorageItem<PlatformHealth>(healthKey(Platforms.Epic, 'claim')))?.lastError ?? null;

  // `addresses` are what the tab shows on each look; null once it is closed. The last one repeats.
  function leftTab(addresses: (string | null)[]) {
    const runner = Object.create(background);
    let clock = 0;
    let looks = 0;
    runner.setBadgeText = async () => {};
    runner.wait = async (ms: number) => { clock += ms; };
    vi.spyOn(fakeBrowser.tabs, 'get').mockImplementation((async (tabId: number) => {
      const url = addresses[Math.min(looks++, addresses.length - 1)];
      if (url === null) throw new Error(`No tab with id: ${tabId}.`);
      return { id: tabId, url, status: url === GAME ? 'loading' : 'complete', active: true };
    }) as never);
    const remove = vi.spyOn(fakeBrowser.tabs, 'remove').mockResolvedValue(undefined as never);
    const leave = () => runner.handleMessage(
      { target: 'background', action: 'epicClaimPageLeft', data: { note: NOTE } },
      { tab: { id: TAB_ID }, url: GAME } as never,
    );
    return { runner, leave, remove, now: () => clock };
  }

  beforeEach(async () => {
    await setStorageItem('epicLoggedIn', true);
    await setStorageItem('epicClaimAttempts', { [GAME]: new Date().toISOString() });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('records Epic signed out, frees the game for the next run and closes the tab on the sign-in page', async () => {
    const { leave, remove } = leftTab([SIGN_IN]);

    await leave();

    expect(await getStorageItem('epicLoggedIn')).toBe(false);
    expect(await getStorageItem('epicClaimAttempts')).toEqual({});
    expect(remove).toHaveBeenCalledWith(TAB_ID);
    expect(await claimError()).toBeNull();
    expect(await logTexts()).toContain(
      `Epic Games claim store.epicgames.com/en-US/p/page-left-game: signed out after "Get" (${NOTE}), so not claimed`);
  });

  // The stalled-checkout fix brought it forward: closing it selects the tab the user was on, as closeTab does.
  it('selects the user\'s tab again when it closes a brought-forward tab on the sign-in page', async () => {
    const { runner, leave } = leftTab([SIGN_IN]);
    runner.stalledCheckoutReturnTabs = new Map([[TAB_ID, 3]]);
    const update = vi.spyOn(fakeBrowser.tabs, 'update').mockResolvedValue(undefined as never);

    await leave();

    expect(update).toHaveBeenCalledWith(3, { active: true });
    expect(runner.stalledCheckoutReturnTabs.has(TAB_ID)).toBe(false);
  });

  it('waits for the tab to move off the game\'s page before it reads where it went', async () => {
    const { leave } = leftTab([GAME, GAME, GAME, SIGN_IN]);

    await leave();

    expect(await getStorageItem('epicLoggedIn')).toBe(false);
  });

  // Firefox can show a tab's next page as an empty address or about:blank, marked complete, before it loads.
  it.each([[''], ['about:blank']])('waits past a tab that shows %j before its next page', async (blank) => {
    const { leave } = leftTab([blank, SIGN_IN]);

    await leave();

    expect(await getStorageItem('epicLoggedIn')).toBe(false);
  });

  it('records the claim unfinished, with the page the tab landed on, anywhere else', async () => {
    const { leave, remove } = leftTab(['https://store.epicgames.com/en-US/?redirected=1']);

    await leave();

    expect(await claimError()).toMatchObject({
      problem: 'unfinished',
      detailKey: 'healthEpicCheckoutUnfinished',
      detail: `${NOTE}; landed on store.epicgames.com/en-US/`,
    });
    expect(await getStorageItem('epicLoggedIn')).toBe(true);
    expect(remove).not.toHaveBeenCalled();
  });

  it('records the claim unfinished when the tab was closed', async () => {
    const { leave } = leftTab([null]);

    await leave();

    expect(await claimError()).toMatchObject({ problem: 'unfinished', detail: `${NOTE}; tab closed` });
  });

  it('stops waiting after 10 s and names the page the tab still shows', async () => {
    const { leave, now } = leftTab([GAME]);

    await leave();

    expect(now()).toBeLessThanOrEqual(10_000);
    expect(await claimError()).toMatchObject({
      problem: 'unfinished',
      detail: `${NOTE}; landed on store.epicgames.com/en-US/p/page-left-game`,
    });
  });
});

// The popup's opening already used recheckLogins' throttle, so "Log in" stayed after "Allow access" until a run
// (#405): the lookup sees the session only once the country's site is allowed.
describe('allowing the country\'s Luna site', () => {
  const SITE = 'luna.amazon.de';

  function grantRunner() {
    const runner = Object.create(background);
    withAccess(runner, ['primeGaming', SITE]);
    const recheck = vi.fn().mockResolvedValue(undefined);
    runner.runPrimeRecheck = recheck;
    return { runner, recheck };
  }

  beforeEach(async () => {
    await setStorageItem('primeGamingCheck', true);
    await setStorageItem(PRIME_REGIONAL_HOST_KEY, SITE);
    await setStorageItem('primeGamingLoggedIn', false);
  });

  it('runs when the browser reports a grant', async () => {
    const runner = Object.create(background);
    runner.watchErrors = () => {};
    runner.syncContentScripts = async () => {};
    runner.initializeAlarms = async () => {};
    runner.clearUnfinishedRun = async () => {};
    runner.completePendingAccessRequest = async () => {};
    runner.completePendingNotificationsRequest = async () => {};
    runner.handleLunaSiteGranted = vi.fn(async () => {});
    let reportGrant: (added: { origins?: string[] }) => void = () => {};
    vi.spyOn(fakeBrowser.permissions, 'onAdded', 'get').mockReturnValue({ addListener: (listener: typeof reportGrant) => { reportGrant = listener; } } as never);
    vi.spyOn(fakeBrowser.permissions, 'onRemoved', 'get').mockReturnValue({ addListener: () => {} } as never);
    await runner.main();

    reportGrant({ origins: [`https://${SITE}/*`] });

    expect(runner.handleLunaSiteGranted).toHaveBeenCalledWith({ origins: [`https://${SITE}/*`] });
  });

  it('checks the Prime Gaming sign-in again at once', async () => {
    const { runner, recheck } = grantRunner();

    await runner.handleLunaSiteGranted({ origins: [`https://${SITE}/*`] });

    expect(recheck).toHaveBeenCalledOnce();
  });

  it.each([
    ['another country\'s site', { origins: ['https://luna.amazon.fr/*'] }, async () => {}],
    ['another store\'s access', { origins: ['https://www.gog.com/*'] }, async () => {}],
    ['a permission, not a site', { permissions: ['notifications'] }, async () => {}],
    ['Prime Gaming already signed in', { origins: [`https://${SITE}/*`] }, () => setStorageItem('primeGamingLoggedIn', true)],
    ['Prime Gaming switched off', { origins: [`https://${SITE}/*`] }, () => setStorageItem('primeGamingCheck', false)],
  ])('does nothing for %s', async (_name, added, prepare) => {
    await prepare();
    const { runner, recheck } = grantRunner();

    await runner.handleLunaSiteGranted(added);

    expect(recheck).not.toHaveBeenCalled();
  });

  it('does nothing during a run, which reads the sign-in itself', async () => {
    const { runner, recheck } = grantRunner();
    runner.isRunInProgress = true;

    await runner.handleLunaSiteGranted({ origins: [`https://${SITE}/*`] });

    expect(recheck).not.toHaveBeenCalled();
  });

  it('checks again after a recheck already going, which started without the site', async () => {
    const { runner, recheck } = grantRunner();
    let finishEarlier = () => {};
    recheck.mockReturnValueOnce(new Promise<void>((resolve) => { finishEarlier = resolve; }));
    const earlier = runner.recheckPrimeLogin();

    const granted = runner.handleLunaSiteGranted({ origins: [`https://${SITE}/*`] });
    await Promise.resolve();
    expect(recheck).toHaveBeenCalledOnce();
    finishEarlier();
    await earlier;
    await granted;

    expect(recheck).toHaveBeenCalledTimes(2);
  });
});

describe('recording Epic orders', () => {
  const KEY = 'epicRecentOrders';
  const MINUTE = 60_000;
  const CLOCK = 1_800_000_000_000;

  beforeEach(() => fakeBrowser.reset());

  function runnerAt(time: () => number) {
    const runner = Object.create(background);
    runner.now = time;
    return runner;
  }
  const placeOrder = (runner: typeof background) =>
    runner.handleMessage({ target: 'background', action: 'epicOrderPlaced' }, { tab: { id: 7 } } as never);

  it('stores the time of an order and drops the ones past the window', async () => {
    await setStorageItem(KEY, [CLOCK - 6 * MINUTE, CLOCK - 2 * MINUTE]);

    await placeOrder(runnerAt(() => CLOCK));

    expect(await getStorageItem(KEY)).toEqual([CLOCK - 2 * MINUTE, CLOCK]);
  });

  it('keeps both orders when two arrive at once', async () => {
    let tick = CLOCK;
    const runner = runnerAt(() => tick++);

    await Promise.all([placeOrder(runner), placeOrder(runner)]);

    expect(await getStorageItem(KEY)).toEqual([CLOCK, CLOCK + 1]);
  });

  it('replaces a corrupt stored value', async () => {
    await setStorageItem(KEY, 'not a list');

    await placeOrder(runnerAt(() => CLOCK));

    expect(await getStorageItem(KEY)).toEqual([CLOCK]);
  });

  it('reads the orders still inside the window', async () => {
    await setStorageItem(KEY, [CLOCK - 9 * MINUTE, CLOCK - MINUTE, 'x', CLOCK + MINUTE]);

    expect(await runnerAt(() => CLOCK).readEpicOrders()).toEqual([CLOCK - MINUTE]);
  });

  it('reads no orders when none are stored', async () => {
    expect(await runnerAt(() => CLOCK).readEpicOrders()).toEqual([]);
  });
});

describe('Fab switched on', () => {
  type Listener = (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: string) => void;

  async function startBackground() {
    const runner = Object.create(background);
    runner.watchErrors = () => {};
    runner.syncContentScripts = async () => {};
    runner.initializeAlarms = async () => {};
    runner.clearUnfinishedRun = async () => {};
    const permissionEvent = { addListener: () => {} };
    vi.spyOn(fakeBrowser.permissions, 'onAdded', 'get').mockReturnValue(permissionEvent as never);
    vi.spyOn(fakeBrowser.permissions, 'onRemoved', 'get').mockReturnValue(permissionEvent as never);
    let onChanged: Listener | undefined;
    vi.spyOn(fakeBrowser.storage.onChanged, 'addListener').mockImplementation(((listener: Listener) => { onChanged = listener; }) as never);
    const switchedOn = vi.spyOn(runner, 'handleFabSwitchOn');
    await runner.main();
    return { onChanged: onChanged!, switchedOn };
  }

  beforeEach(async () => {
    fakeBrowser.reset();
    await setStorageItem('visiblePlatforms', ['Steam']);
    await setStorageItem('fabCheck', true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('adds Fab to a saved chip list from the background, and leaves an unsaved one unsaved', async () => {
    for (const oldValue of [false, undefined]) {
      await setStorageItem('visiblePlatforms', ['Steam']);
      const { onChanged, switchedOn } = await startBackground();

      onChanged({ fabCheck: { oldValue, newValue: true } }, 'local');

      await vi.waitFor(async () => expect(await getStorageItem('visiblePlatforms')).toEqual(['Steam', 'Fab']));
      expect(switchedOn).toHaveBeenCalledOnce();
      expect(await getStorageItem('claimedVisiblePlatforms')).toBeNull();
    }
  });

  it('adds Fab only once', async () => {
    const runner = Object.create(background);
    await runner.handleFabSwitchOn();
    await runner.handleFabSwitchOn();

    expect(await getStorageItem('visiblePlatforms')).toEqual(['Steam', 'Fab']);
  });

  it('does nothing for a switch that was already on, or a change outside local storage', async () => {
    const { onChanged, switchedOn } = await startBackground();

    onChanged({ fabCheck: { oldValue: true, newValue: true } }, 'local');
    onChanged({ fabCheck: { oldValue: false, newValue: true } }, 'sync');
    onChanged({ fabCheck: { oldValue: true, newValue: false } }, 'local');

    expect(switchedOn).not.toHaveBeenCalled();
    expect(await getStorageItem('visiblePlatforms')).toEqual(['Steam']);
  });
});

describe('Fab claims', () => {
  type Listing = { uid: string; title: string; licenses: { slug: string; offerId: string }[] };
  const TAB_ID = 41;
  const listings: Listing[] = fabBlade.tiles.map((tile: { listing: Listing }) => tile.listing);
  const UIDS = listings.map((listing) => listing.uid);
  const fabLink = (uid: string) => `https://www.fab.com/listings/${uid}`;
  const listedAssets = () => listings.map((listing) => ({ title: listing.title, platform: Platforms.Fab, link: fabLink(listing.uid), img: '' }));
  const answer = (status: number, body: unknown = null): FabPageResponse => ({ status, body, challenged: false });

  // The blade's listings are the week's batch: discounted to 0 from a list price, which Fab sells through its checkout.
  // Most tests here answer them as listed at 0, which Fab adds to the library; the checkout tests answer the sale.
  const listedAtZero = (listing: Listing | undefined) => listing && {
    ...listing,
    licenses: listing.licenses.map((licence) => ({ ...licence, priceTier: { ...(licence as { priceTier?: object }).priceTier, price: 0 } })),
  };

  // fab.com signed in, as the probe saw it on Dec 20 2026: listings-states reads the library, add-to-library answers 204.
  // An account that hasn't accepted Fab's licence agreement accepts it when the accept call answers 2xx.
  function signedInFab(owned: string[] = [], terms = 'accepted', acceptStatus = 200, { library = new Set(owned), isSale = false } = {}) {
    let agreement = terms;
    return (request: FabPageRequest): FabPageResponse => {
      if (request.kind === 'blade') return answer(200, fabBlade);
      if (request.kind === 'account') return answer(200, { hasAcceptedBuyerTos: agreement });
      if (request.kind === 'agreement') return answer(200, { version: '1' });
      if (request.kind === 'acceptAgreement') {
        if (acceptStatus < 300) agreement = 'accepted';
        return answer(acceptStatus);
      }
      if (request.kind === 'states') return answer(200, request.uids.map((uid) => ({ uid, acquired: library.has(uid) })));
      if (request.kind === 'listing') {
        const listing = listings.find((candidate) => candidate.uid === request.uid);
        return answer(200, isSale ? listing : listedAtZero(listing));
      }
      if (isSale) return answer(400, { detail: { offerId: ['Not free.'] } });
      library.add(request.uid);
      return answer(204);
    };
  }

  // The title poll is the call without args; a page request carries its request as the one arg.
  function mockFabTab(respond: (request: FabPageRequest) => FabPageResponse, title = 'Limited-Time Free | Fab') {
    const requests: FabPageRequest[] = [];
    const executeScript = vi.spyOn(fakeBrowser.scripting, 'executeScript').mockImplementation((async (injection: { args?: unknown[] }) => {
      const request = injection.args?.[0] as FabPageRequest | undefined;
      if (!request) return [{ result: title }];
      requests.push(request);
      return [{ result: respond(request) }];
    }) as never);
    const create = vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({ id: TAB_ID } as never);
    const remove = vi.spyOn(fakeBrowser.tabs, 'remove').mockResolvedValue(undefined as never);
    return { requests, executeScript, create, remove };
  }

  function fabRunner() {
    const runner = Object.create(background);
    runner.fetchStore = (input: RequestInfo | URL, init?: RequestInit) => fetchWithRetry(input, init, []);
    runner.waitForTabToLoad = async () => {};
    runner.wait = async () => {};
    runner.claimTabsThisRun = 0;
    return runner;
  }

  const claimLines = async () => (await readActivityLog()).map((entry) => entry.text).filter((text) => text.startsWith('Fab claim'));
  const logLines = async () => (await readActivityLog()).map((entry) => entry.text);
  const claimHealth = () => getStorageItem<PlatformHealth>(healthKey(Platforms.Fab, 'claim'));
  const linesFor = (outcome: string) => UIDS.map((uid) => `Fab claim www.fab.com/listings/${uid}: ${outcome}`);

  beforeEach(async () => {
    fakeBrowser.reset();
    await setStorageItem('fabCheck', true);
    vi.stubGlobal('fetch', respondWith(200, JSON.stringify(fabBlade)));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('claims the period in one fab.com tab and records each asset', async () => {
    const { requests, create, remove } = mockFabTab(signedInFab());
    const runner = fabRunner();

    await runner.getFabGamesList(true, false);

    expect(create).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledWith({ url: FAB_FREE_PAGE_URL, active: false });
    expect(remove).toHaveBeenCalledWith(TAB_ID);
    expect(runner.claimTabsThisRun).toBe(1);
    // The chosen licence, from the listing read just before each POST.
    expect(requests.filter((request) => request.kind === 'add')).toEqual(listings.map((listing) => ({
      kind: 'add', uid: listing.uid, offerId: listing.licenses.find((licence) => licence.slug === 'professional')?.offerId,
    })));
    expect(await getStorageItem('fabClaimed')).toEqual(UIDS);
    expect((await getStorageItem<{ claimed?: boolean }[]>('fabGames'))?.map((game) => game.claimed)).toEqual([true, true, true]);
    const history = (await getStorageItem<{ platform: string; title: string }[]>('claimHistory')) ?? [];
    expect(history.filter((record) => record.platform === Platforms.Fab).map((record) => record.title).sort())
      .toEqual(listings.map((listing) => listing.title).sort());
    expect(await getStorageItem('counter')).toBe(3);
    expect(await claimHealth()).toEqual({ lastOkAt: expect.any(String), lastError: null });
    expect(await getStorageItem('fabLoggedIn')).toBe(true);
    expect(await claimLines()).toEqual(linesFor('claimed'));
  });

  // The worker's own requests: the blade, and listings-states for the sign-in check.
  function stubFabWorker(statesStatus: number) {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
      String(input).startsWith(fabStatesUrl(''))
        ? new Response(statesStatus === 200 ? '[]' : '', { status: statesStatus })
        : new Response(JSON.stringify(fabBlade), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }
  const fabStatesUrl = (uid: string) => `https://www.fab.com/i/users/me/listings-states?listing_ids=${uid}`;
  const statesCalls = (fetchMock: ReturnType<typeof stubFabWorker>) =>
    fetchMock.mock.calls.filter(([input]) => String(input).startsWith(fabStatesUrl('')));

  it('opens no tab while Fab is recorded signed out and listings-states still says so, unless forced', async () => {
    await setStorageItem('fabLoggedIn', false);
    const fetchMock = stubFabWorker(401);
    const { create } = mockFabTab(signedInFab());
    const runner = fabRunner();

    await runner.getFabGamesList(true, false);

    expect(create).not.toHaveBeenCalled();
    expect(statesCalls(fetchMock).map(([input]) => String(input))).toEqual([fabStatesUrl(UIDS[0])]);
    expect(await getStorageItem('fabLoggedIn')).toBe(false);
    expect(await logLines()).toContain('Fab: signed out, so nothing claimed');

    await runner.getFabGamesList(true, true);

    expect(create).toHaveBeenCalledOnce();
    expect(statesCalls(fetchMock)).toHaveLength(1);
    expect(await getStorageItem('fabLoggedIn')).toBe(true);
  });

  it('learns a sign-in from listings-states on a run while recorded signed out, and claims', async () => {
    await setStorageItem('fabLoggedIn', false);
    const fetchMock = stubFabWorker(200);
    const { create, requests } = mockFabTab(signedInFab());
    const runner = fabRunner();

    await runner.getFabGamesList(true, false);

    expect(statesCalls(fetchMock)).toEqual([[fabStatesUrl(UIDS[0]),
      expect.objectContaining({ credentials: 'include', cache: 'no-store', redirect: 'manual' })]]);
    expect(create).toHaveBeenCalledOnce();
    expect(requests.filter((request) => request.kind === 'add')).toHaveLength(3);
    expect(await getStorageItem('fabLoggedIn')).toBe(true);
  });

  it('asks listings-states nothing on a run while signed in or not yet known', async () => {
    for (const state of [true, null]) {
      await setStorageItem('fabLoggedIn', state);
      const fetchMock = stubFabWorker(200);
      mockFabTab(signedInFab());

      await fabRunner().getFabGamesList(true, false);

      expect(statesCalls(fetchMock)).toEqual([]);
      vi.restoreAllMocks();
    }
  });

  it('carries on signed out when the sign-in check fails, and logs it', async () => {
    await setStorageItem('fabLoggedIn', false);
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).startsWith(fabStatesUrl(''))) throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify(fabBlade), { status: 200 });
    }));
    const { create } = mockFabTab(signedInFab());
    const runner = fabRunner();
    runner.fetchStore = (input: RequestInfo | URL, init?: RequestInit) => fetchWithRetry(input, init, []);

    await expect(runner.getFabGamesList(true, false)).resolves.toBeUndefined();

    expect(create).not.toHaveBeenCalled();
    expect(await getStorageItem('fabLoggedIn')).toBe(false);
    expect(await logLines()).toContainEqual(expect.stringMatching(/^error in Fab sign-in check: /));
    expect(await getStorageItem<unknown[]>('fabGames')).toHaveLength(3);
  });

  it('keeps the listing as it was and records "changed" when the blade reads wrong', async () => {
    const before = listedAssets().slice(0, 1);
    await setStorageItem('fabGames', before);
    vi.stubGlobal('fetch', respondWith(200, JSON.stringify({ items: [] })));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { create } = mockFabTab(signedInFab());
    const runner = fabRunner();
    runner.runOutcomes = [];

    await runner.runStoreCheck(Platforms.Fab, true, () => runner.getFabGamesList(true, false));

    expect((await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.Fab]))?.lastError).toMatchObject({ problem: 'changed' });
    expect(runner.runOutcomes).toEqual([{ platform: Platforms.Fab, outcome: 'changed' }]);
    expect(await getStorageItem('fabGames')).toEqual(before);
    expect(create).not.toHaveBeenCalled();
  });

  it('leaves an asset tried less than a day ago for tomorrow', async () => {
    await setStorageItem('fabClaimAttempts', { [fabLink(UIDS[0])]: new Date(Date.now() - 60 * 60_000).toISOString() });
    const { requests } = mockFabTab(signedInFab());
    const runner = fabRunner();

    await runner.getFabGamesList(true, false);

    expect(requests[0]).toEqual({ kind: 'states', uids: [UIDS[1], UIDS[2]] });
    expect(await getStorageItem('fabClaimed')).toEqual([UIDS[1], UIDS[2]]);
    expect(Object.keys((await getStorageItem<object>('fabClaimAttempts')) ?? {}).sort()).toEqual(UIDS.map(fabLink).sort());
    expect(await logLines()).toContain('Fab: 1 asset tried less than a day ago waits for its retry');
  });

  it('keeps the claimed record to what is listed, whatever case a uid was stored in', async () => {
    await setStorageItem('fabClaimed', [UIDS[0].toUpperCase(), 'f0000000-0000-4000-8000-000000000000']);
    const { requests } = mockFabTab(signedInFab());
    const runner = fabRunner();

    await runner.getFabGamesList(true, false);

    expect(requests[0]).toEqual({ kind: 'states', uids: [UIDS[1], UIDS[2]] });
    expect(await getStorageItem('fabClaimed')).toEqual([UIDS[0], UIDS[1], UIDS[2]]);
    expect((await getStorageItem<{ claimed?: boolean }[]>('fabGames'))?.map((game) => game.claimed)).toEqual([true, true, true]);
  });

  it('records signed out, clears attempts and shows "!" on a 401', async () => {
    const { requests, remove } = mockFabTab(() => answer(401));
    const runner = fabRunner();

    await runner.getFabGamesList(true, false);

    expect(requests).toEqual([{ kind: 'states', uids: UIDS }]);
    expect(await getStorageItem('fabLoggedIn')).toBe(false);
    expect(await getStorageItem('fabClaimAttempts')).toEqual({});
    expect(fakeBrowser.action.setBadgeText).toHaveBeenCalledWith({ text: '!' });
    expect(await getStorageItem('fabClaimed')).toBeNull();
    expect(await claimHealth()).toBeNull();
    expect(await claimLines()).toEqual(linesFor('signed-out'));
    expect(remove).toHaveBeenCalledWith(TAB_ID);
  });

  // Fab's own "Add to library" asks for its licence agreement first, and an add without it answered 400 (Dec 21 2026).
  it("accepts Fab's licence agreement for an account that hasn't, once, then claims", async () => {
    const { requests } = mockFabTab(signedInFab([], 'not_accepted'));
    const runner = fabRunner();

    await runner.getFabGamesList(true, false);

    expect(requests.filter((request) => request.kind === 'acceptAgreement')).toEqual([{ kind: 'acceptAgreement', version: '1' }]);
    expect(await getStorageItem('cardClaimAt')).toBeNull();
    expect(requests.filter((request) => request.kind === 'add')).toHaveLength(UIDS.length);
    expect((await claimHealth())?.lastError ?? null).toBeNull();
    expect(await logLines()).toContain("Fab: accepted Fab's licence agreement for the account, which Fab asks for before a first claim");
    expect(await claimLines()).toEqual(linesFor('claimed'));
  });

  it("asks the user for Fab's licence agreement when accepting it fails, then waits a day", async () => {
    const { requests, create } = mockFabTab(signedInFab([], 'not_accepted', 403));
    const runner = fabRunner();

    await runner.getFabGamesList(true, false);

    expect(requests.map((request) => request.kind)).toEqual(['states', 'account', 'listing', 'agreement', 'acceptAgreement', 'account']);
    expect((await claimHealth())?.lastError).toMatchObject({ problem: 'action', detailKey: 'healthFabTerms' });
    expect(fakeBrowser.action.setBadgeText).toHaveBeenCalledWith({ text: '!' });
    expect(Object.keys(await getStorageItem<Record<string, string>>('fabClaimAttempts') ?? {})).toEqual(UIDS.map(fabLink));
    expect(await getStorageItem('fabLoggedIn')).toBe(true);
    expect(await claimLines()).toEqual([
      `Fab claim www.fab.com/listings/${UIDS[0]}: licence agreement not accepted (accept 403)`,
      ...linesFor('licence agreement not accepted').slice(1),
    ]);

    await runner.getFabGamesList(true, false);
    expect(create).toHaveBeenCalledOnce();

    await runner.getFabGamesList(true, true);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("accepts Fab's licence agreement on a card's pick too", async () => {
    await setStorageItem('fabGames', listedAssets());
    const { requests } = mockFabTab(signedInFab([], 'not_accepted'));
    const runner = fabRunner();

    await runner.handleMessage({ target: 'background', action: 'claimListedGame', data: { platform: Platforms.Fab, link: fabLink(UIDS[0]) } });

    expect(requests.map((request) => request.kind)).toEqual(['states', 'account', 'listing', 'agreement', 'acceptAgreement', 'account', 'add', 'states']);
    expect(Object.keys(await getStorageItem<Record<string, string>>('cardClaimAt') ?? {})).toEqual([Platforms.Fab]);
  });

  it('records "changed" with the step and status when no asset was claimed', async () => {
    const signedIn = signedInFab();
    mockFabTab((request) => request.kind === 'listing' ? answer(404) : signedIn(request));
    const runner = fabRunner();

    await runner.getFabGamesList(true, false);

    expect((await claimHealth())?.lastError).toMatchObject({ problem: 'changed', detail: 'listing 404' });
    expect(fakeBrowser.action.setBadgeText).toHaveBeenCalledWith({ text: '!' });
    expect(await claimLines()).toEqual(linesFor('failed (listing 404)'));
  });

  it('closes the tab, stamps attempts and shows no warning when the tab is closed mid-claim', async () => {
    await setStorageItem('gogCheck', true);
    const { remove } = mockFabTab(() => { throw new Error(`No tab with id: ${TAB_ID}.`); });
    remove.mockRejectedValue(new Error(`No tab with id: ${TAB_ID}.`) as never);
    const runner = fabRunner();
    runner.getEpicGamesList = async () => {};
    runner.getSteamGamesList = async () => {};
    runner.checkIndieGalaWheel = async () => {};
    runner.getIndieGalaGamesList = async () => {};
    runner.checkPrimeGaming = async () => {};
    const gogChecks: boolean[] = [];
    runner.checkGog = async (_force: boolean, shouldClaim: boolean) => { gogChecks.push(shouldClaim); };

    await runner.runFreeGamesChecks();

    expect(remove).toHaveBeenCalledWith(TAB_ID);
    expect(Object.keys((await getStorageItem<object>('fabClaimAttempts')) ?? {}).sort()).toEqual(UIDS.map(fabLink).sort());
    expect(await claimHealth()).toBeNull();
    expect((await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.Fab]))?.lastOkAt).toEqual(expect.any(String));
    expect(await claimLines()).toEqual(linesFor('failed (states 0)'));
    expect(gogChecks).toEqual([true]);
  });

  it("reports \"action\" when Cloudflare's check stays for 60 s", async () => {
    vi.useFakeTimers();
    const { requests, executeScript, remove } = mockFabTab(signedInFab(), 'Just a moment...');
    const runner = Object.create(background);
    runner.waitForTabToLoad = async () => {};
    runner.claimTabsThisRun = 0;

    const run = runner.runFabClaimTab(listedAssets(), { pickedByUser: false });
    await vi.advanceTimersByTimeAsync(60_000);
    await run;

    expect(requests).toEqual([]);
    // A title poll every 3 s, which is also what keeps Chrome's worker awake.
    expect(executeScript).toHaveBeenCalledTimes(21);
    expect((await claimHealth())?.lastError).toMatchObject({ problem: 'action', detailKey: 'healthFabSecurityCheck' });
    expect(fakeBrowser.action.setBadgeText).toHaveBeenCalledWith({ text: '!' });
    expect(await claimLines()).toEqual(linesFor('action'));
    expect(remove).toHaveBeenCalledWith(TAB_ID);
  });

  it("claims once Cloudflare's check passes", async () => {
    vi.useFakeTimers();
    let title = 'Just a moment...';
    const requests: FabPageRequest[] = [];
    const respond = signedInFab();
    vi.spyOn(fakeBrowser.scripting, 'executeScript').mockImplementation((async (injection: { args?: unknown[] }) => {
      const request = injection.args?.[0] as FabPageRequest | undefined;
      if (!request) return [{ result: title }];
      requests.push(request);
      return [{ result: respond(request) }];
    }) as never);
    vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({ id: TAB_ID } as never);
    vi.spyOn(fakeBrowser.tabs, 'remove').mockResolvedValue(undefined as never);
    const runner = Object.create(background);
    runner.waitForTabToLoad = async () => {};
    runner.claimTabsThisRun = 0;

    const run = runner.runFabClaimTab(listedAssets().slice(0, 1), { pickedByUser: false });
    await vi.advanceTimersByTimeAsync(6_000);
    title = 'Limited-Time Free | Fab';
    await vi.advanceTimersByTimeAsync(10_000);
    await run;

    expect(requests.filter((request) => request.kind === 'add')).toHaveLength(1);
    expect(await getStorageItem('fabClaimed')).toEqual([UIDS[0]]);
  });

  it("waits out Cloudflare's redirect: an unreadable title in an open tab is still the check, and the page it lands on loads first", async () => {
    vi.useFakeTimers();
    const events: string[] = [];
    const titles: (string | Error)[] = ['Just a moment...', new Error('Frame with ID 0 was removed.'), 'Limited-Time Free | Fab'];
    const respond = signedInFab();
    vi.spyOn(fakeBrowser.scripting, 'executeScript').mockImplementation((async (injection: { args?: unknown[] }) => {
      const request = injection.args?.[0] as FabPageRequest | undefined;
      if (request) {
        events.push(request.kind);
        return [{ result: respond(request) }];
      }
      events.push('title');
      const title = titles.length > 1 ? titles.shift()! : titles[0];
      if (title instanceof Error) throw title;
      return [{ result: title }];
    }) as never);
    vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({ id: TAB_ID } as never);
    vi.spyOn(fakeBrowser.tabs, 'get').mockResolvedValue({ id: TAB_ID } as never);
    vi.spyOn(fakeBrowser.tabs, 'remove').mockResolvedValue(undefined as never);
    const runner = Object.create(background);
    runner.waitForTabToLoad = async () => { events.push('load'); };
    runner.claimTabsThisRun = 0;

    const run = runner.runFabClaimTab(listedAssets().slice(0, 1), { pickedByUser: false });
    await vi.advanceTimersByTimeAsync(20_000);
    await run;

    expect(events.slice(0, 6)).toEqual(['load', 'title', 'title', 'title', 'load', 'states']);
    expect(await getStorageItem('fabClaimed')).toEqual([UIDS[0]]);
    expect(await claimHealth()).toEqual({ lastOkAt: expect.any(String), lastError: null });
  });

  it("reads an unreadable title in an open tab as no check when Cloudflare's title wasn't seen (Chrome's error page)", async () => {
    vi.useFakeTimers();
    const executeScript = vi.spyOn(fakeBrowser.scripting, 'executeScript').mockRejectedValue(new Error('Frame with ID 0 is showing error page') as never);
    vi.spyOn(fakeBrowser.tabs, 'create').mockResolvedValue({ id: TAB_ID } as never);
    vi.spyOn(fakeBrowser.tabs, 'get').mockResolvedValue({ id: TAB_ID } as never);
    vi.spyOn(fakeBrowser.tabs, 'remove').mockResolvedValue(undefined as never);
    const runner = Object.create(background);
    runner.waitForTabToLoad = async () => {};
    runner.claimTabsThisRun = 0;

    // No timer is advanced: a 60 s wait would leave the run pending.
    await runner.runFabClaimTab(listedAssets(), { pickedByUser: false });

    expect(executeScript).toHaveBeenCalledTimes(2);
    expect(await claimHealth()).toBeNull();
    expect(await claimLines()).toEqual(linesFor('failed (states 0)'));
  });

  it('keeps the worker awake while a page request waits, and stops once it settles', async () => {
    vi.useFakeTimers();
    const executeScript = vi.spyOn(fakeBrowser.scripting, 'executeScript').mockImplementation((() =>
      new Promise((resolve) => setTimeout(() => resolve([{ result: answer(200, []) }]), 10_000))) as never);
    const runner = Object.create(background);
    const keepAlive = vi.spyOn(runner, 'keepWorkerAlive').mockResolvedValue(undefined as never);
    const request: FabPageRequest = { kind: 'states', uids: [UIDS[0]] };

    const response = runner.fabPageRequest(TAB_ID, request);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(await response).toEqual(answer(200, []));
    expect(executeScript).toHaveBeenCalledWith({ target: { tabId: TAB_ID }, world: 'MAIN', args: [request], func: fabRequestInMainWorld });
    expect(keepAlive).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(keepAlive).toHaveBeenCalledTimes(3);
  });

  it("claims a card's pick through the same tab, list-only mode included", async () => {
    await setStorageItem('listOnly', true);
    await setStorageItem('fabGames', listedAssets());
    await setStorageItem('fabClaimed', [UIDS[0].toUpperCase()]);
    const { requests, create } = mockFabTab(signedInFab());
    const runner = fabRunner();
    const pick = (uid: string) =>
      runner.handleMessage({ target: 'background', action: 'claimListedGame', data: { platform: Platforms.Fab, link: fabLink(uid) } });

    await pick(UIDS[1]);
    await pick(UIDS[0]);

    expect(create).toHaveBeenCalledOnce();
    expect(requests[0]).toEqual({ kind: 'states', uids: [UIDS[1]] });
    expect(requests.filter((request) => request.kind === 'add').map((request) => 'uid' in request && request.uid)).toEqual([UIDS[1]]);
    expect(await getStorageItem('fabClaimed')).toEqual([UIDS[0].toUpperCase(), UIDS[1]]);
    expect(await getStorageItem('fabClaimAttempts')).toEqual({ [fabLink(UIDS[1])]: expect.any(String) });
    expect(runner.claimTabsThisRun).toBe(0);
    expect(await logLines()).toContain(`Fab: claiming www.fab.com/listings/${UIDS[1]}, picked in the popup`);
  });

  it('stamps no attempt and opens no tab when list-only mode was switched on before the claim step', async () => {
    await setStorageItem('listOnly', true);
    const { create } = mockFabTab(signedInFab());
    const runner = fabRunner();

    await runner.getFabGamesList(true, false);

    expect(create).not.toHaveBeenCalled();
    expect(await getStorageItem('fabClaimAttempts')).toBeNull();
    expect(runner.claimTabsThisRun).toBe(0);
    expect(await getStorageItem<unknown[]>('fabGames')).toHaveLength(3);
    expect(await logLines()).toContain('Fab: stopped because list-only mode was switched on; 3 not claimed');
  });

  it('neither claims a pick nor rechecks the sign-in while Epic is off', async () => {
    await setStorageItem('epicCheck', false);
    await setStorageItem('fabGames', listedAssets());
    const { create } = mockFabTab(signedInFab());
    const runner = fabRunner();
    runner.isRunInProgress = false;
    const fetchStore = vi.fn(async () => new Response('[]', { status: 200 }));
    runner.fetchStore = fetchStore;

    await runner.handleMessage({ target: 'background', action: 'claimListedGame', data: { platform: Platforms.Fab, link: fabLink(UIDS[0]) } });
    await runner.recheckLogins(new Date('2026-12-20T10:00:00Z'));

    expect(create).not.toHaveBeenCalled();
    expect(await getStorageItem('fabClaimAttempts')).toBeNull();
    expect(await logLines()).toContain('Fab: a game picked in the popup was not claimed, the store is off or lacks site access');
    expect(fetchStore).not.toHaveBeenCalled();
    expect(await getStorageItem('fabLoggedIn')).toBeNull();
  });

  // Signed in on fab.com itself between two "Claim now" runs, the popup still said "Log in" (Dec 24 2026).
  it.each([
    ['within the throttle', false],
    ['during a run', true],
  ])('rechecks a recorded Fab sign-out at every popup opening, %s', async (_name, isRunInProgress) => {
    await setStorageItem('fabGames', listedAssets());
    await setStorageItem('fabLoggedIn', false);
    await setStorageItem('gogCheck', true);
    await setStorageItem('loginRecheckAt', '2026-12-20T09:59:30.000Z');
    const runner = Object.create(background);
    withAccess(runner, ['fab', 'gog']);
    runner.isRunInProgress = isRunInProgress;
    const fetchStore = vi.fn(async (_url: string) => new Response('[]', { status: 200 }));
    runner.fetchStore = fetchStore;

    await runner.recheckLogins(new Date('2026-12-20T10:00:00Z'));

    expect(await getStorageItem('fabLoggedIn')).toBe(true);
    expect(fetchStore).toHaveBeenCalledTimes(1);
    expect(await getStorageItem('loginRecheckAt')).toBe('2026-12-20T09:59:30.000Z');

    await runner.recheckLogins(new Date('2026-12-20T10:00:10Z'));
    expect(fetchStore).toHaveBeenCalledTimes(1);
  });

  it('rechecks a Fab sign-in from listings-states', async () => {
    await setStorageItem('fabGames', listedAssets());
    const runner = Object.create(background);
    runner.isRunInProgress = false;
    const fetchStore = vi.fn(async () => new Response('', { status: 401 }));
    runner.fetchStore = fetchStore;

    await runner.recheckLogins(new Date('2026-12-20T10:00:00Z'));

    expect(fetchStore).toHaveBeenCalledWith(`https://www.fab.com/i/users/me/listings-states?listing_ids=${UIDS[0]}`,
      { credentials: 'include', cache: 'no-store', redirect: 'manual' });
    expect(await getStorageItem('fabLoggedIn')).toBeNull();

    const signedIn = new Response('[]', { status: 200 });
    const cancel = vi.spyOn(signedIn.body!, 'cancel');
    fetchStore.mockImplementation(async () => signedIn);
    await runner.recheckLogins(new Date('2026-12-20T10:05:00Z'));

    expect(await getStorageItem('fabLoggedIn')).toBe(true);
    expect(cancel).toHaveBeenCalledOnce();

    await runner.recheckLogins(new Date('2026-12-20T10:10:00Z'));

    expect(fetchStore).toHaveBeenCalledTimes(2);
  });

  it("rechecks with a claimed asset's uid when nothing is listed, and with the account call without one", async () => {
    await setStorageItem('claimHistory', [
      { title: 'Steam game', platform: Platforms.Steam, link: 'https://store.steampowered.com/app/1/', claimedAt: '2026-12-19T10:00:00.000Z' },
      { title: 'Fab page', platform: Platforms.Fab, link: 'https://www.fab.com/limited-time-free', claimedAt: '2026-12-19T10:00:00.000Z' },
      { title: listings[1].title, platform: Platforms.Fab, link: fabLink(UIDS[1].toUpperCase()), claimedAt: '2026-12-18T10:00:00.000Z' },
    ]);
    const runner = Object.create(background);
    runner.isRunInProgress = false;
    const fetchStore = vi.fn(async () => new Response('[]', { status: 200 }));
    runner.fetchStore = fetchStore;

    await runner.recheckLogins(new Date('2026-12-20T10:00:00Z'));

    expect(fetchStore).toHaveBeenCalledWith(fabStatesUrl(UIDS[1]), { credentials: 'include', cache: 'no-store', redirect: 'manual' });
    expect(await getStorageItem('fabLoggedIn')).toBe(true);

    await setStorageItem('fabLoggedIn', null);
    await setStorageItem('claimHistory', [{ title: 'Steam game', platform: Platforms.Steam, claimedAt: '2026-12-19T10:00:00.000Z' }]);
    fetchStore.mockClear();
    await runner.recheckLogins(new Date('2026-12-20T10:05:00Z'));

    expect(fetchStore).toHaveBeenCalledExactlyOnceWith('https://www.fab.com/i/users/me',
      { credentials: 'include', cache: 'no-store', redirect: 'manual' });
    expect(await getStorageItem('fabLoggedIn')).toBe(true);
  });

  // A fresh install lists nothing until its first check, half an hour later (#541).
  it('shows a sign-in made through "Log in" before the first check, and records no sign-out', async () => {
    await setStorageItem('loginRecheckAt', '2026-12-20T09:59:30.000Z');
    await setStorageItem('loginLinkOpened', { platform: Platforms.Fab, at: '2026-12-20T09:59:40.000Z' });
    const runner = Object.create(background);
    runner.isRunInProgress = false;
    const fetchStore = vi.fn(async () => new Response('{}', { status: 401 }));
    runner.fetchStore = fetchStore;

    await runner.recheckLogins(new Date('2026-12-20T10:00:00Z'));
    expect(await getStorageItem('fabLoggedIn')).toBeNull();

    fetchStore.mockImplementation(async () => new Response('{}', { status: 200 }));
    await runner.recheckLogins(new Date('2026-12-20T10:00:20Z'));
    expect(await getStorageItem('fabLoggedIn')).toBe(true);
  });

  it('records nothing when listings-states redirects', async () => {
    const runner = Object.create(background);
    const fetchStore = vi.fn(async () => ({ status: 0, type: 'opaqueredirect', body: null }) as unknown as Response);
    runner.fetchStore = fetchStore;

    await runner.recheckFabSignIn(UIDS[0]);

    expect(fetchStore).toHaveBeenCalledWith(fabStatesUrl(UIDS[0]), { credentials: 'include', cache: 'no-store', redirect: 'manual' });
    expect(await getStorageItem('fabLoggedIn')).toBeNull();
  });

  // A closed tab or a browser without MAIN-world scripting: logged, rate-limited, never thrown.
  it('logs a page request that gets no answer, once an hour', async () => {
    vi.spyOn(fakeBrowser.scripting, 'executeScript').mockImplementation((async () => {
      throw new Error('Cannot access contents of the page');
    }) as never);
    const runner = Object.create(background);
    const request: FabPageRequest = { kind: 'states', uids: [UIDS[0]] };

    expect(await runner.fabPageRequest(TAB_ID, request)).toEqual(answer(0));
    expect(await runner.fabPageRequest(TAB_ID, request)).toEqual(answer(0));

    const errors = (await logLines()).filter((line) => line.startsWith('error in Fab page request'));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/^error in Fab page request: .*Cannot access contents of the page/);
  });

  it('reads the period from a fab.com tab when the worker gets 403, and claims in that tab', async () => {
    vi.stubGlobal('fetch', respondWith(403, 'Forbidden'));
    const { requests, create, remove } = mockFabTab(signedInFab());
    const runner = fabRunner();

    await runner.runStoreCheck(Platforms.Fab, true, () => runner.getFabGamesList(true, false));

    expect(create).toHaveBeenCalledOnce();
    expect(requests[0]).toEqual({ kind: 'blade' });
    expect((await getStorageItem<{ title: string; claimed?: boolean }[]>('fabGames'))?.map((game) => [game.title, game.claimed === true]))
      .toEqual(listings.map((listing) => [listing.title, true]));
    expect(requests.filter((request) => request.kind === 'add')).toHaveLength(3);
    expect((await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.Fab]))?.lastOkAt).toEqual(expect.any(String));
    expect(runner.claimTabsThisRun).toBe(1);
    expect(remove).toHaveBeenCalledWith(TAB_ID);
  });

  it("records the listing as \"action\" when Cloudflare's check stays in the 403 fallback tab for 60 s", async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', respondWith(403, 'Forbidden'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { requests, executeScript, remove } = mockFabTab(signedInFab(), 'Just a moment...');
    const runner = Object.create(background);
    runner.fetchStore = (input: RequestInfo | URL, init?: RequestInit) => fetchWithRetry(input, init, []);
    runner.waitForTabToLoad = async () => {};
    runner.claimTabsThisRun = 0;
    runner.runOutcomes = [];

    const check = runner.runStoreCheck(Platforms.Fab, true, () => runner.getFabGamesList(true, false));
    await vi.advanceTimersByTimeAsync(60_000);
    await check;

    expect(requests).toEqual([]);
    expect(executeScript).toHaveBeenCalledTimes(21);
    const listingHealth = await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.Fab]);
    expect(listingHealth?.lastOkAt).toBeNull();
    expect(listingHealth?.lastError).toMatchObject({ problem: 'action', detailKey: 'healthFabSecurityCheck' });
    expect(activeProblem(listingHealth!)?.problem).toBe('action');
    expect(runner.runOutcomes).toEqual([{ platform: Platforms.Fab, outcome: 'action' }]);
    expect(fakeBrowser.action.setBadgeText).toHaveBeenCalledWith({ text: '!' });
    expect(remove).toHaveBeenCalledWith(TAB_ID);
    expect(await claimHealth()).toBeNull();
  });

  it("records the listing as \"network\" when the fallback tab's list answers 500", async () => {
    vi.stubGlobal('fetch', respondWith(403, 'Forbidden'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { requests, remove } = mockFabTab(() => answer(500));
    const runner = fabRunner();
    runner.runOutcomes = [];

    await runner.runStoreCheck(Platforms.Fab, true, () => runner.getFabGamesList(true, false));

    expect(requests).toEqual([{ kind: 'blade' }]);
    expect((await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.Fab]))?.lastError).toMatchObject({ problem: 'network' });
    expect(runner.runOutcomes).toEqual([{ platform: Platforms.Fab, outcome: 'network' }]);
    expect(await getStorageItem('fabGames')).toBeNull();
    expect(await getStorageItem('fabClaimAttempts')).toBeNull();
    expect(remove).toHaveBeenCalledWith(TAB_ID);
  });

  it('claims nothing in the 403 fallback tab when list-only mode was switched on before the claim step', async () => {
    vi.stubGlobal('fetch', respondWith(403, 'Forbidden'));
    await setStorageItem('listOnly', true);
    const { requests, create, remove } = mockFabTab(signedInFab());
    const runner = fabRunner();

    await runner.getFabGamesList(true, false);

    expect(create).toHaveBeenCalledOnce();
    expect(requests).toEqual([{ kind: 'blade' }]);
    expect(await getStorageItem<unknown[]>('fabGames')).toHaveLength(3);
    expect(await getStorageItem('fabClaimAttempts')).toBeNull();
    expect(runner.claimTabsThisRun).toBe(0);
    expect(await logLines()).toContain('Fab: stopped because list-only mode was switched on; 3 not claimed');
    expect(remove).toHaveBeenCalledWith(TAB_ID);
  });

  it('only lists from the fab.com tab when the run claims nothing', async () => {
    vi.stubGlobal('fetch', respondWith(403, 'Forbidden'));
    const { requests, create, remove } = mockFabTab(signedInFab());
    const runner = fabRunner();

    await runner.getFabGamesList(false, false);

    expect(create).toHaveBeenCalledOnce();
    expect(requests).toEqual([{ kind: 'blade' }]);
    expect((await getStorageItem<{ title: string }[]>('fabGames'))?.map((game) => game.title)).toEqual(listings.map((listing) => listing.title));
    expect(runner.claimTabsThisRun).toBe(0);
    expect(remove).toHaveBeenCalledWith(TAB_ID);
  });

  // The week's batch is a -100% sale: the tab opens each listing's page and its script (fabCheckoutTab.ts) checks out.
  describe('a -100% sale', () => {
    type ScriptEnd = { kind: string; note: string } | null;
    type Script = (uid: string, send: (action: string, data?: unknown) => Promise<unknown>) => Promise<ScriptEnd>;
    const ORDERED_NOTE = 'licence professional; Buy 0s > Add to library 4s > closed as done 7s';

    // Plays the tab's script: it asks for its task, checks out and reports its end. `tabUrl` is where the tab is after
    // the script; `lag` is how many reads still show the last page after the tab is sent to a listing; `pageGone` says the
    // script's page was replaced (the background's check of its flag reads false).
    type SaleTabOptions = { tabUrl?: (uid: string) => string; lag?: number; pageGone?: boolean };
    function saleTab(script: Script, { tabUrl, lag = 0, pageGone = false }: SaleTabOptions = {}) {
      const library = new Set<string>();
      const { requests, executeScript, create, remove } = mockFabTab(signedInFab([], 'accepted', 200, { library, isSale: true }));
      const runner = fabRunner();
      let clock = 0;
      runner.now = () => clock;
      runner.wait = async (ms: number) => {
        clock += ms;
        if (clock > 60 * 60_000) throw new Error('the virtual clock ran past an hour');
      };
      const opened: string[] = [];
      const tasks: unknown[] = [];
      let current = FAB_FREE_PAGE_URL;
      let next: string | null = null;
      let lagLeft = 0;
      vi.spyOn(fakeBrowser.tabs, 'update').mockImplementation((async (_id: number, change: { url?: string }) => {
        if (change.url) {
          opened.push(change.url);
          next = change.url;
          lagLeft = lag;
        }
        return { id: TAB_ID } as never;
      }) as never);
      vi.spyOn(fakeBrowser.tabs, 'get').mockImplementation((async () => {
        if (next !== null && lagLeft-- <= 0) {
          current = next;
          next = null;
        }
        return { id: TAB_ID, windowId: 1, active: false, status: 'complete', url: current };
      }) as never);
      const scriptFiles: unknown[] = [];
      const pageRequests = executeScript.getMockImplementation()!;
      executeScript.mockImplementation((async (injection: { files?: string[]; args?: unknown[] }) => {
        if (injection.args?.[0] === FAB_CHECKOUT_FLAG) return [{ result: !pageGone }];
        if (!injection.files) return pageRequests(injection as never);
        scriptFiles.push(injection.files);
        const sender = { tab: { id: TAB_ID, windowId: 1, url: current }, url: current, frameId: 0 };
        const send = (action: string, data?: unknown) => runner.handleMessage({ target: 'background', action, data }, sender);
        const task = await send('fabCheckoutTask');
        tasks.push(task);
        if (!task) return [];
        const uid = fabListingUid(current)!;
        const end = await script(uid, async (action, data) => {
          if (action === 'epicOrderPlaced') library.add(uid);
          return send(action, data);
        });
        if (tabUrl) current = tabUrl(uid);
        if (end) await send('fabCheckoutEnd', end);
        return [];
      }) as never);
      return { runner, requests, opened, tasks, scriptFiles, create, remove, library };
    }

    const orders: Script = async (_uid, send) => {
      await send('fabCheckoutStarted');
      await send('epicOrderPlaced');
      return { kind: 'ordered', note: ORDERED_NOTE };
    };

    it("checks out each asset on its own page in the claim tab, as Epic orders, and records them claimed", async () => {
      const { runner, requests, opened, tasks, scriptFiles, remove } = saleTab(orders);

      await runner.getFabGamesList(true, false);

      expect(opened).toEqual(UIDS.map(fabLink));
      expect(scriptFiles).toEqual(UIDS.map(() => ['/fabCheckoutTab.js']));
      expect(tasks).toEqual(UIDS.map((uid) => ({ uid, licence: { name: 'Professional', slug: 'professional' } })));
      expect(requests.filter((request) => request.kind === 'add')).toEqual([]);
      expect(await getStorageItem('fabClaimed')).toEqual(UIDS);
      expect(await claimHealth()).toEqual({ lastOkAt: expect.any(String), lastError: null });
      expect(await claimLines()).toEqual(linesFor('claimed'));
      expect(await getStorageItem<number[]>('epicRecentOrders')).toHaveLength(3);
      expect(remove).toHaveBeenCalledWith(TAB_ID);
    });

    it("waits Epic's 15 s after a checkout before the next one, and frees Epic's checkout slot", async () => {
      const startedAt: number[] = [];
      const { runner } = saleTab(async (uid, send) => {
        startedAt.push(runner.now());
        return orders(uid, send);
      });

      await runner.getFabGamesList(true, false);

      expect(startedAt[1] - startedAt[0]).toBeGreaterThanOrEqual(15_000);
      expect(runner.epicCheckoutHolder).toBeNull();
      expect(runner.fabCheckouts.size).toBe(0);
    });

    it('answers a task only to the tab checking out', async () => {
      const runner = fabRunner();
      const sender = { tab: { id: 99, windowId: 1, url: fabLink(UIDS[0]) }, url: fabLink(UIDS[0]) };

      expect(await runner.handleMessage({ target: 'background', action: 'fabCheckoutTask' }, sender)).toBeNull();
    });

    it("records Epic's checkout pricing an asset as notFree, with its note, and tries it again in a day", async () => {
      const { runner } = saleTab(async () => ({ kind: 'notFree', note: 'licence professional; Buy 0s > paid total 120s' }));

      await runner.getFabGamesList(true, false);

      expect(await claimHealth()).toMatchObject({
        lastError: { problem: 'notFree', detailKey: 'healthEpicNotFree', detail: 'checkout: licence professional; Buy 0s > paid total 120s' },
      });
      expect(await getStorageItem('fabClaimed')).toBeNull();
      expect(Object.keys((await getStorageItem<Record<string, string>>('fabClaimAttempts')) ?? {})).toHaveLength(3);
      expect(await claimLines()).toEqual(linesFor('not-free (checkout: licence professional; Buy 0s > paid total 120s)'));
    });

    it('records a checkout that did not finish as unfinished', async () => {
      const { runner } = saleTab(async () => ({ kind: 'unfinished', note: 'Buy 0s > no checkout after Buy 120s' }));

      await runner.getFabGamesList(true, false);

      expect(await claimHealth()).toMatchObject({
        lastError: { problem: 'unfinished', detailKey: 'healthEpicCheckoutUnfinished', detail: 'checkout: Buy 0s > no checkout after Buy 120s' },
      });
    });

    it('records "changed" when the page or checkout no longer reads as it did', async () => {
      const { runner } = saleTab(async () => ({ kind: 'changed', note: 'no buy button' }));

      await runner.getFabGamesList(true, false);

      expect(await claimHealth()).toMatchObject({ lastError: { problem: 'changed', detail: 'checkout: no buy button' } });
    });

    it("records a sign-out when the tab lands on Epic's sign-in page, and stops there", async () => {
      const { runner, opened } = saleTab(async () => null, { tabUrl: () => 'https://www.epicgames.com/id/login?redirectUrl=x' });

      await runner.getFabGamesList(true, false);

      expect(opened).toEqual([fabLink(UIDS[0])]);
      expect(await getStorageItem('fabLoggedIn')).toBe(false);
      expect(await getStorageItem('fabClaimAttempts')).toEqual({});
    });

    it('shows a captcha as a warning and brings the tab forward, and the claim it finishes clears it', async () => {
      const shown: number[] = [];
      const { runner } = saleTab(async (uid, send) => {
        await send('fabCheckoutStarted');
        await send('fabCheckoutCaptcha');
        shown.push(runner.tabInFront);
        expect((await claimHealth())?.lastError).toMatchObject({ problem: 'captcha', detailKey: 'healthEpicCaptcha' });
        await send('epicOrderPlaced');
        return { kind: 'ordered', note: ORDERED_NOTE };
      });

      await runner.getFabGamesList(true, false);

      expect(shown).toEqual([TAB_ID, TAB_ID, TAB_ID]);
      expect(runner.tabInFront).toBeNull();
      expect(activeProblem(await claimHealth())).toBeNull();
    });

    it('adds the script only once the tab shows the listing, not the page it was on', async () => {
      const { runner, tasks } = saleTab(orders, { lag: 2 });

      await runner.getFabGamesList(true, false);

      expect(tasks).toEqual(UIDS.map((uid) => ({ uid, licence: { name: 'Professional', slug: 'professional' } })));
      expect(await getStorageItem('fabClaimed')).toEqual(UIDS);
    });

    it('gives no task to a frame or page other than the listing checking out', async () => {
      const { runner } = saleTab(async () => null);
      runner.fabCheckouts.set(TAB_ID, { task: { uid: UIDS[0], licence: null }, settle: () => undefined, isAsked: false });
      const ask = (url: string, frameId: number) =>
        runner.handleMessage({ target: 'background', action: 'fabCheckoutTask' }, { tab: { id: TAB_ID, windowId: 1, url }, url, frameId });

      expect(await ask(FAB_FREE_PAGE_URL, 0)).toBeNull();
      expect(await ask(fabLink(UIDS[1]), 0)).toBeNull();
      expect(await ask(fabLink(UIDS[0]), 3)).toBeNull();
      expect(await ask(fabLink(UIDS[0]), 0)).toEqual({ uid: UIDS[0], licence: null });
    });

    it('gives up on a script that never asks for its task, blanks the tab and frees the slot', async () => {
      const { runner, tasks } = saleTab(async () => null);
      runner.giveFabCheckoutTask = () => null;
      const update = vi.mocked(fakeBrowser.tabs.update);

      await runner.getFabGamesList(true, false);

      expect(tasks).toEqual([null, null, null]);
      expect(update).toHaveBeenCalledWith(TAB_ID, { url: 'about:blank' });
      expect(await claimLines()).toEqual(linesFor('unfinished (checkout: checkout script did not start)'));
      expect(runner.epicCheckoutHolder).toBeNull();
      expect(runner.fabCheckouts.size).toBe(0);
    });

    it("ends the wait when the script's page is replaced, and lets the library say whether the order went through", async () => {
      const { runner } = saleTab(async (_uid, send) => {
        await send('fabCheckoutStarted');
        await send('epicOrderPlaced');
        return null;
      }, { pageGone: true });

      await runner.getFabGamesList(true, false);

      expect(await getStorageItem('fabClaimed')).toEqual(UIDS);
      expect(await claimLines()).toEqual(linesFor('claimed'));
      expect(runner.epicCheckoutHolder).toBeNull();
    });

    it('counts a checkout that read as changed after ordering as claimed when the library has it', async () => {
      const { runner } = saleTab(async (_uid, send) => {
        await send('epicOrderPlaced');
        return { kind: 'changed', note: 'Buy 0s > Add to library 4s > paid order after Add to library 6s' };
      });

      await runner.getFabGamesList(true, false);

      expect(await claimLines()).toEqual(linesFor('claimed'));
    });

    it('ignores a captcha message from a tab that is not checking out', async () => {
      const runner = fabRunner();
      const sender = { tab: { id: 99, windowId: 1, url: fabLink(UIDS[0]) }, url: fabLink(UIDS[0]) };

      await runner.handleMessage({ target: 'background', action: 'fabCheckoutCaptcha' }, sender);

      expect(await claimHealth()).toBeNull();
    });
  });
});

// Epic keeps some sign-ins only until the browser closes; its sign-in page then offers the remembered account (#567).
describe('signing in to Epic again with the remembered account', () => {
  const SIGN_IN_TAB = 77;
  const epicGame = (slug: string) => ({ title: slug, platform: Platforms.Epic, link: epicLink(slug), img: '' } as FreeGame);

  beforeEach(async () => {
    fakeBrowser.reset();
    await setStorageItem('epicAccountSelect', true);
    await setStorageItem('epicLoggedIn', false);
  });

  afterEach(() => vi.restoreAllMocks());

  // `onSignInTab` stands for what Epic's page does; claim tabs find the store signed out until it signs in.
  function runner(onSignInTab: (subject: typeof background) => Promise<unknown>) {
    const subject = Object.create(background) as typeof background;
    const claimTabs: string[] = [];
    const tab = { id: SIGN_IN_TAB, active: false, url: 'https://www.epicgames.com/id/login/switch-account' };
    subject.wait = (async () => undefined) as never;
    subject.openEpicProductKeys = async () => new Set();
    vi.spyOn(fakeBrowser.tabs, 'get').mockReset().mockImplementation((async () => tab) as never);
    const create = vi.spyOn(fakeBrowser.tabs, 'create').mockReset().mockImplementation((async () => {
      await onSignInTab(subject);
      return { id: SIGN_IN_TAB };
    }) as never);
    const remove = vi.spyOn(fakeBrowser.tabs, 'remove').mockReset().mockResolvedValue(undefined as never);
    subject.openClaimTab = (async (game: FreeGame) => {
      claimTabs.push(game.title);
      if ((await getStorageItem('epicLoggedIn')) !== true) await subject.recordEpicClaimSignedOut(game.link, '');
      return undefined;
    }) as never;
    return { subject, claimTabs, create, remove, tab };
  }

  const signsIn = async () => setStorageItem('epicLoggedIn', true);
  const answers = (outcome: string) => async (subject: typeof background) => {
    // The page's script reports only once the tab exists.
    setTimeout(() => void subject.handleMessage(
        { target: 'background', action: 'epicSignInResult', data: { outcome } }, { tab: { id: SIGN_IN_TAB } } as never), 0);
  };
  const realWait = (subject: typeof background) => { subject.wait = ((ms: number) => new Promise((r) => setTimeout(r, Math.min(ms, 1)))) as never; };
  const texts = async () => (await readActivityLog()).map((entry) => entry.text);

  it('signs in first and then claims, when Epic is recorded signed out', async () => {
    const { subject, claimTabs, create, remove } = runner(signsIn);

    await subject.claimEpicGames([epicGame('a')], false);

    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ url: expect.stringContaining('www.epicgames.com/id/login'), active: false }));
    expect(remove).toHaveBeenCalledWith(SIGN_IN_TAB);
    expect(claimTabs).toEqual(['a']);
    expect(await texts()).toContain('Epic Games: signed in again with the remembered account');
  });

  it('claims the signed-out game and those held back, once a claim tab found the sign-out', async () => {
    await setStorageItem('epicLoggedIn', true);
    const { subject, claimTabs } = runner(signsIn);
    const open = subject.openClaimTab;
    subject.openClaimTab = (async (game: FreeGame) => {
      if (claimTabs.length === 1) await setStorageItem('epicLoggedIn', false);
      return open.call(subject, game);
    }) as never;

    await subject.claimEpicGames([epicGame('a'), epicGame('b'), epicGame('c')], false);

    expect(claimTabs).toEqual(['a', 'b', 'b', 'c']);
  });

  it('does not reopen an earlier game in the same run when the store renews its session', async () => {
    await setStorageItem('epicLoggedIn', true);
    const seen = (subject: typeof background, generation: number, signedIn: boolean) => subject.handleMessage({
      target: 'background', action: 'epicAccountSeen', data: { generation, signedIn },
    }, { url: epicLink('b') } as never);
    const { subject, claimTabs } = runner(async (r) => { await seen(r, 1, true); });
    const open = subject.openClaimTab;
    subject.openClaimTab = (async (game: FreeGame) => {
      if (claimTabs.length === 1) {
        const signedOut = await seen(subject, 0, false);
        await subject.handleMessage({ target: 'background', action: 'epicClaimSignedOut', data: { generation: signedOut } }, { url: game.link });
      }
      return open.call(subject, game);
    }) as never;
    await subject.claimEpicGames([epicGame('a'), epicGame('b'), epicGame('c')], false);
    expect(claimTabs).toEqual(['a', 'b', 'b', 'c']);
  });

  it('tries once a run, and not again for 12 hours after Epic wanted more', async () => {
    const { subject, create } = runner(answers('needsUser'));
    realWait(subject);

    await subject.claimEpicGames([epicGame('a')], false);
    await subject.claimEpicGames([epicGame('a')], false);

    expect(create).toHaveBeenCalledTimes(1);
    expect(await texts()).toContain('Epic Games: Epic asked for more than the account, so the sign-in is left to the user');

    await subject.claimEpicGames([epicGame('a')], true);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['the switch is off', async () => setStorageItem('epicAccountSelect', false)],
    ['the user signed out', async () => setStorageItem('epicUserSignedOut', true)],
  ])('opens no sign-in page while %s', async (_name, arrange) => {
    const { subject, create } = runner(signsIn);
    await arrange();

    await subject.claimEpicGames([epicGame('a')], true);

    expect(create).not.toHaveBeenCalled();
  });

  it('opens no sign-in page without access to it', async () => {
    const { subject, create } = runner(signsIn);
    withAccess(subject as never, ['epicStore']);

    await subject.claimEpicGames([epicGame('a')], true);

    expect(create).not.toHaveBeenCalled();
  });

  it('opens no sign-in page with nothing to claim', async () => {
    const { subject, create } = runner(signsIn);

    await subject.claimEpicGames([], false);

    expect(create).not.toHaveBeenCalled();
  });

  // Cloudflare's check can cover the store page Epic returns to: the claim tab then reads the sign-in.
  it('lets the claim tab check the sign-in when the store page it returned to shows none', async () => {
    const { subject, claimTabs, tab, remove } = runner(async () => undefined);
    tab.url = 'https://store.epicgames.com/en-US/';
    vi.spyOn(fakeBrowser.tabs, 'reload').mockResolvedValue(undefined as never);
    const open = subject.openClaimTab;
    subject.openClaimTab = (async (game: FreeGame) => {
      expect(await getStorageItem('epicLoggedIn')).toBeNull();
      await setStorageItem('epicLoggedIn', true);
      return open.call(subject, game);
    }) as never;

    await subject.claimEpicGames([epicGame('a')], false);

    expect(claimTabs).toEqual(['a']);
    expect(remove).toHaveBeenCalledWith(SIGN_IN_TAB);
  });

  // Epic's store ignores a new sign-in for 30 s after a page of it found none, which the claim tab's just did.
  it('loads the store page again once Epic looks for the sign-in again', async () => {
    const { subject, claimTabs, tab } = runner(async () => undefined);
    tab.url = 'https://store.epicgames.com/en-US/';
    let waitedMs = 0;
    subject.wait = (async (ms: number) => { waitedMs += ms; }) as never;
    const reload = vi.spyOn(fakeBrowser.tabs, 'reload').mockImplementation((async () => {
      expect(waitedMs).toBeGreaterThan(30_000);
      await setStorageItem('epicLoggedIn', true);
    }) as never);

    await subject.claimEpicGames([epicGame('a')], false);

    expect(reload).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledWith(SIGN_IN_TAB);
    expect(claimTabs).toEqual(['a']);
    expect(await texts()).toContain('Epic Games: signed in again with the remembered account');
  });

  it('signs in once a run and then waits 12 hours when the claim tab still finds a sign-out', async () => {
    const { subject, claimTabs, create } = runner(signsIn);
    subject.openClaimTab = (async (game: FreeGame) => {
      claimTabs.push(game.title);
      await subject.recordEpicClaimSignedOut(game.link, '');
      return undefined;
    }) as never;

    await subject.claimEpicGames([epicGame('a')], false);
    await subject.claimEpicGames([epicGame('a')], false);

    expect(create).toHaveBeenCalledTimes(1);
  });

  it('leaves the tab to a user who is using it', async () => {
    const { subject, tab, remove } = runner(answers('needsUser'));
    realWait(subject);
    tab.active = true;

    await subject.claimEpicGames([epicGame('a')], true);

    expect(remove).not.toHaveBeenCalledWith(SIGN_IN_TAB);
  });

  it('opens no sign-in page once list-only mode is on', async () => {
    const { subject, create } = runner(signsIn);
    await setStorageItem('listOnly', true);

    await subject.claimEpicGames([epicGame('a')], true);

    expect(create).not.toHaveBeenCalled();
  });

  it('shares one sign-in between a run and a card that ask at once', async () => {
    const { subject, create } = runner(signsIn);

    expect(await Promise.all([subject.signInToEpicAgain(false), subject.signInToEpicAgain(true)])).toEqual([true, true]);

    expect(create).toHaveBeenCalledTimes(1);
  });

  it("also signs in for a card's Claim", async () => {
    await setStorageItem('listOnly', true);
    await setStorageItem('epicGames', [epicGame('a')]);
    const { subject, claimTabs } = runner(signsIn);

    await subject.claimPick({ platform: Platforms.Epic, link: epicLink('a') } as never);

    expect(claimTabs).toEqual(['a', 'a']);
  });

  it("tells only its own tab to select an account", async () => {
    const { subject } = runner(signsIn);
    const ask = (id: number) => subject.handleMessage({ target: 'background', action: 'epicSignInTask' }, { tab: { id } } as never);
    expect(await ask(SIGN_IN_TAB)).toBe(false);

    subject.epicSignIn = { tabId: Promise.resolve(SIGN_IN_TAB), end: null, done: Promise.resolve(false) };
    expect(await ask(SIGN_IN_TAB)).toBe(true);
    expect(await ask(5)).toBe(false);
  });

  it('forgets a sign-out and a failed try once the user is signed in', async () => {
    await setStorageItem('epicUserSignedOut', true);
    await setStorageItem('epicSelectFailedAt', new Date().toISOString());
    await setStorageItem('epicLoggedIn', true);

    await Object.create(background).handleStorageChange({ epicLoggedIn: { newValue: true, oldValue: false } }, 'local');

    expect(await getStorageItem('epicUserSignedOut')).toBeNull();
    expect(await getStorageItem('epicSelectFailedAt')).toBeNull();
  });

  it('forgets the chosen account when switched off', async () => {
    await setStorageItem('epicChosenAccount', 'abc');

    await Object.create(background).handleStorageChange({ epicAccountSelect: { newValue: false, oldValue: true } }, 'local');

    expect(await getStorageItem('epicChosenAccount')).toBeNull();
  });
});
