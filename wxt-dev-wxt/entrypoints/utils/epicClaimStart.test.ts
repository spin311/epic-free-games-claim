import { describe, it, expect } from 'vitest';
import { EpicPageState } from './epicPageState';
import { ClaimStartDeps, waitForClaimablePage, waitForEpicUserCheck } from './epicClaimStart';

const GET: EpicPageState = { kind: 'get', button: {} as HTMLButtonElement };
const GATE: EpicPageState = { kind: 'gate', heading: 'Enter your date of birth to continue' };
const LOADING: EpicPageState = { kind: 'loading' };
const UNKNOWN: EpicPageState = { kind: 'unknown' };
const SIGNED_OUT: EpicPageState = { kind: 'signedOut' };
const TIMEOUTS = { pageMs: 15_000, loadingMs: 45_000 };

// A page that shows `states` one read after another (the last one stays),
// on a clock that only the waits move.
function fakePage(states: EpicPageState[], userResult: EpicPageState = GET) {
  let reads = 0;
  let clock = 0;
  const handedToUser: EpicPageState[] = [];
  const deps: ClaimStartDeps = {
    read: () => states[Math.min(reads++, states.length - 1)],
    wait: async (ms) => { clock += ms; },
    now: () => clock,
    waitForUser: async (check) => { handedToUser.push(check); return userResult; },
  };
  return { deps, handedToUser, elapsed: () => clock };
}

describe('waitForClaimablePage', () => {
  it('returns "Get" once it shows, read again just before the click', async () => {
    const { deps, handedToUser } = fakePage([LOADING, GET, GET]);

    expect((await waitForClaimablePage(deps, TIMEOUTS)).kind).toBe('get');
    expect(handedToUser).toEqual([]);
  });

  it('hands a gate to the user and goes on with what the page shows after', async () => {
    const { deps, handedToUser } = fakePage([GATE, GET]);

    expect((await waitForClaimablePage(deps, TIMEOUTS)).kind).toBe('get');
    expect(handedToUser).toEqual([GATE]);
  });

  // A click behind a gate does nothing, and the claim would end "unfinished".
  it('catches a gate that renders after "Get" did', async () => {
    const { deps, handedToUser } = fakePage([GET, GATE, GET]);

    expect((await waitForClaimablePage(deps, TIMEOUTS)).kind).toBe('get');
    expect(handedToUser).toEqual([GATE]);
  });

  it('gives up on a page without "Get" after the page timeout', async () => {
    const { deps, elapsed } = fakePage([UNKNOWN]);

    expect((await waitForClaimablePage(deps, TIMEOUTS)).kind).toBe('unknown');
    expect(elapsed()).toBeGreaterThanOrEqual(15_000);
    expect(elapsed()).toBeLessThan(16_000);
  });

  it('waits longer for a page that says it is loading', async () => {
    const { deps, elapsed } = fakePage([LOADING]);

    expect((await waitForClaimablePage(deps, TIMEOUTS)).kind).toBe('loading');
    expect(elapsed()).toBeGreaterThanOrEqual(45_000);
  });

  it('returns what the user left the page on when they never passed the check', async () => {
    const { deps } = fakePage([GATE], GATE);

    expect(await waitForClaimablePage(deps, TIMEOUTS)).toEqual(GATE);
  });

  // Signed out, "Get" only leads to Epic's sign-in page, and the gate is the
  // signed-out date-of-birth one: nothing for the user to do on this page.
  it('stops on a signed-out page, handing nothing to the user', async () => {
    const { deps, handedToUser, elapsed } = fakePage([LOADING, SIGNED_OUT]);

    expect((await waitForClaimablePage(deps, TIMEOUTS)).kind).toBe('signedOut');
    expect(handedToUser).toEqual([]);
    expect(elapsed()).toBeLessThan(TIMEOUTS.pageMs);
  });

  it('does not click "Get" on a page that reads signed out just before the click', async () => {
    const { deps } = fakePage([GET, SIGNED_OUT]);

    expect((await waitForClaimablePage(deps, TIMEOUTS)).kind).toBe('signedOut');
  });

  it('returns a region block that appears just before the click instead of the stale Get button', async () => {
    const locked: EpicPageState = { kind: 'regionLocked', evidence: 'Unavailable in your region' };
    const { deps, handedToUser } = fakePage([GET, locked]);

    expect(await waitForClaimablePage(deps, TIMEOUTS)).toEqual(locked);
    expect(handedToUser).toEqual([]);
  });

  it('returns a region block revealed by a user check without clicking Get', async () => {
    const locked: EpicPageState = { kind: 'regionLocked', evidence: 'Unavailable in your region' };
    const { deps } = fakePage([GATE], locked);

    expect(await waitForClaimablePage(deps, TIMEOUTS)).toEqual(locked);
  });

  it('takes "In Library" as it is', async () => {
    const { deps } = fakePage([{ kind: 'owned' }]);

    expect((await waitForClaimablePage(deps, TIMEOUTS)).kind).toBe('owned');
  });
});

describe('waitForEpicUserCheck', () => {
  it('ends the user wait as soon as the page becomes region-locked', async () => {
    const locked: EpicPageState = { kind: 'regionLocked', evidence: 'Unavailable in your region' };
    const { deps, elapsed } = fakePage([locked]);

    expect(await waitForEpicUserCheck(deps, GATE, 600_000)).toEqual(locked);
    expect(elapsed()).toBe(1000);
  });

  it('waits through an unsettled transition and still stops on signed out', async () => {
    const { deps, elapsed } = fakePage([LOADING, SIGNED_OUT]);

    expect(await waitForEpicUserCheck(deps, GATE, 600_000)).toEqual(SIGNED_OUT);
    expect(elapsed()).toBe(2000);
  });

  it('keeps the existing deadline when a gate never resolves', async () => {
    const { deps, elapsed } = fakePage([GATE]);

    expect(await waitForEpicUserCheck(deps, GATE, 3000)).toEqual(GATE);
    expect(elapsed()).toBe(3000);
  });
});
