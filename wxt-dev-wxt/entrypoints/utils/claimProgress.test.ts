// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readClaimProgress } from './claimProgress';

describe('readClaimProgress', () => {
  it('reads which claim tab of how many', () => {
    expect(readClaimProgress({ current: 2, total: 5 })).toEqual({ current: 2, total: 5 });
    expect(readClaimProgress({ current: 5, total: 5 })).toEqual({ current: 5, total: 5 });
  });

  // One game reads plain "Claiming…".
  it('shows no count for a single claim tab', () => {
    expect(readClaimProgress({ current: 1, total: 1 })).toBeNull();
  });

  it.each([
    undefined, null, 'x', 3, [],
    { current: 0, total: 5 },
    { current: 6, total: 5 },
    { current: 1.5, total: 5 },
    { current: '2', total: 5 },
    { current: 2 },
  ])('ignores a stored value it cannot show (%j)', (value) => {
    expect(readClaimProgress(value)).toBeNull();
  });
});
