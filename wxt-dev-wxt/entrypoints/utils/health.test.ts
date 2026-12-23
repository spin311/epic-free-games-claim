// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { Platforms } from '@/entrypoints/enums/platforms';
import { getStorageItem, setStorageItem } from '@/entrypoints/hooks/useStorage';
import { NetworkError, SignedOutError, StoreChangedError, StoreNeedsUserError } from './network';
import {
  activeProblem,
  classifyFailure,
  logStoreFailure,
  parseHealthDetailKey,
  parseHealthNote,
  parseHealthProblem,
  HEALTH_KEYS,
  healthKey,
  MAX_HEALTH_NOTE_LENGTH,
  MISSING_BUTTON_GRACE_MS,
  MISSING_BUTTON_STREAK_MS,
  NETWORK_PROBLEM_GRACE_MS,
  ODD_ANSWER_GRACE_MS,
  PlatformHealth,
  recordHealthError,
  recordHealthOk,
  recordWaitingWarningAgain,
  setAsideHealth,
  setAsideProblem,
  unresolvedProblem,
} from './health';

describe('classifyFailure', () => {
  it('reads an unreachable store as a network problem', () => {
    expect(classifyFailure(new NetworkError('Failed to fetch'))).toBe('network');
  });

  // A body read that dies mid-way, or a caller's timeout, after fetchWithRetry returned.
  it('reads a dropped or timed-out response as a network problem too', () => {
    expect(classifyFailure(new TypeError('network error'))).toBe('network');
    expect(classifyFailure(new DOMException('signal timed out', 'TimeoutError'))).toBe('network');
  });

  it("reads a check only the user can pass as needing the user", () => {
    expect(classifyFailure(new StoreNeedsUserError("still behind Cloudflare's check", 'healthFabSecurityCheck'))).toBe('action');
  });

  it('reads anything else as the store having changed', () => {
    expect(classifyFailure(new StoreChangedError('no result list'))).toBe('changed');
    expect(classifyFailure(new Error('responded 500'))).toBe('changed');
  });

  // The popup's login status already says so.
  it('is not a health problem when the store says signed out', () => {
    expect(classifyFailure(new SignedOutError('401'))).toBeNull();
  });
});

// Chrome's Errors page lists every console.warn and console.error.
describe('logStoreFailure', () => {
  function logged(error: unknown) {
    const spies = {
      info: vi.spyOn(console, 'info').mockImplementation(() => {}),
      error: vi.spyOn(console, 'error').mockImplementation(() => {}),
    };
    logStoreFailure('GOG check', error);
    const result = { info: spies.info.mock.calls.length, error: spies.error.mock.calls.length };
    vi.restoreAllMocks();
    return result;
  }

  it('logs a signed-out store and a check waiting for the user as info', () => {
    expect(logged(new SignedOutError('401'))).toEqual({ info: 1, error: 0 });
    expect(logged(new StoreNeedsUserError('Cloudflare', 'healthFabSecurityCheck'))).toEqual({ info: 1, error: 0 });
  });

  it('logs an unreachable or changed store as an error', () => {
    expect(logged(new NetworkError('Failed to fetch'))).toEqual({ info: 0, error: 1 });
    expect(logged(new StoreChangedError('no result list'))).toEqual({ info: 0, error: 1 });
  });
});

describe('activeProblem', () => {
  const error = { problem: 'changed' as const, detail: 'x', at: '2026-10-29T10:00:00.000Z' };

  it('is the last error while nothing has worked since', () => {
    expect(activeProblem({ lastOkAt: '2026-10-29T09:00:00.000Z', lastError: error })).toEqual(error);
    expect(activeProblem({ lastOkAt: null, lastError: error })).toEqual(error);
  });

  it('is null once a later check worked', () => {
    expect(activeProblem({ lastOkAt: '2026-10-29T11:00:00.000Z', lastError: error })).toBeNull();
  });

  it('is null with nothing recorded', () => {
    expect(activeProblem(null)).toBeNull();
    expect(activeProblem({ lastOkAt: null, lastError: null })).toBeNull();
  });
});

// One run that timed out, or a store down for a few hours, must not show "Can't reach store": it
// shows once the store has failed with network errors for about a day, or never worked.
describe('activeProblem for a store that could not be reached', () => {
  const HOUR_MS = 60 * 60 * 1000;
  const at = (iso: string, hours = 0) => new Date(Date.parse(iso) + hours * HOUR_MS);
  const record = async () => getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.Epic]);
  const failNetwork = (when: Date) => recordHealthError(Platforms.Epic, 'network', 'Failed to fetch', when);

  beforeEach(() => {
    fakeBrowser.reset();
  });

  // Under a day, so a daily run that fails twice in a row shows it on the
  // second day even when the alarm fires a little early.
  it('waits for 20 hours of failures', () => {
    expect(NETWORK_PROBLEM_GRACE_MS).toBe(20 * HOUR_MS);
  });

  it('is hidden for one failure after a recent OK', async () => {
    await recordHealthOk(Platforms.Epic, at('2026-12-09T07:00:00Z'));
    await failNetwork(at('2026-12-09T08:00:00Z'));

    expect(activeProblem(await record())).toBeNull();
  });

  // Daily is the default schedule: a single failed run must stay hidden, a
  // second one the next day must not.
  it('is shown for a daily user whose runs fail twice, a day apart', async () => {
    await recordHealthOk(Platforms.Epic, at('2026-12-08T09:00:00Z'));
    await failNetwork(at('2026-12-09T09:00:15Z'));
    expect(activeProblem(await record())).toBeNull();

    await failNetwork(at('2026-12-10T09:00:00Z'));

    expect(activeProblem(await record())).toMatchObject({ problem: 'network', since: '2026-12-09T09:00:15.000Z', at: '2026-12-10T09:00:00.000Z' });
  });

  it('is shown for an hourly user only once the failures span 20 hours', async () => {
    await recordHealthOk(Platforms.Epic, at('2026-12-09T07:00:00Z'));
    for (let hour = 1; hour <= 20; hour++) {
      await failNetwork(at('2026-12-09T07:00:00Z', hour));
      expect(activeProblem(await record()), `after ${hour} hours`).toBeNull();
    }

    await failNetwork(at('2026-12-09T07:00:00Z', 21));

    expect(activeProblem(await record())?.since).toBe('2026-12-09T08:00:00.000Z');
  });

  it('starts over after an OK', async () => {
    await failNetwork(at('2026-12-09T07:00:00Z'));
    await failNetwork(at('2026-12-09T17:00:00Z'));
    await recordHealthOk(Platforms.Epic, at('2026-12-09T18:00:00Z'));
    await failNetwork(at('2026-12-09T19:00:00Z'));
    await failNetwork(at('2026-12-10T08:00:00Z'));

    expect((await record())?.lastError?.since).toBe('2026-12-09T19:00:00.000Z');
    expect(activeProblem(await record())).toBeNull();
  });

  it('starts over after another problem in between', async () => {
    await recordHealthOk(Platforms.Epic, at('2026-12-09T06:00:00Z'));
    await failNetwork(at('2026-12-09T07:00:00Z'));
    await recordHealthError(Platforms.Epic, 'changed', 'no game list', at('2026-12-09T17:00:00Z'));
    await failNetwork(at('2026-12-09T19:00:00Z'));
    await failNetwork(at('2026-12-10T08:00:00Z'));

    expect((await record())?.lastError?.since).toBe('2026-12-09T19:00:00.000Z');
    expect(activeProblem(await record())).toBeNull();
  });

  it('is shown at once for a store that never worked', async () => {
    await failNetwork(at('2026-12-09T07:00:00Z'));

    expect(activeProblem(await record())?.problem).toBe('network');
  });

  // Saved by a version without `since`: the streak starts at that error.
  it('reads a record saved without a start as starting at that error', async () => {
    const old: PlatformHealth = {
      lastOkAt: '2026-12-08T07:00:00.000Z',
      lastError: { problem: 'network', detail: 'Failed to fetch', at: '2026-12-09T07:00:00.000Z' },
    };
    await setStorageItem(HEALTH_KEYS[Platforms.Epic], old);
    expect(activeProblem(old)).toBeNull();

    await failNetwork(at('2026-12-10T07:00:00Z'));

    expect(activeProblem(await record())).toMatchObject({ since: '2026-12-09T07:00:00.000Z', at: '2026-12-10T07:00:00.000Z' });
  });

  it('is still cleared by a later OK', () => {
    const error = { problem: 'network' as const, detail: 'x', since: '2026-12-08T00:00:00.000Z', at: '2026-12-10T08:00:00.000Z' };

    expect(activeProblem({ lastOkAt: '2026-12-11T00:00:00.000Z', lastError: error })).toBeNull();
  });

  it('shows every other problem at once, however recently the store worked', () => {
    for (const problem of ['changed', 'captcha', 'action', 'unfinished'] as const) {
      const error = { problem, detail: 'x', at: '2026-12-09T07:01:00.000Z' };

      expect(activeProblem({ lastOkAt: '2026-12-09T07:00:00.000Z', lastError: error })).toEqual(error);
    }
  });

  it('applies to a claim tab\'s report as to the list check', async () => {
    await recordHealthOk(Platforms.Steam, at('2026-12-09T07:00:00Z'), 'claim');
    await recordHealthError(Platforms.Steam, 'network', 'no answer', at('2026-12-09T08:00:00Z'), 'claim');
    expect(activeProblem(await getStorageItem<PlatformHealth>(healthKey(Platforms.Steam, 'claim')))).toBeNull();

    await recordHealthError(Platforms.Steam, 'network', 'no answer', at('2026-12-10T08:00:00Z'), 'claim');

    expect(activeProblem(await getStorageItem<PlatformHealth>(healthKey(Platforms.Steam, 'claim')))?.problem).toBe('network');
  });
});

// Fresh installs' first claims, minutes after a first sign-in, found no buy button, and the same pages
// claimed fine later (#209, #227): "Store changed" shows only once it repeats over 2 hours.
describe('activeProblem for a missing buy button', () => {
  const HOUR_MS = 60 * 60 * 1000;
  const at = (iso: string, minutes = 0) => new Date(Date.parse(iso) + minutes * 60_000);
  const START = '2026-12-17T11:00:00Z';
  const record = async () => getStorageItem<PlatformHealth>(healthKey(Platforms.Epic, 'claim'));
  const failNoButton = (when: Date) =>
    recordHealthError(Platforms.Epic, 'changed', { key: 'healthEpicGetButtonMissing', note: 'no buy button' }, when, 'claim');

  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('waits for 2 hours of them, and keeps a streak going across an OK for 72 hours', () => {
    expect(MISSING_BUTTON_GRACE_MS).toBe(2 * HOUR_MS);
    expect(MISSING_BUTTON_STREAK_MS).toBe(72 * HOUR_MS);
  });

  it('is hidden when it is the first, whether or not the store had an OK', async () => {
    await failNoButton(at(START));
    expect(activeProblem(await record())).toBeNull();

    fakeBrowser.reset();
    await recordHealthOk(Platforms.Epic, at(START, -60), 'claim');
    await failNoButton(at(START));
    expect(activeProblem(await record())).toBeNull();
  });

  it('is hidden for several in one run, and shown once the streak spans 2 hours', async () => {
    await failNoButton(at(START));
    await failNoButton(at(START, 2));
    await failNoButton(at(START, 119));
    expect(activeProblem(await record())).toBeNull();

    await failNoButton(at(START, 120));

    expect(activeProblem(await record())).toMatchObject({
      problem: 'changed', detailKey: 'healthEpicGetButtonMissing', since: '2026-12-17T11:00:00.000Z', at: '2026-12-17T13:00:00.000Z',
    });
  });

  // Another game's claim records an OK, which must not hide this game's button for days.
  it("is shown when it repeats a day later, though another game's claim worked in between", async () => {
    await failNoButton(at(START));
    await recordHealthOk(Platforms.Epic, at(START, 1), 'claim');
    expect(activeProblem(await record())).toBeNull();

    await failNoButton(at(START, 24 * 60));

    expect(activeProblem(await record())).toMatchObject({ detailKey: 'healthEpicGetButtonMissing', since: '2026-12-17T11:00:00.000Z' });
  });

  // Epic's markup changed for good: every claim fails, and no OK ever comes.
  it('keeps its streak at any age while no OK came after it', async () => {
    await failNoButton(at(START));
    await failNoButton(at(START, 72 * 60));

    expect(activeProblem(await record())).toMatchObject({ since: '2026-12-17T11:00:00.000Z', at: '2026-12-20T11:00:00.000Z' });

    await failNoButton(at(START, 7 * 24 * 60));

    expect(activeProblem(await record())).toMatchObject({ since: '2026-12-17T11:00:00.000Z', at: '2026-12-24T11:00:00.000Z' });
  });

  it('starts over when an OK came after it and it is more than 72 hours old', async () => {
    await failNoButton(at(START));
    await recordHealthOk(Platforms.Epic, at(START, 1), 'claim');
    await failNoButton(at(START, 73 * 60));

    expect((await record())?.lastError?.since).toBe('2026-12-20T12:00:00.000Z');
    expect(activeProblem(await record())).toBeNull();
  });

  // The clock was set back.
  it('starts over when an OK came after it and it is dated after the new one', async () => {
    await failNoButton(at(START));
    await recordHealthOk(Platforms.Epic, at(START, 1), 'claim');
    await failNoButton(at(START, -60));

    expect((await record())?.lastError?.since).toBe('2026-12-17T10:00:00.000Z');
  });

  it('is shown when its start is after its time', () => {
    const health: PlatformHealth = {
      lastOkAt: null,
      lastError: {
        problem: 'changed', detail: 'no buy button', detailKey: 'healthEpicGetButtonMissing',
        at: '2026-12-17T11:00:00.000Z', since: '2026-12-17T12:00:00.000Z',
      },
    };

    expect(activeProblem(health)).toMatchObject({ since: '2026-12-17T12:00:00.000Z' });
  });

  // 4.3.1 saved it without a start.
  it('reads a record saved without a start as starting at that error', async () => {
    const old: PlatformHealth = {
      lastOkAt: null,
      lastError: { problem: 'changed', detail: 'no buy button', detailKey: 'healthEpicGetButtonMissing', at: '2026-12-17T11:00:00.000Z' },
    };
    await setStorageItem(healthKey(Platforms.Epic, 'claim'), old);
    expect(activeProblem(old)).toBeNull();

    await failNoButton(at(START, 60));
    expect(activeProblem(await record())).toBeNull();
    await failNoButton(at(START, 120));

    expect(activeProblem(await record())).toMatchObject({ since: '2026-12-17T11:00:00.000Z', at: '2026-12-17T13:00:00.000Z' });
  });

  it('starts over after a problem with another detail key', async () => {
    await failNoButton(at(START));
    await recordHealthError(Platforms.Epic, 'changed', { key: 'healthEpicOrderUnchecked' }, at(START, 60), 'claim');
    await failNoButton(at(START, 61));
    await failNoButton(at(START, 150));

    expect((await record())?.lastError?.since).toBe('2026-12-17T12:01:00.000Z');
    expect(activeProblem(await record())).toBeNull();
  });

  // A problem report lists it as not shown yet.
  it('is still the unresolved problem while hidden', async () => {
    await failNoButton(at(START));

    expect(unresolvedProblem(await record())).toMatchObject({ detailKey: 'healthEpicGetButtonMissing', since: '2026-12-17T11:00:00.000Z' });
  });

  it('shows every other "changed" at once', async () => {
    await recordHealthError(Platforms.Epic, 'changed', { key: 'healthEpicOrderUnchecked' }, at(START), 'claim');
    expect(activeProblem(await record())?.detailKey).toBe('healthEpicOrderUnchecked');

    await recordHealthError(Platforms.Epic, 'changed', 'no game list', at(START));
    expect(activeProblem(await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.Epic]))?.detail).toBe('no game list');
  });
});

// What a problem report still lists when the popup shows nothing yet.
// GOG and Steam each served one odd page minutes after a good one (#474, #475, #485).
describe('activeProblem for a list check that answered in an unexpected shape', () => {
  const HOUR = 60 * 60 * 1000;
  const START = Date.parse('2026-12-22T19:38:00.000Z');
  const at = (hours: number) => new Date(START + hours * HOUR);
  const fail = (hours: number) =>
    recordHealthError(Platforms.GOG, 'changed', "GOG's homepage lists no page sections", at(hours));

  beforeEach(() => fakeBrowser.reset());

  it('waits for 2 hours of them', () => {
    expect(ODD_ANSWER_GRACE_MS).toBe(2 * HOUR);
  });

  it('is hidden for one odd answer after an OK, and still unresolved for a problem report', async () => {
    await recordHealthOk(Platforms.GOG, at(0));
    const health = await fail(0.03);
    expect(activeProblem(health)).toBeNull();
    expect(unresolvedProblem(health)?.problem).toBe('changed');
  });

  it('is shown once it repeats 2 hours later', async () => {
    await recordHealthOk(Platforms.GOG, at(0));
    await fail(1);
    expect(activeProblem(await fail(2.9))).toBeNull();
    expect(activeProblem(await fail(3))?.problem).toBe('changed');
  });

  it('is shown to a daily user on the second day', async () => {
    await recordHealthOk(Platforms.GOG, at(0));
    await fail(24);
    expect(activeProblem(await fail(48))?.problem).toBe('changed');
  });

  it('starts over after an OK', async () => {
    await recordHealthOk(Platforms.GOG, at(0));
    await fail(1);
    await recordHealthOk(Platforms.GOG, at(2));
    expect(activeProblem(await fail(5))).toBeNull();
  });

  it('is shown at once for a store that never worked', async () => {
    expect(activeProblem(await fail(0))?.problem).toBe('changed');
  });

  it('is shown at once for a record saved without a start', () => {
    const lastError = { problem: 'changed' as const, detail: 'no sections', at: at(1).toISOString() };
    expect(activeProblem({ lastOkAt: at(0).toISOString(), lastError })?.problem).toBe('changed');
  });

  it('never delays a claim tab\'s report', async () => {
    await recordHealthOk(Platforms.GOG, at(0), 'claim');
    const health = await recordHealthError(Platforms.GOG, 'changed', 'no claim button', at(1), 'claim');
    expect(activeProblem(health)?.problem).toBe('changed');
  });
});

describe('unresolvedProblem', () => {
  const lastOkAt = '2026-12-09T07:00:00.000Z';

  it('is the last error while nothing has worked since, shown or not', () => {
    const error = { problem: 'network' as const, detail: 'Failed to fetch', at: '2026-12-09T08:00:00.000Z' };

    expect(unresolvedProblem({ lastOkAt, lastError: error })).toEqual(error);
  });

  it('is null once a later check worked, or with nothing recorded', () => {
    const error = { problem: 'network' as const, detail: 'Failed to fetch', at: '2026-12-09T06:00:00.000Z' };

    expect(unresolvedProblem({ lastOkAt, lastError: error })).toBeNull();
    expect(unresolvedProblem(null)).toBeNull();
  });
});

describe('recording health', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('keeps the last error when a check works, so its time can be compared', async () => {
    await recordHealthError(Platforms.Epic, 'changed', 'no Get button', new Date('2026-10-29T10:00:00Z'));
    await recordHealthOk(Platforms.Epic, new Date('2026-10-29T11:00:00Z'));

    const health = await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.Epic]);
    expect(health).toEqual({
      lastOkAt: '2026-10-29T11:00:00.000Z',
      lastError: { problem: 'changed', detail: 'no Get button', at: '2026-10-29T10:00:00.000Z', since: '2026-10-29T10:00:00.000Z' },
    });
    expect(activeProblem(health)).toBeNull();
  });

  // The background decides on the toolbar's "!" from it.
  it('gives back the record it stored', async () => {
    await recordHealthOk(Platforms.Epic, new Date('2026-12-09T07:00:00Z'));

    const health = await recordHealthError(Platforms.Epic, 'network', 'Failed to fetch', new Date('2026-12-09T08:00:00Z'));

    expect(health).toEqual(await getStorageItem<PlatformHealth>(HEALTH_KEYS[Platforms.Epic]));
    expect(health.lastError?.at).toBe('2026-12-09T08:00:00.000Z');
  });

  it('keeps each store apart', async () => {
    await recordHealthError(Platforms.Steam, 'network', 'Failed to fetch');

    expect(await getStorageItem(HEALTH_KEYS[Platforms.Epic])).toBeNull();
  });
});

describe('claim-stage health', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  // A working list check says nothing about the claim flow, so it must not clear a claim tab's report.
  it('is kept apart from the store check, so a working check does not clear it', async () => {
    await recordHealthError(Platforms.Epic, 'changed', 'no Get button', new Date('2026-10-29T10:00:00Z'), 'claim');
    await recordHealthOk(Platforms.Epic, new Date('2026-10-29T11:00:00Z'));

    expect(activeProblem(await getStorageItem<PlatformHealth>(healthKey(Platforms.Epic, 'claim')))?.detail).toBe('no Get button');
  });
});

// A claim tab's explanation is stored as a message key and translated when
// the popup shows it, not in whatever language the tab ran in.
describe('a claim tab\'s explanation', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('is stored as its message key', async () => {
    await recordHealthError(Platforms.Epic, 'captcha', { key: 'healthEpicCaptcha' }, new Date('2026-10-29T10:00:00Z'), 'claim');

    expect(activeProblem(await getStorageItem<PlatformHealth>(healthKey(Platforms.Epic, 'claim'))))
        .toEqual({ problem: 'captcha', detail: '', detailKey: 'healthEpicCaptcha', at: '2026-10-29T10:00:00.000Z' });
  });

  // What the tab saw, for a problem report; the popup still shows the key's text.
  it('keeps the tab\'s note on what the page showed beside the key', async () => {
    const at = new Date('2026-11-30T10:00:00Z');
    await recordHealthError(Platforms.Epic, 'action', { key: 'healthEpicGate', note: 'Epic gate "Enter your date of birth to continue"' }, at, 'claim');

    expect(activeProblem(await getStorageItem<PlatformHealth>(healthKey(Platforms.Epic, 'claim')))).toEqual({
      problem: 'action',
      detail: 'Epic gate "Enter your date of birth to continue"',
      detailKey: 'healthEpicGate',
      at: '2026-11-30T10:00:00.000Z',
    });
  });
});

describe('parseHealthNote', () => {
  it('keeps a note on one line, cut to its limit', () => {
    expect(parseHealthNote('buy button\n  "Unavailable"')).toBe('buy button "Unavailable"');
    expect(parseHealthNote('x'.repeat(1000))).toHaveLength(MAX_HEALTH_NOTE_LENGTH);
  });

  it('drops anything that is not text, or is empty', () => {
    expect(parseHealthNote(undefined)).toBeUndefined();
    expect(parseHealthNote({ note: 'x' })).toBeUndefined();
    expect(parseHealthNote('   ')).toBeUndefined();
  });
});

describe('parseHealthDetailKey', () => {
  it('accepts a key a claim tab may send', () => {
    expect(parseHealthDetailKey('healthEpicGetButtonMissing')).toBe('healthEpicGetButtonMissing');
    expect(parseHealthDetailKey('healthEpicGate')).toBe('healthEpicGate');
    expect(parseHealthDetailKey('healthEpicSecurityCheck')).toBe('healthEpicSecurityCheck');
  });

  it('drops anything else, other message keys included', () => {
    expect(parseHealthDetailKey('extName')).toBeUndefined();
    expect(parseHealthDetailKey('No "Get" button')).toBeUndefined();
    expect(parseHealthDetailKey(3)).toBeUndefined();
    expect(parseHealthDetailKey(undefined)).toBeUndefined();
  });
});

describe('parseHealthProblem', () => {
  it('accepts the problems a claim tab may report', () => {
    expect(parseHealthProblem('changed')).toBe('changed');
    expect(parseHealthProblem('action')).toBe('action');
  });

  it('drops anything else', () => {
    expect(parseHealthProblem('bogus')).toBeUndefined();
    expect(parseHealthProblem(undefined)).toBeUndefined();
  });
});

describe('set-aside warnings', () => {
  const at = (hour: number) => new Date(Date.UTC(2026, 11, 1, hour));
  const iso = (hour: number) => at(hour).toISOString();
  const changed = (hour: number) => ({ problem: 'changed' as const, detail: 'x', at: iso(hour) });
  const key = healthKey(Platforms.Epic, 'claim');

  beforeEach(() => fakeBrowser.reset());

  it('hides an error at or before dismissedAt and shows a newer one', () => {
    const base = { lastOkAt: null, dismissedAt: iso(5), dismissedWhy: 'dismissed' as const };
    expect(activeProblem({ ...base, lastError: changed(4) })).toBeNull();
    expect(activeProblem({ ...base, lastError: changed(5) })).toBeNull();
    expect(activeProblem({ ...base, lastError: changed(6) })?.at).toBe(iso(6));
  });

  it('sets nothing aside without a readable dismissedAt', () => {
    expect(activeProblem({ lastOkAt: null, lastError: changed(4) })).not.toBeNull();
    expect(activeProblem({ lastOkAt: null, lastError: changed(4), dismissedAt: 'garbage' })).not.toBeNull();
  });

  it('keeps unresolvedProblem and reports the set-aside error', () => {
    const health = { lastOkAt: null, lastError: changed(4), dismissedAt: iso(5), dismissedWhy: 'update' as const };
    expect(unresolvedProblem(health)?.at).toBe(iso(4));
    expect(setAsideProblem(health)?.at).toBe(iso(4));
    expect(setAsideProblem({ ...health, lastError: changed(6) })).toBeNull();
    expect(setAsideProblem({ lastOkAt: null, lastError: changed(4) })).toBeNull();
  });

  it('sets an unresolved error aside without touching lastOkAt', async () => {
    await setStorageItem(key, { lastOkAt: iso(1), lastError: changed(4) });
    expect(await setAsideHealth(Platforms.Epic, 'claim', 'gameGone', at(6))).toBe(true);
    const stored = await getStorageItem<PlatformHealth>(key);
    expect(stored).toMatchObject({ lastOkAt: iso(1), dismissedAt: iso(6), dismissedWhy: 'gameGone' });
    expect(activeProblem(stored)).toBeNull();
  });

  it('writes nothing with no error, a resolved error or one already set aside', async () => {
    expect(await setAsideHealth(Platforms.Epic, 'claim', 'dismissed', at(6))).toBe(false);
    expect(await getStorageItem(key)).toBeNull();

    const resolved = { lastOkAt: iso(5), lastError: changed(4) };
    await setStorageItem(key, resolved);
    expect(await setAsideHealth(Platforms.Epic, 'claim', 'dismissed', at(6))).toBe(false);
    expect(await getStorageItem(key)).toEqual(resolved);

    const aside = { lastOkAt: null, lastError: changed(4), dismissedAt: iso(5), dismissedWhy: 'update' as const };
    await setStorageItem(key, aside);
    expect(await setAsideHealth(Platforms.Epic, 'claim', 'dismissed', at(7))).toBe(false);
    expect(await getStorageItem(key)).toEqual(aside);
  });

  it('continues a network streak across a set-aside', async () => {
    await recordHealthOk(Platforms.Steam, at(0));
    await recordHealthError(Platforms.Steam, 'network', 'down', at(2));
    await setAsideHealth(Platforms.Steam, 'check', 'dismissed', at(3));
    const health = await recordHealthError(Platforms.Steam, 'network', 'down', at(4));
    expect(health.lastError?.since).toBe(iso(2));
  });

  // The set-aside's read answers only after the error is written, so unqueued it writes the older error back.
  // Queued, the error's write waits for the set-aside's, so only the timer releases the gate.
  it('keeps a newer error recorded between a set-aside\'s read and its write', async () => {
    await setStorageItem(key, { lastOkAt: null, lastError: changed(4) });
    const local = fakeBrowser.storage.local;
    const realGet = local.get.bind(local);
    const realSet = local.set.bind(local);
    let guard: ReturnType<typeof setTimeout> | undefined;
    try {
      let openGate!: () => void;
      const gate = new Promise<void>((resolve) => { openGate = resolve; });
      guard = setTimeout(openGate, 200);
      let held = false;
      vi.spyOn(local, 'set').mockImplementation(async (...args: Parameters<typeof realSet>) => {
        const result = await realSet(...args);
        openGate();
        return result;
      });
      vi.spyOn(local, 'get').mockImplementation(async (...args: Parameters<typeof realGet>) => {
        const result = await realGet(...args);
        if (!held) {
          held = true;
          await gate;
        }
        return result;
      });

      const [isSetAside] = await Promise.all([
        setAsideHealth(Platforms.Epic, 'claim', 'dismissed', at(5)),
        recordHealthError(Platforms.Epic, 'changed', 'newer', at(6), 'claim'),
      ]);
      expect(isSetAside).toBe(true);
    } finally {
      clearTimeout(guard);
      vi.restoreAllMocks();
    }

    const stored = await getStorageItem<PlatformHealth>(key);
    expect(stored?.lastError?.detail).toBe('newer');
    expect(activeProblem(stored)?.detail).toBe('newer');
  });

  it('sets nothing aside when onlyIf refuses the stored error', async () => {
    const stored = { lastOkAt: null, lastError: { ...changed(4), game: 'p/other' } };
    await setStorageItem(key, stored);
    expect(await setAsideHealth(Platforms.Epic, 'claim', 'gameGone', at(6), (error) => error.game === 'p/gone')).toBe(false);
    expect(await getStorageItem(key)).toEqual(stored);
    expect(await setAsideHealth(Platforms.Epic, 'claim', 'gameGone', at(6), (error) => error.game === 'p/other')).toBe(true);
    expect(activeProblem(await getStorageItem<PlatformHealth>(key))).toBeNull();
  });

  it('drops the set-aside when it records a new error, so a clock set back cannot hide it', async () => {
    await setStorageItem(key, { lastOkAt: null, lastError: changed(4), dismissedAt: iso(10), dismissedWhy: 'dismissed' });
    const health = await recordHealthError(Platforms.Epic, 'changed', 'newer', at(6), 'claim');
    expect(health).not.toHaveProperty('dismissedAt');
    expect(health).not.toHaveProperty('dismissedWhy');
    expect(activeProblem(health)?.detail).toBe('newer');

    await setAsideHealth(Platforms.Epic, 'claim', 'dismissed', at(7));
    expect(setAsideProblem(await getStorageItem<PlatformHealth>(key))?.detail).toBe('newer');
  });

  it('stores the game on the error when given', async () => {
    const health = await recordHealthError(Platforms.Epic, 'changed', 'x', at(1), 'claim', 'p/some-game');
    expect(health.lastError?.game).toBe('p/some-game');
    const without = await recordHealthError(Platforms.Epic, 'changed', 'x', at(2), 'claim');
    expect(without.lastError).not.toHaveProperty('game');
  });
});

// An Epic gate tab waits up to 30 minutes, while the next game's OK clears the claim stage's warning.
describe('a warning recorded again while its tab still waits', () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 10, minute));
  const iso = (minute: number) => at(minute).toISOString();
  const key = healthKey(Platforms.Epic, 'claim');
  const gate = { problem: 'action' as const, detailKey: 'healthEpicGate' as const, note: 'date of birth', game: 'p/a' };
  const gateError = (minute: number) => ({ problem: 'action' as const, detail: 'date of birth', detailKey: 'healthEpicGate' as const, at: iso(minute), game: 'p/a' });

  beforeEach(() => fakeBrowser.reset());

  it('is recorded again once a later OK cleared it', async () => {
    await setStorageItem(key, { lastOkAt: iso(2), lastError: gateError(1) });

    expect(await recordWaitingWarningAgain(Platforms.Epic, 'claim', gate, at(1), at(3))).toBe('recorded');

    const stored = await getStorageItem<PlatformHealth>(key);
    expect(stored).toEqual({ lastOkAt: iso(2), lastError: gateError(3) });
    expect(activeProblem(stored)?.problem).toBe('action');
  });

  // A worker that stopped before storing the tab's first report.
  it('is recorded with no record at all', async () => {
    expect(await recordWaitingWarningAgain(Platforms.Epic, 'claim', gate, at(1), at(3))).toBe('recorded');
    expect(activeProblem(await getStorageItem<PlatformHealth>(key))).toEqual(gateError(3));
  });

  it('writes nothing while a warning shows, or a newer error waits out its grace', async () => {
    const shown = { lastOkAt: null, lastError: gateError(1) };
    await setStorageItem(key, shown);
    expect(await recordWaitingWarningAgain(Platforms.Epic, 'claim', gate, at(1), at(3))).toBe('unchanged');
    expect(await getStorageItem(key)).toEqual(shown);

    const missingButton = { problem: 'changed' as const, detail: '', detailKey: 'healthEpicGetButtonMissing' as const, at: iso(2), since: iso(2) };
    const inGrace = { lastOkAt: iso(0), lastError: missingButton };
    await setStorageItem(key, inGrace);
    expect(activeProblem(inGrace)).toBeNull();
    expect(await recordWaitingWarningAgain(Platforms.Epic, 'claim', gate, at(1), at(3))).toBe('unchanged');
    expect(await getStorageItem(key)).toEqual(inGrace);
  });

  it("stays set aside when the user dismissed a warning recorded at or after the tab's first report", async () => {
    const dismissed = { lastOkAt: null, lastError: gateError(1), dismissedAt: iso(2), dismissedWhy: 'dismissed' as const };
    await setStorageItem(key, dismissed);
    expect(await recordWaitingWarningAgain(Platforms.Epic, 'claim', gate, at(1), at(3))).toBe('setAside');
    expect(await getStorageItem(key)).toEqual(dismissed);

    const atFirstReport = { ...dismissed, dismissedAt: iso(1) };
    await setStorageItem(key, atFirstReport);
    expect(await recordWaitingWarningAgain(Platforms.Epic, 'claim', gate, at(1), at(3))).toBe('setAside');

    const clearedLater = { ...dismissed, lastOkAt: iso(3) };
    await setStorageItem(key, clearedLater);
    expect(await recordWaitingWarningAgain(Platforms.Epic, 'claim', gate, at(1), at(4))).toBe('setAside');
    expect(await getStorageItem(key)).toEqual(clearedLater);
  });

  // A rule's set-aside is about another game's warning: the gate still waits for the user.
  it.each(['gameGone', 'update'] as const)('is recorded again over a %s set-aside after the tab first reported', async (why) => {
    const other = { problem: 'captcha' as const, detail: 'x', at: iso(2), game: 'p/b' };
    await setStorageItem(key, { lastOkAt: null, lastError: other, dismissedAt: iso(3), dismissedWhy: why });

    expect(await recordWaitingWarningAgain(Platforms.Epic, 'claim', gate, at(1), at(4))).toBe('recorded');
    expect(activeProblem(await getStorageItem<PlatformHealth>(key))).toEqual(gateError(4));
  });

  // The popup's Dismiss sets aside the warning its dialog showed: a gate that began after it is the user's to see.
  it('is recorded again over a Dismiss of a warning older than the tab\'s first report', async () => {
    await setStorageItem(key, { lastOkAt: null, lastError: gateError(1), dismissedAt: iso(3), dismissedWhy: 'dismissed' });

    expect(await recordWaitingWarningAgain(Platforms.Epic, 'claim', gate, at(2), at(4))).toBe('recorded');
    expect(activeProblem(await getStorageItem<PlatformHealth>(key))).toEqual(gateError(4));
  });

  it('is not held back by a set-aside whose time is unreadable', async () => {
    const unreadable = { lastOkAt: null, lastError: gateError(1), dismissedAt: 'soon', dismissedWhy: 'dismissed' as const };
    await setStorageItem(key, unreadable);

    expect(await recordWaitingWarningAgain(Platforms.Epic, 'claim', gate, at(1), at(3))).toBe('unchanged');
    expect(await getStorageItem(key)).toEqual(unreadable);
  });

  it('stays set aside after the store was switched off', async () => {
    await setStorageItem(key, { lastOkAt: iso(3), lastError: gateError(0), dismissedAt: iso(2), dismissedWhy: 'storeOff' });

    expect(await recordWaitingWarningAgain(Platforms.Epic, 'claim', gate, at(1), at(4))).toBe('setAside');
  });

  // An OK ends a missing button's streak only once that button is 72 hours old (MISSING_BUTTON_STREAK_MS).
  it("keeps a resolved missing button's streak for the next missing button", async () => {
    const H = 60 * 60 * 1000;
    const hour = (n: number) => new Date(Date.UTC(2026, 11, 1, 0) + n * H);
    await recordHealthError(Platforms.Epic, 'changed', { key: 'healthEpicGetButtonMissing' }, hour(1), 'claim');
    await recordHealthOk(Platforms.Epic, hour(2), 'claim');

    expect(await recordWaitingWarningAgain(Platforms.Epic, 'claim', gate, hour(2), hour(3))).toBe('recorded');
    expect(await recordWaitingWarningAgain(Platforms.Epic, 'claim', gate, hour(2), hour(4))).toBe('unchanged');
    await recordHealthOk(Platforms.Epic, hour(5), 'claim');
    expect(await recordWaitingWarningAgain(Platforms.Epic, 'claim', gate, hour(2), hour(6))).toBe('recorded');
    const health = await recordHealthError(Platforms.Epic, 'changed', { key: 'healthEpicGetButtonMissing' }, hour(7), 'claim');

    expect(health.lastError?.since).toBe(hour(1).toISOString());
    expect(activeProblem(health)?.detailKey).toBe('healthEpicGetButtonMissing');
  });

  it('keeps no streak of another error, and the next error recorded drops the one kept', async () => {
    await setStorageItem(key, { lastOkAt: iso(2), lastError: { problem: 'captcha', detail: 'x', at: iso(1) } });
    await recordWaitingWarningAgain(Platforms.Epic, 'claim', gate, at(1), at(3));
    expect(await getStorageItem(key)).toEqual({ lastOkAt: iso(2), lastError: gateError(3) });

    await setStorageItem(key, { lastOkAt: iso(2), lastError: { problem: 'changed', detail: '', detailKey: 'healthEpicGetButtonMissing', at: iso(1), since: iso(0) } });
    await recordWaitingWarningAgain(Platforms.Epic, 'claim', gate, at(1), at(3));
    const health = await recordHealthError(Platforms.Epic, 'captcha', 'y', at(4), 'claim');
    expect(Object.keys(health).sort()).toEqual(['lastError', 'lastOkAt']);
  });

  it('is recorded again over a set-aside older than the tab\'s first report, dropping it', async () => {
    await setStorageItem(key, { lastOkAt: null, lastError: { problem: 'changed', detail: 'x', at: iso(0) }, dismissedAt: iso(0), dismissedWhy: 'update' });

    expect(await recordWaitingWarningAgain(Platforms.Epic, 'claim', gate, at(1), at(3))).toBe('recorded');
    expect(await getStorageItem(key)).toEqual({ lastOkAt: null, lastError: gateError(3) });
  });
});
