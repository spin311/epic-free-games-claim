import { describe, it, expect } from 'vitest';
import { isClaimWarningStale } from './staleWarnings';

describe('isClaimWarningStale', () => {
  const listed = new Set(['p/a', 'p/b']);
  const settled = new Set(['p/b']);

  it('is stale when the game is not listed', () => {
    expect(isClaimWarningStale('p/gone', listed, settled)).toBe(true);
  });

  it('is stale when the game is listed and settled', () => {
    expect(isClaimWarningStale('p/b', listed, settled)).toBe(true);
  });

  it('is not stale when the game is listed and unsettled', () => {
    expect(isClaimWarningStale('p/a', listed, settled)).toBe(false);
  });

  it('is never stale without a game', () => {
    expect(isClaimWarningStale(undefined, new Set(), new Set())).toBe(false);
  });

  it('is stale for every game when nothing is listed', () => {
    expect(isClaimWarningStale('p/a', new Set(), new Set())).toBe(true);
  });
});
