import { describe, expect, it, vi } from 'vitest';
import listing from '../tests/fixtures/fab/listing.json';
import { claimFabAssets, fabClaimStage, type FabAsset, type FabAssetResult, type FabClaimOutcome } from './fabClaim';
import type { FabPageRequest, FabPageResponse } from './fabPageRequest';

const A = 'd998e898-995e-4287-a765-7f60df233438';
const B = 'a1b2c3d4-0000-4000-8000-000000000002';
const C = 'a1b2c3d4-0000-4000-8000-000000000003';
const asset = (uid: string): FabAsset => ({ uid, title: `Asset ${uid.slice(-1)}`, link: `https://www.fab.com/listings/${uid}` });
const ok = (body: unknown): FabPageResponse => ({ status: 200, body, challenged: false });
const status = (code: number, challenged = false): FabPageResponse => ({ status: code, body: null, challenged });
const states = (acquired: Record<string, boolean>) => ok(Object.entries(acquired).map(([uid, value]) => ({ uid, acquired: value })));
const pricedListing = (discounted: unknown) => ({
  ...listing,
  licenses: listing.licenses.map((l) => ({ ...l, priceTier: { ...l.priceTier, discountedPrice: discounted } })),
});

type Handler = (r: FabPageRequest) => FabPageResponse;

function run(assets: FabAsset[], handler: Handler) {
  const requests: FabPageRequest[] = [];
  const request = vi.fn(async (r: FabPageRequest) => {
    requests.push(r);
    return handler(r);
  });
  const pause = vi.fn(async () => {});
  const promise = claimFabAssets(assets, 'personal', request, pause);
  return { promise, requests, pause };
}

const kinds = (requests: FabPageRequest[]) => requests.map((r) => r.kind);

describe('claimFabAssets', () => {
  it('claims an asset not owned with the chosen free licence, then confirms it', async () => {
    let added = false;
    const { promise, requests, pause } = run([asset(A)], (r) => {
      if (r.kind === 'states') return states({ [A]: added });
      if (r.kind === 'listing') return ok(listing);
      added = true;
      return status(204);
    });

    const outcome = await promise;

    expect(outcome).toEqual({ signedIn: true, results: [{ ...asset(A), outcome: 'claimed' }] });
    expect(kinds(requests)).toEqual(['states', 'listing', 'add', 'states']);
    expect(requests[2]).toEqual({ kind: 'add', uid: A, offerId: '86cc7f1333974d3b8ce21c06ee9ca590' });
    expect(pause).toHaveBeenCalled();
  });

  it('reports owned assets without fetching their listing', async () => {
    const { promise, requests } = run([asset(A)], () => states({ [A]: true }));

    expect((await promise).results[0].outcome).toBe('owned');
    expect(kinds(requests)).toEqual(['states']);
  });

  it('matches the states answer to the uid without regard to case', async () => {
    const { promise } = run([asset(A)], () => states({ [A.toUpperCase()]: true }));

    expect((await promise).results[0].outcome).toBe('owned');
  });

  it('stops at 401 as signed out', async () => {
    const { promise, requests } = run([asset(A), asset(B)], () => status(401));

    const outcome = await promise;

    expect(outcome.signedIn).toBe(false);
    expect(outcome.results.map((r) => r.outcome)).toEqual(['signed-out', 'signed-out']);
    expect(kinds(requests)).toEqual(['states']);
  });

  it('treats a 401 from add as signed out for this asset and the rest', async () => {
    const { promise, requests } = run([asset(A), asset(B)], (r) => {
      if (r.kind === 'states') return states({ [A]: false, [B]: false });
      if (r.kind === 'listing') return ok(listing);
      return status(401);
    });

    const outcome = await promise;

    expect(outcome.results.map((r) => r.outcome)).toEqual(['signed-out', 'signed-out']);
    expect(kinds(requests)).toEqual(['states', 'listing', 'add']);
  });

  it('never posts when the price is no longer 0', async () => {
    const { promise, requests } = run([asset(A)], (r) => {
      if (r.kind === 'states') return states({ [A]: false });
      return ok(pricedListing(37.16));
    });

    expect((await promise).results[0].outcome).toBe('not-free');
    expect(kinds(requests)).not.toContain('add');
  });

  it('reads a challenge as action and a plain 403 as failed', async () => {
    const challenged = await run([asset(A), asset(B)], () => status(403, true)).promise;
    expect(challenged.results.map((r) => r.outcome)).toEqual(['action', 'action']);

    const { promise } = run([asset(A)], (r) => {
      if (r.kind === 'states') return states({ [A]: false });
      if (r.kind === 'listing') return ok(listing);
      return status(403);
    });
    expect((await promise).results[0]).toMatchObject({ outcome: 'failed', step: 'add', status: 403 });
  });

  it('keeps going when one listing answers 404', async () => {
    let calls = 0;
    const { promise } = run([asset(A), asset(B), asset(C)], (r) => {
      if (r.kind === 'states') return states({ [A]: false, [B]: false, [C]: false });
      if (r.kind === 'listing') return r.uid === A ? status(404) : ok(listing);
      calls += 1;
      return status(204);
    });

    const outcome = await promise;

    expect(outcome.results[0]).toMatchObject({ outcome: 'failed', step: 'listing', status: 404 });
    expect(calls).toBe(2);
  });

  it('marks a confirm without acquired as failed', async () => {
    const { promise } = run([asset(A)], (r) => {
      if (r.kind === 'states') return states({ [A]: false });
      if (r.kind === 'listing') return ok(listing);
      return status(204);
    });

    expect((await promise).results[0]).toMatchObject({ outcome: 'failed', step: 'confirm', status: 200 });
  });

  it('fails every asset at the states step when it answers an error or a wrong shape', async () => {
    const down = await run([asset(A)], () => status(500)).promise;
    expect(down.signedIn).toBeNull();
    expect(down.results[0]).toMatchObject({ outcome: 'failed', step: 'states', status: 500 });

    const odd = await run([asset(A)], () => ok({ nope: true })).promise;
    expect(odd.results[0]).toMatchObject({ outcome: 'failed', step: 'states', status: 200 });
  });

  it('does nothing for no assets', async () => {
    const { promise, requests } = run([], () => status(500));

    expect(await promise).toEqual({ signedIn: null, results: [] });
    expect(requests).toEqual([]);
  });
});

describe('fabClaimStage', () => {
  const r = (outcome: FabClaimOutcome, code?: number): FabAssetResult => ({ ...asset(A), outcome, status: code });

  it('is OK when anything was claimed or owned', () => expect(fabClaimStage([r('claimed'), r('failed', 404)])).toBe('ok'));
  it('is changed when nothing worked and a call failed', () => expect(fabClaimStage([r('failed', 403)])).toBe('changed'));
  it('ignores calls that got no answer', () => expect(fabClaimStage([r('failed', 0)])).toBeNull());
  it('is action for a challenge', () => expect(fabClaimStage([r('action')])).toBe('action'));
  it('is nothing for signed out or not free', () => expect(fabClaimStage([r('signed-out'), r('not-free')])).toBeNull());
});
