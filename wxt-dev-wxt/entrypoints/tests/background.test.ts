// @vitest-environment node
// Lives under entrypoints/tests/ (not entrypoints/ root) so WXT doesn't treat it
// as a duplicate "background" entrypoint. Node env avoids the esbuild/jsdom clash
// from importing background.ts (which pulls in `#imports`).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { background } from '../background';
import { areDatesDifferent } from '../utils/scheduling';
import { Platforms } from '../enums/platforms';
import { getStorageItem, setStorageItem } from '../hooks/useStorage';
import { INDIEGALA_WHEEL_URL } from '../utils/indieGalaWheel';
import { ExternalPlatform, PRIME_GAMING_HOME_URL } from '../utils/primeGamingGiveaway';
import { GOG_HOME_URL, fetchGiveaway } from '../utils/gogGiveaway';
import { fetchFreebiesPage } from '../utils/indieGalaGiveaway';
import { AccessGroup } from '../utils/optionalAccess';
import { fetchWithRetry } from '../utils/network';
import { activeProblem, HEALTH_KEYS, healthKey, PlatformHealth, recordHealthError } from '../utils/health';
import { NetworkError, StoreChangedError } from '../utils/network';
import { LUNA_REGION_CHECKED_AT_KEY, PRIME_REGIONAL_HOST_KEY } from '../utils/primeGamingApi';
import { WHATS_NEW_SEEN_KEY, WHATS_NEW_VERSION } from '../utils/whatsNew';
import { readActivityLog } from '../utils/activityLog';
import { EPIC_CLAIMED_KEY } from '../utils/epicGames';
import { SKIPPED_GAMES_KEY, getSkippedGames, skipKey } from '../utils/skippedGames';

// Passthrough spies: only the recheckLogins suite swaps in answers.
vi.mock('../utils/gogGiveaway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/gogGiveaway')>();
  return { ...actual, fetchGiveaway: vi.fn(actual.fetchGiveaway) };
});
vi.mock('../utils/indieGalaGiveaway', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/indieGalaGiveaway')>();
  return { ...actual, fetchFreebiesPage: vi.fn(actual.fetchFreebiesPage) };
});

// fake-browser implements neither `permissions` nor `scripting`. Every optional
// host reads as granted by default, so the suites below run with the full
// access those hosts had while they were still required; the access-specific
// tests narrow it per runner via readGrantedAccess. It does not implement the
// toolbar badge either (any run sets it).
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
    // fake-browser doesn't implement action.setBadgeText/setBadgeBackgroundColor
    // (the update branch's own, pre-existing behavior, unrelated to this test).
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

  // When an update happened, next to what went wrong after it (#21, #24).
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
    expect(clear).not.toHaveBeenCalled();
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
  // it: left open, it just sits there (the Firefox wheel/Epic report).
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

  // Regression: a signed-out visit found no Spin button, and the day still
  // counted as done, so signing in later that day got no spin until tomorrow.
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

  // Confirmed live: signed out, Luna says so directly — no claims-page tab
  // is needed to find out, on any day or even for a manual claim.
  it('records a signed-out account without opening any tab', async () => {
    const runner = Object.create(background);
    runner.loadPrimeLookup = async () => ({ status: 'signed-out' });
    runner.claimPrimeOffers = async () => { throw new Error('must not claim'); };
    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };

    await runner.checkPrimeGaming(true);

    expect(opened).toEqual([]);
    expect(await getStorageItem<boolean>('primeGamingLoggedIn')).toBe(false);
  });

  // The worker's cookie jar can differ from the tabs' (e.g. first-party
  // isolation), so an explicit user action still gets the page's verdict.
  it('still checks the claims page for a signed-out answer on a manual claim', async () => {
    const runner = Object.create(background);
    runner.loadPrimeLookup = async () => ({ status: 'signed-out' });
    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };

    await runner.checkPrimeGaming(true, true);

    expect(opened).toEqual([PRIME_GAMING_HOME_URL]);
  });

  // "Get game" on a non-Prime account only leads to Prime sign-up, so no
  // claim tab may open — and neither may the claims-page fallback.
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

  // A different account may sign in next; its membership isn't known yet.
  it('forgets the Prime membership once signed out', async () => {
    await setStorageItem('primeGamingHasPrime', false);
    const runner = Object.create(background);
    runner.loadPrimeLookup = async () => ({ status: 'signed-out' });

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

  // Regression guard: Amazon keeps an offer "unclaimed" while its claim
  // can't finish (e.g. Epic not linked) — an hourly schedule must not
  // reopen its tab every hour.
  it('does not retry the same unclaimed offer within a day on scheduled runs', async () => {
    await setStorageItem('primeGamingClaimGog', true);
    const runner = Object.create(background);
    const claimed: string[][] = [];
    runner.claimGames = async (games: { title: string }[]) => { claimed.push(games.map((g) => g.title)); };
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
});

describe('findLunaRedirectHost', () => {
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

  it('reads the regional site an inactive tab lands on, then closes it', async () => {
    const { runner, created, removed } = tabRunner('https://luna.amazon.fr/claims/home?g=s');

    expect(await runner.findLunaRedirectHost()).toBe('luna.amazon.fr');
    expect(created).toEqual([{ url: 'https://luna.amazon.com/claims/home', active: false }]);
    expect(removed).toEqual([7]);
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

  it('closes the tab when it never loads', async () => {
    const { runner, removed } = tabRunner('about:blank', false);

    await expect(runner.findLunaRedirectHost()).rejects.toThrow(/didn't load/);
    expect(removed).toEqual([7]);
  });
});

describe('checkPrimeGaming fallback (API lookup failed)', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  // Regression (3.3.0 report, France): luna.amazon.com redirected to
  // luna.amazon.fr, outside the granted hosts, so every lookup failed as
  // "Can't reach store" and the claims tab landed where no script runs.
  describe('when Amazon redirects to a regional Luna site that is not granted', () => {
    function regionalRunner(opts: { isRedirecting?: boolean; target?: string | null; granted?: AccessGroup[] } = {}) {
      const opened: string[] = [];
      const detections: number[] = [];
      const runner = Object.create(background);
      withAccess(runner, opts.granted ?? ['primeGaming']);
      runner.loadPrimeLookup = async () => { throw new NetworkError('Failed to fetch'); };
      runner.isRedirectedToRegionalLuna = async () => opts.isRedirecting ?? true;
      runner.findLunaRedirectHost = async () => { detections.push(1); return opts.target === undefined ? 'luna.amazon.fr' : opts.target; };
      runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };
      return { runner, opened, detections };
    }

    it('asks for that one site instead of reporting the store unreachable or opening a dead tab', async () => {
      // What 3.3.0 left behind for these users: it would show next to the notice.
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

    // The redirect is inconsistent: a lookup that happens to get luna.amazon.com
    // proves nothing, so a known site still waiting for its grant is offered
    // without another check or tab.
    it('offers the known site without checking again, even when the redirect check says no', async () => {
      await setStorageItem(PRIME_REGIONAL_HOST_KEY, 'luna.amazon.fr');
      const { runner, detections } = regionalRunner({ isRedirecting: false });

      await runner.checkPrimeGaming(true);

      expect(detections).toHaveLength(0);
      expect(await getStorageItem(PRIME_REGIONAL_HOST_KEY)).toBe('luna.amazon.fr');
    });

    // Review finding: a redirect that leads nowhere the popup can offer (an
    // unknown site, or one already granted that still fails) opened a tab on
    // every scheduled run.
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
      runner.findLunaRedirectHost = async () => { throw new Error("tab didn't load"); };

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

    // Review finding: offline, with a known site, read as "Amazon answered".
    it('reports being offline as unreachable, known site or not', async () => {
      await setStorageItem(PRIME_REGIONAL_HOST_KEY, 'luna.amazon.fr');
      const { runner } = regionalRunner();
      runner.isRedirectedToRegionalLuna = async () => { throw new NetworkError('Failed to fetch'); };

      await runner.checkPrimeGaming(true);

      expect(activeProblem(await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.PrimeGaming]))?.problem).toBe('network');
    });

    // luna.amazon.com can't see a session on amazon.fr, and answers this user
    // about half the time: its "signed out" is no verdict while their own
    // site still waits for the grant.
    it("ignores luna.amazon.com's signed-out answer while the user's site is not granted", async () => {
      await setStorageItem(PRIME_REGIONAL_HOST_KEY, 'luna.amazon.fr');
      await setStorageItem('primeGamingLoggedIn', true);
      await setStorageItem('primeGamingHasPrime', true);
      const runner = Object.create(background);
      withAccess(runner, ['primeGaming']);
      runner.loadPrimeLookup = async () => ({ status: 'signed-out' });
      const opened: string[] = [];
      runner.openTabAndSendActionToContent = async (url: string) => { opened.push(url); };

      await runner.checkPrimeGaming(true, true);

      expect(await getStorageItem('primeGamingLoggedIn')).toBe(true);
      expect(await getStorageItem('primeGamingHasPrime')).toBe(true);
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
      runner.loadPrimeLookup = async () => ({ status: 'signed-out' });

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

  // Regression: the tab used to open on every check regardless of day, even
  // though new Prime Gaming titles only ever land on Thursdays/Fridays.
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

    await expect(runner.checkPrimeGaming(true)).rejects.toThrow();
    expect(await getStorageItem<string>('primeGamingLastCheck')).toBeNull();

    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string) => {
      opened.push(url);
    };
    await runner.checkPrimeGaming(true);
    expect(opened).toEqual([PRIME_GAMING_HOME_URL]);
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

  // Regression (found live): pressing "Claim now" a second time the same day
  // silently skipped Prime Gaming, because only the "Log in" recheck bypassed
  // its day-of-week gate.
  it('forces the Prime Gaming check past its day-of-week gate', async () => {
    const runner = Object.create(background);
    runner.clearGamesList = async () => {};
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
});

// Only status and body are read from these.
function respondWith(status: number, body: string) {
  return vi.fn(async () => new Response(body, { status }));
}

// IndieGala's freebies page listing the given freebies (Leaper by default),
// with the header signed in or out (markup confirmed live, Dec 2026).
function indieGalaFreebiesPage(signedIn: boolean, freebies: [slug: string, title: string][] = [['leaper', 'Leaper']]): string {
  const header = signedIn ? '' : '<div class="header-top-notlogged">Login</div>';
  const cards = freebies.map(([slug, title]) => `
    <div class="products-col-inner"><a class="fit-click" href="https://freebies.indiegala.com/${slug}"></a>
    <img data-img-src="https://www.indiegalacdn.com/imgs/devs/freebies/products/a1db8f5b-f9c3-4004-84fc-ce90d0bb5872/prodmain/1.png"/>
    <div class="product-title">${title}</div></div>`).join('');
  return `<div class="right header-top-user">${header}</div>${cards}`;
}

// GOG's homepage with Dead Age 2 as the running giveaway (or none), cut down
// to the store state the extension reads (shape confirmed live, Nov 2026).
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

  // Regression (3.0 reports: "won't log in even though I'm logged in"): the
  // worker's own checks reached the signed-in account, but only a store tab
  // ever recorded the session, and no tab opens while nothing is claimable.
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

  // Regression (3.1.0, Firefox): IndieGala's session was only ever read in a
  // claim tab, and none opens once "signed out" is stored, so signing in
  // never cleared it. The freebies page the worker fetches anyway shows it.
  it('records a signed-in IndieGala session from the fetched freebies page, even with no freebie', async () => {
    await setStorageItem('indieGalaLoggedIn', false);
    const fetchMock = respondWith(200, '<div class="right header-top-user"><div class="header-top-logged">me</div></div>');
    vi.stubGlobal('fetch', fetchMock);
    const runner = Object.create(background);

    await runner.getIndieGalaGamesList(true);

    expect(await getStorageItem('indieGalaLoggedIn')).toBe(true);
    expect(fetchMock.mock.calls[0]).toEqual([expect.any(String), expect.objectContaining({ credentials: 'include' })]);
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

  // Regression (Dec 2026 store reviews: "not able to add games of IndieGala"):
  // a run while signed out stored every listed freebie as seen without
  // claiming it, and later runs claim only titles missing from that list, so
  // the freebies listed before signing in were never claimed.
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

  // Same reports, other path: with no login state stored yet, the claim tab
  // opens and IndieGala answers "login". That freebie must be tried again on
  // the first run that finds the session, not a day later.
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

  // A claim that fails for another reason (IndieGala's error, a changed page,
  // a tab that never answered) must not reopen on every run: hourly, at the
  // shortest setting. It waits a day, like Epic's and Prime Gaming's.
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

  // The fallback listing tab (indiegala.content.ts) used to have every listed
  // freebie claimed again on each run it served.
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

  // Regression (3.0): gog.com opened on every scheduled run, hourly at the
  // shortest setting, with nothing to claim.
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

  it('dedupes games sharing the same link into a single tab, but badges the pre-dedupe count', async () => {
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
    // at the same claim page, so the tab-open loop must collapse to one visit
    // while the badge still reports how many games were actually claimable.
    const sharedLink = 'https://gaming.amazon.com/home';
    await runner.claimGames([
      { title: 'Offer A', platform: Platforms.PrimeGaming, link: sharedLink },
      { title: 'Offer B', platform: Platforms.PrimeGaming, link: sharedLink },
    ] as any);

    expect(opened).toEqual([sharedLink]);
    expect(badgeTexts).toEqual(['2']);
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
    expect(badgeTexts).toEqual(['2']);
  });

  it('spaces tab opens with a wait, but skips waiting after the last one', async () => {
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
      { title: 'A', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/a' },
      { title: 'B', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/b' },
      { title: 'C', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/c' },
    ] as any);

    expect(opened).toHaveLength(3);
    // One wait between each pair of opens (3 games -> 2 waits), none trailing.
    expect(waits).toHaveLength(2);
  });
});

// Skipped games (see skippedGames.ts): the user pressed Skip on the popup's
// card, and no claim tab may open for that game again while it is listed.
describe('skipped games', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  function recordOpenedTabs(runner: Record<string, unknown>) {
    const opened: string[] = [];
    runner.openTabAndSendActionToContent = async (url: string) => {
      opened.push(url);
    };
    runner.wait = async () => {};
    runner.setBadgeText = async () => {};
    return opened;
  }

  it('opens no tab for a game the user skipped, and one for the rest', async () => {
    await setStorageItem(SKIPPED_GAMES_KEY, { 'epic:p/a': '2026-12-11T00:00:00.000Z' });
    const runner = Object.create(background);
    const opened = recordOpenedTabs(runner);

    await runner.claimGames([
      { title: 'A', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/a' },
      { title: 'B', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/b' },
    ] as any);

    expect(opened).toHaveLength(1);
    expect(opened[0]).toContain('/p/b');
  });

  it('opens no tab at all when every game is skipped', async () => {
    await setStorageItem(SKIPPED_GAMES_KEY, {
      'epic:p/a': '2026-12-11T00:00:00.000Z',
      'epic:p/b': '2026-12-11T00:00:00.000Z',
    });
    const runner = Object.create(background);
    const opened = recordOpenedTabs(runner);

    await runner.claimGames([
      { title: 'A', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/a' },
      { title: 'B', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/b' },
    ] as any);

    expect(opened).toEqual([]);
  });

  // The badge counts what the run will claim: a skipped game must not be
  // counted as a claim tab that is about to open.
  it('badges only the games it will actually claim', async () => {
    await setStorageItem(SKIPPED_GAMES_KEY, { 'epic:p/a': '2026-12-11T00:00:00.000Z' });
    const badgeTexts: string[] = [];
    const runner = Object.create(background);
    recordOpenedTabs(runner);
    runner.setBadgeText = async (text: string) => {
      badgeTexts.push(text);
    };

    await runner.claimGames([
      { title: 'A', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/a' },
      { title: 'B', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/b' },
      { title: 'C', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/c' },
    ] as any);

    expect(badgeTexts).toEqual(['2']);
  });

  it('keeps the skip across the store that keys it, so a Steam game is unaffected', async () => {
    await setStorageItem(SKIPPED_GAMES_KEY, { 'epic:p/a': '2026-12-11T00:00:00.000Z' });
    const runner = Object.create(background);
    const opened = recordOpenedTabs(runner);

    await runner.claimGames([
      { title: 'Steam game', platform: Platforms.Steam, link: 'https://store.steampowered.com/app/1/' },
    ] as any);

    expect(opened).toHaveLength(1);
  });

  // The popup's toggle arrives as a background message, so the handler is
  // what decides whether a key is well formed enough to write.
  it('records a game the popup asks to skip, and drops it again when asked', async () => {
    const runner = Object.create(background);

    await runner.handleMessage({ target: 'background', action: 'setGameSkipped', data: { key: 'epic:p/a', skipped: true } });
    expect(await getSkippedGames()).toEqual({ 'epic:p/a': expect.any(String) });

    await runner.handleMessage({ target: 'background', action: 'setGameSkipped', data: { key: 'epic:p/a', skipped: false } });
    expect(await getSkippedGames()).toEqual({});
  });

  it('restores skipped games across platforms without starting a claim or clearing other records', async () => {
    await setStorageItem(SKIPPED_GAMES_KEY, {
      'epic:p/a': '2026-12-11T00:00:00.000Z',
      'steam:https://store.steampowered.com/app/1/': '2026-12-11T00:00:00.000Z',
    });
    await setStorageItem(EPIC_CLAIMED_KEY, ['p/already-owned']);
    const runner = Object.create(background);
    const opened = recordOpenedTabs(runner);

    await runner.handleMessage({ target: 'background', action: 'clearSkippedGames' });

    expect(await getSkippedGames()).toEqual({});
    expect(await getStorageItem(EPIC_CLAIMED_KEY)).toEqual(['p/already-owned']);
    expect(opened).toHaveLength(0);
    expect((await readActivityLog()).at(-1)?.text).toBe('restored all skipped games');

    await runner.claimGames([
      { title: 'Restored Epic', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/a' },
      { title: 'Restored Steam', platform: Platforms.Steam, link: 'https://store.steampowered.com/app/1/' },
    ] as any);

    expect(opened).toEqual([
      'https://store.epicgames.com/en-US/p/a?lang=en-US',
      'https://store.steampowered.com/app/1/',
    ]);
  });

  describe('restoring Steam giveaways', () => {
    const steamGame = (id: number, title: string, claimed = false) => ({
      title, platform: Platforms.Steam, link: `https://store.steampowered.com/app/${id}/`, img: '', claimed,
    });
    const restoredA = steamGame(301, 'Restored A');
    const restoredB = steamGame(302, 'Restored B');
    const owned = steamGame(303, 'Owned', true);
    const seen = steamGame(304, 'Seen');
    const searchPage = (games = [restoredA, restoredB, owned, seen]) =>
      `<div id="search_result_container">${games.map((game) =>
        `<a class="search_result_row" href="${game.link}"><span class="title">${game.title}</span></a>`
      ).join('')}</div>`;

    function runnerWithSearch(html: string) {
      const runner = Object.create(background);
      runner.fetchStore = async () => new Response(html, { status: 200 });
      runner.loadSteamOwnedApps = async () => new Set([303]);
      return runner;
    }

    it('makes a restored Steam game new for the next automatic check, without repeating other claims', async () => {
      await setStorageItem('steamGames', [owned, seen]);
      await setStorageItem(SKIPPED_GAMES_KEY, { [skipKey(restoredA)!]: '2026-12-11T00:00:00.000Z' });
      const runner = runnerWithSearch(searchPage([restoredA, owned, seen]));
      const opened = recordOpenedTabs(runner);

      await runner.getSteamGamesList(true);
      expect(opened).toEqual([]);
      expect((await getStorageItem<any[]>('steamGames'))?.map((game) => game.title)).toEqual(['Restored A', 'Owned', 'Seen']);

      await runner.handleMessage({ target: 'background', action: 'setGameSkipped', data: { key: skipKey(restoredA), skipped: false } });
      expect((await getStorageItem<any[]>('steamGames'))?.map((game) => game.title)).toEqual(['Restored A', 'Owned', 'Seen']);
      expect((await getStorageItem<any[]>('steamGames'))?.find((game) => game.title === 'Restored A')?.retryAfterSkip).toBeTruthy();
      expect(opened).toEqual([]);
      await runner.getSteamGamesList(true);
      expect(opened).toEqual([restoredA.link]);
      await runner.getSteamGamesList(true);
      expect(opened).toEqual([restoredA.link]);
    });

    it('bulk-restores only skipped unowned Steam entries and keeps ownership marks when lookup fails', async () => {
      await setStorageItem('steamGames', [restoredA, restoredB, owned, seen]);
      await setStorageItem(SKIPPED_GAMES_KEY, {
        [skipKey(restoredA)!]: '2026-12-11T00:00:00.000Z',
        [skipKey(restoredB)!]: '2026-12-11T00:00:00.000Z',
        [skipKey(owned)!]: '2026-12-11T00:00:00.000Z',
        'epic:p/a': '2026-12-11T00:00:00.000Z',
      });
      const runner = runnerWithSearch(searchPage());
      runner.loadSteamOwnedApps = async () => null;
      const opened = recordOpenedTabs(runner);

      await runner.handleMessage({ target: 'background', action: 'clearSkippedGames' });
      expect(await getSkippedGames()).toEqual({});
      expect((await getStorageItem<any[]>('steamGames'))?.map((game) => game.title)).toEqual(['Restored A', 'Restored B', 'Owned', 'Seen']);
      expect((await getStorageItem<any[]>('steamGames'))?.filter((game) => game.retryAfterSkip).map((game) => game.title)).toEqual(['Restored A', 'Restored B']);
      expect((await getStorageItem<any[]>('steamGames'))?.find((game) => game.title === 'Owned')).toEqual(owned);
      expect(opened).toEqual([]);
      await runner.getSteamGamesList(true);
      expect(opened).toEqual([restoredA.link, restoredB.link]);
      expect((await getStorageItem<any[]>('steamGames'))?.find((game) => game.title === 'Owned')?.claimed).toBe(true);
      await runner.getSteamGamesList(true);
      expect(opened).toEqual([restoredA.link, restoredB.link]);
    });

    it('keeps a restored Steam retry through listing-only refreshes and a new skip', async () => {
      await setStorageItem('steamGames', [restoredA, seen]);
      await setStorageItem(SKIPPED_GAMES_KEY, { [skipKey(restoredA)!]: '2026-12-11T00:00:00.000Z' });
      const runner = runnerWithSearch(searchPage([restoredA, seen]));
      const opened = recordOpenedTabs(runner);

      await runner.handleMessage({ target: 'background', action: 'setGameSkipped', data: { key: skipKey(restoredA), skipped: false } });
      await runner.getSteamGamesList(false);
      expect(opened).toEqual([]);
      expect((await getStorageItem<any[]>('steamGames'))?.find((game) => game.title === 'Restored A')?.retryAfterSkip).toBeTruthy();
      await runner.handleMessage({ target: 'background', action: 'setGameSkipped', data: { key: skipKey(restoredA), skipped: true } });
      await runner.getSteamGamesList(true);
      expect(opened).toEqual([]);
      expect((await getStorageItem<any[]>('steamGames'))?.find((game) => game.title === 'Restored A')?.retryAfterSkip).toBeTruthy();
      await runner.handleMessage({ target: 'background', action: 'setGameSkipped', data: { key: skipKey(restoredA), skipped: false } });
      await runner.getSteamGamesList(true);
      expect(opened).toEqual([restoredA.link]);
      expect((await getStorageItem<any[]>('steamGames'))?.some((game) => game.retryAfterSkip)).toBe(false);
    });

    it('rechecks skips before opening the next game after the spacing wait', async () => {
      const first = { title: 'First', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/first' };
      const second = { title: 'Second', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/second' };
      const runner = Object.create(background);
      const opened = recordOpenedTabs(runner);
      runner.wait = async () => {
        await runner.handleMessage({ target: 'background', action: 'setGameSkipped', data: { key: skipKey(second as any), skipped: true } });
      };

      await runner.claimGames([first, second] as any);

      expect(opened).toEqual(['https://store.epicgames.com/en-US/p/first?lang=en-US']);
    });

    it('preserves a restore requested during the ownership lookup of an older refresh', async () => {
      await setStorageItem('steamGames', [restoredA, seen]);
      await setStorageItem(SKIPPED_GAMES_KEY, { [skipKey(restoredA)!]: '2026-12-11T00:00:00.000Z' });
      const runner = runnerWithSearch(searchPage([restoredA, seen]));
      const opened = recordOpenedTabs(runner);
      let readingOwnership!: () => void;
      let finishOwnership!: () => void;
      const started = new Promise<void>((resolve) => { readingOwnership = resolve; });
      const release = new Promise<void>((resolve) => { finishOwnership = resolve; });
      runner.loadSteamOwnedApps = async () => { readingOwnership(); await release; return new Set<number>(); };

      const refreshing = runner.getSteamGamesList(true);
      await started;
      await runner.handleMessage({ target: 'background', action: 'setGameSkipped', data: { key: skipKey(restoredA), skipped: false } });
      finishOwnership();
      await refreshing;
      expect(opened).toEqual([]);
      expect((await getStorageItem<any[]>('steamGames'))?.map((game) => game.title)).toEqual(['Restored A', 'Seen']);
      expect((await getStorageItem<any[]>('steamGames'))?.find((game) => game.title === 'Restored A')?.retryAfterSkip).toBeTruthy();
      runner.loadSteamOwnedApps = async () => new Set<number>();
      await runner.getSteamGamesList(true);
      expect(opened).toEqual([restoredA.link]);
      await runner.getSteamGamesList(true);
      expect(opened).toEqual([restoredA.link]);
    });

    it('does not consume a newer restoration when an older restored retry is finishing', async () => {
      await setStorageItem('steamGames', [restoredA]);
      await setStorageItem(SKIPPED_GAMES_KEY, { [skipKey(restoredA)!]: '2026-12-11T00:00:00.000Z' });
      const runner = runnerWithSearch(searchPage([restoredA]));
      const opened = recordOpenedTabs(runner);
      await runner.handleMessage({ target: 'background', action: 'setGameSkipped', data: { key: skipKey(restoredA), skipped: false } });
      const firstToken = (await getStorageItem<any[]>('steamGames'))?.[0].retryAfterSkip;
      let startedClaim!: () => void;
      let finishClaim!: () => void;
      const started = new Promise<void>((resolve) => { startedClaim = resolve; });
      const release = new Promise<void>((resolve) => { finishClaim = resolve; });
      const claimGames = runner.claimGames.bind(runner);
      runner.claimGames = async (games: any[]) => { await claimGames(games); startedClaim(); await release; };

      const refreshing = runner.getSteamGamesList(true);
      await started;
      await runner.handleMessage({ target: 'background', action: 'setGameSkipped', data: { key: skipKey(restoredA), skipped: true } });
      await runner.handleMessage({ target: 'background', action: 'setGameSkipped', data: { key: skipKey(restoredA), skipped: false } });
      finishClaim();
      await refreshing;
      const nextToken = (await getStorageItem<any[]>('steamGames'))?.[0].retryAfterSkip;
      expect(nextToken).toBeTruthy();
      expect(nextToken).not.toBe(firstToken);
      runner.claimGames = claimGames;
      await runner.getSteamGamesList(true);
      expect(opened).toEqual([restoredA.link, restoredA.link]);
      await runner.getSteamGamesList(true);
      expect(opened).toEqual([restoredA.link, restoredA.link]);
    });

    it('does not reset a seen Steam game when unskip did not restore an existing skip', async () => {
      await setStorageItem('steamGames', [seen]);
      const runner = runnerWithSearch(searchPage([seen]));
      const opened = recordOpenedTabs(runner);

      await runner.handleMessage({ target: 'background', action: 'setGameSkipped', data: { key: skipKey(seen), skipped: false } });
      expect(await getStorageItem('steamGames')).toEqual([seen]);
      await runner.getSteamGamesList(true);
      expect(opened).toEqual([]);
    });

    it('forgets a Steam skip across an empty giveaway period so a later giveaway can be claimed', async () => {
      await setStorageItem('steamGames', [restoredA]);
      await setStorageItem(SKIPPED_GAMES_KEY, {
        [skipKey(restoredA)!]: '2026-12-11T00:00:00.000Z',
        'epic:p/a': '2026-12-11T00:00:00.000Z',
      });
      const runner = runnerWithSearch(searchPage([]));
      const opened = recordOpenedTabs(runner);

      await runner.getSteamGamesList(true);
      expect(await getStorageItem('steamGames')).toEqual([]);
      expect(await getSkippedGames()).toEqual({ 'epic:p/a': '2026-12-11T00:00:00.000Z' });
      runner.fetchStore = async () => new Response(searchPage([restoredA]), { status: 200 });
      await runner.getSteamGamesList(true);
      expect(opened).toEqual([restoredA.link]);
    });
  });

  it('writes nothing for a key a bug could fabricate', async () => {
    const runner = Object.create(background);

    await runner.handleMessage({ target: 'background', action: 'setGameSkipped', data: { key: 'nintendo:p/a', skipped: true } });
    await runner.handleMessage({ target: 'background', action: 'setGameSkipped', data: { key: 'epic:', skipped: true } });
    await runner.handleMessage({ target: 'background', action: 'setGameSkipped', data: { skipped: true } });

    expect(await getSkippedGames()).toEqual({});
  });

  // The activity log carries it, so a problem report shows why a game was left
  // alone.
  it('notes the skip in the activity log', async () => {
    const runner = Object.create(background);

    await runner.handleMessage({ target: 'background', action: 'setGameSkipped', data: { key: 'epic:p/a', skipped: true } });

    expect((await readActivityLog()).at(-1)?.text).toBe('skipped a game (epic:p/a)');
  });

  // Issue #106: a claim tab that found the offer unavailable in this region
  // reports it, and the game joins the skip list so no later run reopens a tab
  // for a page that can only say the same thing.
  it('records a region-locked claim tab as skipped, from the tab address', async () => {
    const runner = Object.create(background);

    await runner.handleMessage(
      { target: 'background', action: 'epicClaimRegionLocked', data: { evidence: 'This content is currently unavailable in your platform or region.' } },
      { url: 'https://store.epicgames.com/en-US/p/pinlody-midnight-gold-0befd9?lang=en-US' },
    );

    expect(await getSkippedGames()).toEqual({ 'epic:p/pinlody-midnight-gold-0befd9': expect.any(String) });
    expect((await readActivityLog()).at(-1)?.text).toContain('unavailable in this region');
  });

  // The address comes from the browser, but a message with none (or one that
  // names no product) must not skip anything.
  it('skips nothing for a region-locked report with no product in its address', async () => {
    const runner = Object.create(background);

    await runner.handleMessage({ target: 'background', action: 'epicClaimRegionLocked', data: { evidence: 'x' } }, {});
    await runner.handleMessage({ target: 'background', action: 'epicClaimRegionLocked', data: { evidence: 'x' } },
      { url: 'https://store.epicgames.com/en-US/free-games' });

    expect(await getSkippedGames()).toEqual({});
  });

  // Regression: claimGames filtered skipped games, but IndieGala stamped its
  // attempt record before calling it, so a skipped freebie was recorded as
  // "tried less than a day ago" — a retry the run would never make.
  it('does not record a skipped IndieGala freebie as attempted', async () => {
    vi.stubGlobal('fetch', respondWith(200, indieGalaFreebiesPage(true, [['leaper', 'Leaper']])));
    await setStorageItem(SKIPPED_GAMES_KEY, {
      'indiegala:https://freebies.indiegala.com/leaper': new Date().toISOString(),
    });
    const runner = Object.create(background);
    const claimed: string[] = [];
    runner.claimGames = async (games: { title: string }[]) => { claimed.push(...games.map((g) => g.title)); };

    await runner.getIndieGalaGamesList(true);

    expect(claimed).toEqual([]);
    // The record is still written (updateClaimAttempts always writes), but the
    // skipped freebie must not be in it.
    expect(await getStorageItem('indieGalaClaimAttempts')).toEqual({});
  });

  // Same, for GOG: the giveaway is skipped, so no tab and no gogClaimAttempt
  // stamp that would later suppress a real attempt.
  it('does not record a skipped GOG giveaway as attempted', async () => {
    vi.stubGlobal('fetch', gogRespondWith(200, '{"isClaimed":false}'));
    const listed = await fetchGiveaway(fetch as never);
    expect(listed.game).not.toBeNull();
    await setStorageItem(SKIPPED_GAMES_KEY, { [skipKey(listed.game!)!]: new Date().toISOString() });
    const runner = Object.create(background);
    const claimed: string[] = [];
    runner.claimGames = async (games: { title: string }[]) => { claimed.push(...games.map((g) => g.title)); };

    await runner.getGogGamesList(true);

    expect(claimed).toEqual([]);
    expect(await getStorageItem('gogClaimAttempt')).toBeNull();
    expect((await readActivityLog()).at(-1)?.text).toBe('GOG: skipped, so no claim tab opened');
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
});

// Regression (3.5.0): a store with nothing free returned before writing its
// list, so the popup kept showing the last giveaway long after it ended.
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

  // Regression (#50): the giveaway comes from the public homepage, so it
  // shows even when the worker's status check isn't signed in.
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

describe('waitForTabToLoad', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Regression (3.1.0, confirmed live in Firefox 145): right after
  // tabs.create, Firefox reports the new tab as "complete" on about:blank.
  // Taking that as the page's load sent the claim message into a page still
  // loading, so the ~3s of retries ran out and the tab sat there unclaimed
  // (Epic) or unspun (IndieGala's wheel).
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

  // Regression: the flag used to be written before the tab/message attempt,
  // so a failed open (tab never loads, content script unreachable) still
  // marked the day as "checked" and silently skipped the wheel until tomorrow.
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

// A feature is effective only when its flag is on AND its optional hosts are
// granted. Updating from a release without these hosts leaves every flag as it
// was but grants nothing, so the flag alone must never be enough.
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

describe('getEpicGamesList claiming', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function epicRunner(openKeys: string[] = []) {
    const runner = Object.create(background);
    const claimed: string[][] = [];
    runner.claimGames = async (games: { link: string }[]) => { claimed.push(games.map((g) => g.link)); };
    runner.openEpicProductKeys = async () => new Set(openKeys);
    return { runner, claimed };
  }

  // Regression (3.0 report: "0 games claimed"): a game counted as done as soon
  // as it was listed, so one failed claim tab (e.g. Epic's redesigned buy
  // button) meant it was never tried again that week.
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
  it('claims nothing automatically while Epic reports the account signed out', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    await setStorageItem('epicLoggedIn', false);
    const { runner, claimed } = epicRunner();

    await runner.getEpicGamesList(true);
    expect(claimed).toEqual([]);
    expect((await readActivityLog()).at(-1)?.text).toBe('Epic Games: signed out, so no claim tab opened');

    await runner.getEpicGamesList(true, true);
    expect(claimed).toHaveLength(1);
  });

  it('logs the games left for their daily retry', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    const { runner } = epicRunner();

    await runner.getEpicGamesList(true);
    await runner.getEpicGamesList(true);

    expect((await readActivityLog()).at(-1)?.text).toBe('Epic Games: 1 game tried less than a day ago waits for its retry');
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

  it('forgets confirmed games once Epic stops listing them', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    await setStorageItem('epicClaimed', ['p/last-weeks-game', 'p/home-19212a']);
    const { runner } = epicRunner();

    await runner.getEpicGamesList(true);

    expect(await getStorageItem('epicClaimed')).toEqual(['p/home-19212a']);
  });

  // Skipped games follow the same rule as claimed ones: left out before the
  // attempt is recorded, so a run never counts a claim it will not make as one
  // it tried, and forced past the daily limit too.
  it('leaves a skipped game out, on automatic runs and on a forced one', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a', 'sker-ritual-aac702'));
    await setStorageItem(SKIPPED_GAMES_KEY, { 'epic:p/home-19212a': '2026-12-01T00:00:00.000Z' });
    const { runner, claimed } = epicRunner();

    await runner.getEpicGamesList(true);
    await runner.getEpicGamesList(true, true);

    expect(claimed).toEqual([[epicLink('sker-ritual-aac702')], [epicLink('sker-ritual-aac702')]]);
    expect(Object.keys((await getStorageItem<Record<string, string>>('epicClaimAttempts')) ?? {}))
      .toEqual([epicLink('sker-ritual-aac702')]);
  });

  it('forgets a skipped game once Epic stops listing it', async () => {
    vi.stubGlobal('fetch', epicPromotions('home-19212a'));
    await setStorageItem(SKIPPED_GAMES_KEY, {
      'epic:p/last-weeks-game': '2026-12-01T00:00:00.000Z',
      'epic:p/home-19212a': '2026-12-01T00:00:00.000Z',
    });
    const { runner } = epicRunner();

    await runner.getEpicGamesList(true);

    expect(await getSkippedGames()).toEqual({ 'epic:p/home-19212a': '2026-12-01T00:00:00.000Z' });
  });
});

// Epic's store search and mobile store, each answering by URL next to the
// curated feed (shapes as confirmed live, Nov 30 2026).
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

function epicSources(answers: { curated: EpicAnswer; sales?: EpicAnswer; mobile?: EpicAnswer }) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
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
    const claimed: string[][] = [];
    runner.claimGames = async (games: { link: string }[]) => { claimed.push(games.map((g) => g.link)); };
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

  // Issue #16: a publisher's -100% sale never shows up in the curated feed.
  it('lists and claims a game on a -100% sale after the curated ones', async () => {
    vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer('bread-and-fred-1db362'), sales: salesAnswer('contractor-1b1b57') }));
    const { runner, claimed } = epicRunner();

    await runner.getEpicGamesList(true);

    const expected = [epicLink('bread-and-fred-1db362'), epicLink('contractor-1b1b57')];
    expect(await listedLinks()).toEqual(expected);
    expect(claimed).toEqual([expected]);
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

describe('Epic skip pruning across source merges', () => {
  const slug = 'bread-and-fred-1db362';
  const key = `epic:p/${slug}`;
  const skippedAt = '2026-01-01T12:00:00.000Z';
  const laterStart = '2026-12-01T00:00:00.000Z';

  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function datedSales(...starts: (string | undefined)[]): EpicAnswer {
    return () => new Response(JSON.stringify({
      data: { Catalog: { searchStore: { elements: starts.map((startDate) => ({
        ...saleElement(slug),
        promotions: { promotionalOffers: [{ promotionalOffers: [{ startDate, endDate: '2027-01-01T00:00:00Z' }] }] },
      })) } } },
    }));
  }

  function wiringRunner() {
    const runner = Object.create(background) as typeof background;
    runner.fetchStore = (input: RequestInfo | URL, init?: RequestInit) => fetchWithRetry(input, init, []);
    runner.openEpicProductKeys = async () => new Set<string>();
    const opened = vi.fn(async (_url: string, _action: string) => {});
    runner.openTabAndSendActionToContent = opened;
    return { runner, opened };
  }

  async function expectSkippedWithoutClaim(opened: ReturnType<typeof wiringRunner>['opened']) {
    expect(await getSkippedGames()).toEqual({ [key]: skippedAt });
    expect(opened).not.toHaveBeenCalled();
    expect(await getStorageItem('epicClaimAttempts')).toEqual({});
    expect((await getStorageItem<{ link: string }[]>('epicGames'))?.map((game) => game.link))
      .toEqual([epicLink(slug)]);
  }

  // The curated version starts after this skip. A second version must still
  // participate in pruning even though the popup and claim list keep one card.
  it.each([
    undefined,
    '1970-01-01T00:00:00.000Z',
    '2025-12-01T00:00:00.000Z',
    skippedAt,
  ])('retains a skip when the same product from sales has an unknown or old start (%s)', async (startDate) => {
    await setStorageItem(SKIPPED_GAMES_KEY, { [key]: skippedAt });
    vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer(slug), sales: datedSales(startDate) }));
    const { runner, opened } = wiringRunner();

    await runner.getEpicGamesList(true);

    await expectSkippedWithoutClaim(opened);
  });

  it('keeps every version from one extra source before the display merge', async () => {
    await setStorageItem(SKIPPED_GAMES_KEY, { [key]: skippedAt });
    vi.stubGlobal('fetch', epicSources({ curated: curatedAnswer(slug), sales: datedSales(laterStart, undefined) }));
    const { runner, opened } = wiringRunner();

    await runner.getEpicGamesList(true);

    await expectSkippedWithoutClaim(opened);
  });

  it('keeps an undated mobile version alongside dated sales and curated versions', async () => {
    await setStorageItem('epicAndroidCheck', true);
    await setStorageItem(SKIPPED_GAMES_KEY, { [key]: skippedAt });
    const fetchMock = epicSources({
      curated: curatedAnswer(slug),
      sales: datedSales(laterStart),
      mobile: () => new Response(JSON.stringify({ data: [{ type: 'freeGame', offers: [{ content: {
        title: 'The same product on Android',
        mapping: { slug },
        purchase: [{ purchaseType: 'Claim', purchaseStateEffectiveDate: laterStart }],
      } }] }] })),
    });
    vi.stubGlobal('fetch', fetchMock);
    const { runner, opened } = wiringRunner();

    await runner.getEpicGamesList(true);

    await expectSkippedWithoutClaim(opened);
    expect(requestedHosts(fetchMock)).toContain('egs-platform-service.store.epicgames.com');
  });

  it('expires only when all versions start later and still opens one tab and records one attempt', async () => {
    await setStorageItem(SKIPPED_GAMES_KEY, { [key]: skippedAt });
    vi.stubGlobal('fetch', epicSources({
      curated: curatedAnswer(slug),
      sales: datedSales(laterStart, '2026-12-02T00:00:00.000Z'),
    }));
    const { runner, opened } = wiringRunner();

    await runner.getEpicGamesList(true);

    expect(await getSkippedGames()).toEqual({});
    expect(opened).toHaveBeenCalledTimes(1);
    expect(opened).toHaveBeenCalledWith(`${epicLink(slug)}?lang=en-US`, 'claimGames');
    expect(Object.keys((await getStorageItem<Record<string, string>>('epicClaimAttempts')) ?? {}))
      .toEqual([epicLink(slug)]);
    const listed = await getStorageItem<{ link: string; description?: string }[]>('epicGames');
    expect(listed).toHaveLength(1);
    expect(listed?.[0].description).not.toBe('from the store search');
    expect(await getStorageItem('epicClaimed')).toEqual([]);
  });

  it('does not prune any skip when an extra source fails despite a later curated start', async () => {
    const skipped = { [key]: skippedAt, 'epic:p/missing-source-product': skippedAt };
    await setStorageItem(SKIPPED_GAMES_KEY, skipped);
    vi.stubGlobal('fetch', epicSources({
      curated: curatedAnswer(slug),
      sales: () => new Response('', { status: 400 }),
    }));
    const { runner, opened } = wiringRunner();

    await expect(runner.getEpicGamesList(true)).rejects.toBeInstanceOf(StoreChangedError);

    expect(await getSkippedGames()).toEqual(skipped);
    expect(opened).not.toHaveBeenCalled();
    expect(await getStorageItem('epicClaimAttempts')).toEqual({});
  });
});

// The captcha warning's "Try again" (see HealthStatus).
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
    runner.clearGamesList = vi.fn(async () => {});
    return { runner, runs, release: () => release() };
  }

  it("ignores \"Claim now\" while a run is in progress, leaving the lists alone", async () => {
    const { runner, runs, release } = busyRunner();
    const first = runner.handleMessage({ target: 'background', action: 'claim' });
    await vi.waitFor(() => expect(runs).toEqual(['all']));
    runner.clearGamesList.mockClear();

    await runner.handleMessage({ target: 'background', action: 'claim' });
    release();
    await first;

    expect(runs).toEqual(['all']);
    expect(runner.clearGamesList).not.toHaveBeenCalled();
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

  it('takes "Claim now" again once the run is over', async () => {
    const { runner, runs, release } = busyRunner();
    release();

    await runner.handleMessage({ target: 'background', action: 'claim' });
    await runner.handleMessage({ target: 'background', action: 'retryEpicClaim' });

    expect(runs).toEqual(['all', 'epic']);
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

  // Regression: after the API failed, a tab opened on the store home page to
  // scrape it with selectors Epic's redesign removed, which never found anything.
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

  it('records what a claim tab reports and flags a problem on the toolbar', async () => {
    const runner = Object.create(background);
    const badges: string[] = [];
    runner.setBadgeText = async (text: string) => { badges.push(text); };

    await runner.handleMessage({
      target: 'background',
      action: 'reportHealth',
      data: { platform: Platforms.Epic, problem: 'changed', detailKey: 'healthEpicGetButtonMissing' },
    });

    const claimProblem = async () => activeProblem(await getStorageItem<PlatformHealth>(healthKey(Platforms.Epic, 'claim')));
    expect((await claimProblem())?.detailKey).toBe('healthEpicGetButtonMissing');
    expect(badges).toEqual(['!']);

    await runner.handleMessage({ target: 'background', action: 'reportHealth', data: { platform: Platforms.Epic } });
    expect(await claimProblem()).toBeNull();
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

  // Regression: a signed-out answer proves GOG is reachable, but used to leave
  // an earlier "can't reach store" up for good.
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

  // Regression (3.0 report): a check at browser start, before the network was
  // up, used up the whole day.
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

  // A captcha only the user can solve, in a tab opened in the background.
  // Selected and flagged (dock bounce / taskbar flash), but not raised over
  // whatever the user is doing, and with no notifications permission.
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
      return { games: [], failures: [] };
    };
    runner.fetchStore = async () => new Response(JSON.stringify({ data: { Catalog: { searchStore: { elements: [] } } } }));
    runner.claimEpicGames = async () => { throw new Error('must not claim'); };

    await runner.getEpicGamesList(false, false, true);
    await runner.getEpicGamesList(false);

    expect(asked).toEqual([true, false]);
  });
});
