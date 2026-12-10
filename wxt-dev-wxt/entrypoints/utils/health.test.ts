// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { Platforms } from '@/entrypoints/enums/platforms';
import { getStorageItem, setStorageItem } from '@/entrypoints/hooks/useStorage';
import { NetworkError, SignedOutError, StoreChangedError } from './network';
import {
  activeProblem,
  classifyFailure,
  parseHealthDetailKey,
  parseHealthNote,
  parseHealthProblem,
  HEALTH_KEYS,
  healthKey,
  MAX_HEALTH_NOTE_LENGTH,
  NETWORK_PROBLEM_GRACE_MS,
  PlatformHealth,
  recordHealthError,
  recordHealthOk,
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

  it('reads anything else as the store having changed', () => {
    expect(classifyFailure(new StoreChangedError('no result list'))).toBe('changed');
    expect(classifyFailure(new Error('responded 500'))).toBe('changed');
  });

  // The popup's login status already says so.
  it('is not a health problem when the store says signed out', () => {
    expect(classifyFailure(new SignedOutError('401'))).toBeNull();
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

// Reports #87, #89-#98, #101: one run that timed out, or IndieGala down for
// 8 hours on Dec 9 2026, showed "Can't reach store" although the next runs
// worked. A "can't reach" is shown only once the store has been failing with
// network errors for about a day (since its first one), or never worked.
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

// What a problem report still lists when the popup shows nothing yet.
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
      lastError: { problem: 'changed', detail: 'no Get button', at: '2026-10-29T10:00:00.000Z' },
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

  // A working list check says nothing about the claim flow (Epic's redesign
  // broke only the latter), so it must not clear a claim tab's report.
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
