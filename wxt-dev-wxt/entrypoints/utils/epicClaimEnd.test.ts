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
      closeTab: vi.fn(async () => { calls.push('closeTab'); }),
    },
  };
}

describe('finishEpicClaim', () => {
  it('records a finished claim, then closes the tab', async () => {
    const { calls, deps: d } = deps();

    expect(await finishEpicClaim(true, false, d)).toBe('claimed');
    expect(calls).toEqual(['recordClaimed', 'closeTab']);
  });

  it('reports a checkout that never finished, then closes the tab', async () => {
    const { calls, deps: d } = deps();

    expect(await finishEpicClaim(false, false, d)).toBe('unfinished');
    expect(calls).toEqual(['reportUnfinished', 'closeTab']);
  });

  // Left open, nothing in it would finish the claim any more, and the
  // background opens no other tab for a game whose tab is open. The
  // "captcha" warning it reported stays, with the popup's "Try again",
  // which opens a fresh tab.
  it('closes the tab when the captcha wait runs out, reporting nothing new', async () => {
    const { calls, deps: d } = deps();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(await finishEpicClaim(false, true, d)).toBe('captchaUnsolved');
    expect(calls).toEqual(['closeTab']);
    warn.mockRestore();
  });

  // A page that shows the order done is done, captcha frame or not.
  it('counts a claim as finished even if a captcha frame is still up', async () => {
    const { calls, deps: d } = deps();

    expect(await finishEpicClaim(true, true, d)).toBe('claimed');
    expect(calls).toEqual(['recordClaimed', 'closeTab']);
  });
});
