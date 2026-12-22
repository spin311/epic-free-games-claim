// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { logSince, problemsSince, runLineSince } from './runReport.mjs';

const since = '2026-12-21T22:00:00.000Z';

describe('problemsSince', () => {
  it('names an error recorded during the run that no later OK cleared', () => {
    const stored = { fabClaimHealth: { lastError: { at: '2026-12-21T22:05:00.000Z', problem: 'unfinished', detail: 'Buy 3s' } } };
    expect(problemsSince(stored, since)).toEqual(['fabClaimHealth: unfinished (Buy 3s)']);
  });

  it('leaves out an error from before the run and one a later OK cleared', () => {
    const stored = {
      epicHealth: { lastError: { at: '2026-12-21T21:00:00.000Z', problem: 'network', detail: 'old' } },
      epicClaimHealth: { lastError: { at: '2026-12-21T22:01:00.000Z', problem: 'captcha', detail: 'x' }, lastOkAt: '2026-12-21T22:02:00.000Z' },
    };
    expect(problemsSince(stored, since)).toEqual([]);
  });
});

describe('runLineSince and logSince', () => {
  const stored = {
    activityLog: [
      { at: '2026-12-21T22:03:00.000Z', text: 'run (Claim now): Epic Games OK' },
      { at: '2026-12-21T22:02:00.000Z', text: 'Epic Games claim store.epicgames.com/p/a: OK' },
      { at: '2026-12-21T21:00:00.000Z', text: 'run (scheduled): Epic Games OK' },
    ],
  };

  it('finds the run line written after the start', () => {
    expect(runLineSince(stored, since)?.text).toBe('run (Claim now): Epic Games OK');
    expect(runLineSince(stored, '2026-12-21T22:04:00.000Z')).toBeUndefined();
  });

  it('lists the entries since the start, oldest first', () => {
    expect(logSince(stored, since)).toEqual(['Epic Games claim store.epicgames.com/p/a: OK', 'run (Claim now): Epic Games OK']);
  });
});
