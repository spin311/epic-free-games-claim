// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { finishEpicClaim } from './epicClaimEnd';

function deps() {
  const calls: string[] = [];
  return {
    calls,
    deps: {
      recordClaimed: vi.fn(async () => { calls.push('recordClaimed'); }),
      reportUnfinished: vi.fn(async () => { calls.push('reportUnfinished'); }),
      reportNotFree: vi.fn(async (total: string) => { calls.push(`reportNotFree ${total}`); }),
      reportRefused: vi.fn(async () => { calls.push('reportRefused'); }),
      closeTab: vi.fn(async () => { calls.push('closeTab'); }),
    },
  };
}

describe('finishEpicClaim', () => {
  it('records a finished claim, then closes the tab', async () => {
    const { calls, deps: d } = deps();

    expect(await finishEpicClaim({ kind: 'done' }, false, d)).toBe('claimed');
    expect(calls).toEqual(['recordClaimed', 'closeTab']);
  });

  it('reports a checkout that never finished, then closes the tab', async () => {
    const { calls, deps: d } = deps();

    expect(await finishEpicClaim({ kind: 'timeout' }, false, d)).toBe('unfinished');
    expect(calls).toEqual(['reportUnfinished', 'closeTab']);
  });

  // Left open, nothing would finish the claim, and no other tab opens for a game
  // whose tab is open; the "captcha" warning stays, and its "Try again" opens a fresh tab.
  it('closes the tab when the captcha wait runs out, reporting nothing new', async () => {
    const { calls, deps: d } = deps();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(await finishEpicClaim({ kind: 'timeout' }, true, d)).toBe('captchaUnsolved');
    expect(calls).toEqual(['closeTab']);
    warn.mockRestore();
  });

  it('counts a claim as finished even if a captcha frame is still up', async () => {
    const { calls, deps: d } = deps();

    expect(await finishEpicClaim({ kind: 'done' }, true, d)).toBe('claimed');
    expect(calls).toEqual(['recordClaimed', 'closeTab']);
  });

  // Nothing was ordered: the checkout's total cost something.
  it('reports an order that is not free, then closes the tab', async () => {
    const { calls, deps: d } = deps();

    expect(await finishEpicClaim({ kind: 'notFree', total: 'MX$129.99' }, false, d)).toBe('notFree');
    expect(calls).toEqual(['reportNotFree MX$129.99', 'closeTab']);
  });

  // Nothing was ordered: no total could be read, or the checkout showed only
  // "Place Order".
  it('reports an order it would not place, then closes the tab', async () => {
    const { calls, deps: d } = deps();

    expect(await finishEpicClaim({ kind: 'refused' }, false, d)).toBe('refused');
    expect(calls).toEqual(['reportRefused', 'closeTab']);
  });
});
