import { describe, expect, it, vi } from 'vitest';
import { finishEpicClaim, orderAfterClick, purchaseEndAtDeadline } from './epicClaimEnd';
import { BUILT_IN_EPIC_LABELS } from './epicLabels';
import { reactPage } from '@/entrypoints/tests/reactDom';

function deps() {
  const calls: string[] = [];
  return {
    calls,
    deps: {
      recordClaimed: vi.fn(async () => { calls.push('recordClaimed'); }),
      reportUnfinished: vi.fn(async () => { calls.push('reportUnfinished'); }),
      reportNotFree: vi.fn(async (total: string) => { calls.push(`reportNotFree ${total}`); }),
      reportRefused: vi.fn(async () => { calls.push('reportRefused'); }),
      reportUnavailable: vi.fn(async () => { calls.push('reportUnavailable'); }),
      reportLimit: vi.fn(async () => { calls.push('reportLimit'); }),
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
  // No warning either: a captcha the user left alone is no error for Chrome's Errors page.
  it('closes the tab when the captcha wait runs out, reporting nothing new', async () => {
    const { calls, deps: d } = deps();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});

    expect(await finishEpicClaim({ kind: 'timeout' }, true, d)).toBe('captchaUnsolved');
    expect(calls).toEqual(['closeTab']);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
    info.mockRestore();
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

  // Nothing was ordered: the checkout never read free, or a paid order's button showed after "Add to library".
  it('reports an order it would not place, then closes the tab', async () => {
    const { calls, deps: d } = deps();

    expect(await finishEpicClaim({ kind: 'refused' }, false, d)).toBe('refused');
    expect(calls).toEqual(['reportRefused', 'closeTab']);
  });
});

// Epic shows "Pay Now", and maybe a price, until its pricing call answers: nothing ends the checkout
// before its deadline, and only then does the last reading say why nothing was ordered.
describe('purchaseEndAtDeadline', () => {
  const nothingPending = { orderClicked: false, captchaPending: false };
  const paid = { kind: 'notYet', paidLabel: 'Pay Now', paidTotal: '€3.99' } as const;

  it('names a paid total the checkout still showed', () => {
    expect(purchaseEndAtDeadline(paid, true, nothingPending)).toEqual({ kind: 'notFree', total: '€3.99' });
  });

  // Epic shows "Pay Now" until its pricing call answers: a background tab's checkout can still be there.
  it('times out on a checkout still showing "Pay Now" without a paid total', () => {
    const last = { kind: 'notYet', paidLabel: 'Pay Now', paidTotal: null } as const;
    expect(purchaseEndAtDeadline(last, true, nothingPending)).toEqual({ kind: 'timeout' });
  });

  it('refuses a checkout it saw but never read', () => {
    expect(purchaseEndAtDeadline(null, true, nothingPending)).toEqual({ kind: 'refused' });
  });

  // A label we don't know, such as "Add to library" in another language: the store changed for the extension.
  it('refuses a checkout that drew buttons none of which it knows', () => {
    expect(purchaseEndAtDeadline({ kind: 'notYet', paidLabel: null, paidTotal: null }, true, nothingPending)).toEqual({ kind: 'refused' });
  });

  // #386: a background tab's /checkout frame loaded but drew nothing in time. Nothing was read, so it's unfinished.
  it('times out on a checkout that drew no button', () => {
    expect(purchaseEndAtDeadline({ kind: 'notYet', paidLabel: null, paidTotal: null }, false, nothingPending)).toEqual({ kind: 'timeout' });
  });

  // The free order's check failed right before the click: an earlier paid total no longer says why.
  it('refuses a checkout whose last reading was free', () => {
    const last = { kind: 'free', button: document.createElement('button') } as const;
    expect(purchaseEndAtDeadline(last, true, nothingPending)).toEqual({ kind: 'refused' });
  });

  it('times out when no checkout showed', () => {
    expect(purchaseEndAtDeadline({ kind: 'notYet', paidLabel: null, paidTotal: null }, false, nothingPending)).toEqual({ kind: 'timeout' });
    expect(purchaseEndAtDeadline(null, false, nothingPending)).toEqual({ kind: 'timeout' });
  });

  // "Try again" can finish an order already clicked; a captcha still up gets its own wait.
  it('times out once the free order was clicked, whatever was read before', () => {
    expect(purchaseEndAtDeadline(paid, true, { orderClicked: true, captchaPending: false })).toEqual({ kind: 'timeout' });
  });

  it('times out while a captcha is up', () => {
    expect(purchaseEndAtDeadline(paid, true, { orderClicked: false, captchaPending: true })).toEqual({ kind: 'timeout' });
  });
});

describe('orderAfterClick', () => {
  it('stops when a paid order\'s button shows after "Add to library"', () => {
    const checkout = reactPage('<button disabled>Add to library</button><button>Pay Now</button>');
    expect(orderAfterClick([checkout], BUILT_IN_EPIC_LABELS)).toBe('stop');
  });

  it('goes on while only the transition\'s "Add to library" is left', () => {
    const checkout = reactPage('<button disabled>Add to library</button><button>TRY AGAIN</button>');
    expect(orderAfterClick([checkout], BUILT_IN_EPIC_LABELS)).toBe('go on');
  });
});
