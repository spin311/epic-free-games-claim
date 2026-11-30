// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { Platforms } from '@/entrypoints/enums/platforms';
import { getStorageItem } from '@/entrypoints/hooks/useStorage';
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
  PlatformHealth,
  recordHealthError,
  recordHealthOk,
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
