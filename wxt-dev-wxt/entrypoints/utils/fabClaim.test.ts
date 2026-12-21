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

const TERMS_ACCEPTED = ok({ hasAcceptedBuyerTos: 'accepted' });

// The account read answers "accepted" unless a test gives its own answer.
function run(assets: FabAsset[], handler: Handler, account: FabPageResponse = TERMS_ACCEPTED) {
  const requests: FabPageRequest[] = [];
  const request = vi.fn(async (r: FabPageRequest) => {
    requests.push(r);
    return r.kind === 'account' ? account : handler(r);
  });
  const pause = vi.fn(async (_ms: number) => {});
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
    expect(kinds(requests)).toEqual(['states', 'account', 'listing', 'add', 'states']);
    expect(requests[3]).toEqual({ kind: 'add', uid: A, offerId: '86cc7f1333974d3b8ce21c06ee9ca590' });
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
    expect(kinds(requests)).toEqual(['states', 'account', 'listing', 'add']);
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
    const added = new Set<string>();
    const { promise } = run([asset(A), asset(B), asset(C)], (r) => {
      if (r.kind === 'states') return states(Object.fromEntries([A, B, C].map((uid) => [uid, added.has(uid)])));
      if (r.kind === 'listing') return r.uid === A ? status(404) : ok({ ...listing, uid: r.uid });
      if (r.kind === 'add') added.add(r.uid);
      return status(204);
    });

    const outcome = await promise;

    expect(outcome.results.map((r) => r.outcome)).toEqual(['failed', 'claimed', 'claimed']);
    expect(outcome.results[0]).toMatchObject({ step: 'listing', status: 404 });
  });

  it('marks a confirm without acquired as failed once a second read 3 s later says the same', async () => {
    const { promise, requests, pause } = run([asset(A)], (r) => {
      if (r.kind === 'states') return states({ [A]: false });
      if (r.kind === 'listing') return ok(listing);
      return status(204);
    });

    expect((await promise).results[0]).toMatchObject({ outcome: 'failed', step: 'confirm', status: 200 });
    expect(kinds(requests)).toEqual(['states', 'account', 'listing', 'add', 'states', 'states']);
    expect(pause).toHaveBeenLastCalledWith(3000);
  });

  it('claims when the library read lags the add and says acquired on the second read', async () => {
    let added = false;
    let confirms = 0;
    const { promise, requests, pause } = run([asset(A)], (r) => {
      if (r.kind === 'states') return states({ [A]: added && ++confirms > 1 });
      if (r.kind === 'listing') return ok(listing);
      added = true;
      return status(204);
    });

    expect((await promise).results[0].outcome).toBe('claimed');
    expect(kinds(requests)).toEqual(['states', 'account', 'listing', 'add', 'states', 'states']);
    expect(pause.mock.calls.map(([ms]) => ms)).toEqual([1000, 1000, 1000, 1000, 3000]);
  });

  it('stops at a second confirm that answers 401', async () => {
    let added = false;
    let confirms = 0;
    const { promise } = run([asset(A)], (r) => {
      if (r.kind === 'states') return added && ++confirms > 1 ? status(401) : states({ [A]: false });
      if (r.kind === 'listing') return ok(listing);
      added = true;
      return status(204);
    });

    const outcome = await promise;

    expect(outcome.results[0].outcome).toBe('signed-out');
    expect(outcome.signedIn).toBe(false);
  });

  it('fails every asset at the states step when it answers an error or a wrong shape', async () => {
    const down = await run([asset(A)], () => status(500)).promise;
    expect(down.signedIn).toBeNull();
    expect(down.results[0]).toMatchObject({ outcome: 'failed', step: 'states', status: 500 });
    expect(fabClaimStage(down.results)).toBeNull();

    const odd = await run([asset(A)], () => ok({ nope: true })).promise;
    expect(odd.results[0]).toMatchObject({ outcome: 'failed', step: 'states', status: 200 });
  });

  it.each([
    ['a body that is not an object', null],
    ['licenses that is not an array', { ...listing, licenses: 'x' }],
    ['a discounted price that is a string', pricedListing('0.00')],
    ['a discounted price that is missing', pricedListing(undefined)],
    ['no licence with a numeric price, list price included', {
      ...listing,
      licenses: listing.licenses.map((l) => ({ ...l, priceTier: { ...l.priceTier, price: null, discountedPrice: null } })),
    }],
    ['no licences', { ...listing, licenses: [] }],
    ['another listing\'s uid', { ...listing, uid: B }],
  ])('reads %s as a changed listing and never posts', async (_, body) => {
    const { promise, requests } = run([asset(A)], (r) => (r.kind === 'states' ? states({ [A]: false }) : ok(body)));

    expect((await promise).results[0]).toMatchObject({ outcome: 'failed', step: 'listing', status: 200 });
    expect(kinds(requests)).not.toContain('add');
  });

  it('keeps a permanently free listing (discounted price null) as not free', async () => {
    const { promise } = run([asset(A)], (r) => (r.kind === 'states' ? states({ [A]: false }) : ok(pricedListing(null))));

    expect((await promise).results[0].outcome).toBe('not-free');
  });

  // The sale ended between the free list and this read: the licences are back to their list price.
  it('reads a sale that ended as not free and never posts', async () => {
    const ended = {
      ...listing,
      licenses: listing.licenses.map((l) => ({ ...l, priceTier: { ...l.priceTier, price: 32.52, discountedPrice: null } })),
    };
    const { promise, requests } = run([asset(A)], (r) => (r.kind === 'states' ? states({ [A]: false }) : ok(ended)));

    expect((await promise).results[0].outcome).toBe('not-free');
    expect(kinds(requests)).not.toContain('add');
  });

  it('keeps a listing discounted in one licence and not discounted in the other as not free', async () => {
    const [personal, professional] = listing.licenses;
    const body = { ...listing, licenses: [{ ...personal, priceTier: { ...personal.priceTier, discountedPrice: null } },
      { ...professional, priceTier: { ...professional.priceTier, discountedPrice: 37.16 } }] };
    const { promise, requests } = run([asset(A)], (r) => (r.kind === 'states' ? states({ [A]: false }) : ok(body)));

    expect((await promise).results[0].outcome).toBe('not-free');
    expect(kinds(requests)).not.toContain('add');
  });

  it('claims the free licence of a listing whose other licence has no price', async () => {
    let added = false;
    const [personal, professional] = listing.licenses;
    const { priceTier: _priceTier, ...priceless } = professional;
    const body = { ...listing, licenses: [priceless, personal] };
    const { promise, requests } = run([asset(A)], (r) => {
      if (r.kind === 'states') return states({ [A]: added });
      if (r.kind === 'listing') return ok(body);
      added = true;
      return status(204);
    });

    expect((await promise).results[0].outcome).toBe('claimed');
    expect(requests.find((r) => r.kind === 'add')).toEqual({ kind: 'add', uid: A, offerId: personal.offerId });
  });

  it('matches the listing uid without regard to case', async () => {
    const { promise } = run([asset(A)], (r) => {
      if (r.kind === 'states') return states({ [A]: false });
      return ok({ ...pricedListing(37.16), uid: A.toUpperCase() });
    });

    expect((await promise).results[0].outcome).toBe('not-free');
  });

  it('is signed out when a later call answers 401, even though states answered 200', async () => {
    let added = false;
    const { promise } = run([asset(A)], (r) => {
      if (r.kind === 'states') return added ? status(401) : states({ [A]: false });
      if (r.kind === 'listing') return ok(listing);
      added = true;
      return status(204);
    });

    const outcome = await promise;

    expect(outcome.signedIn).toBe(false);
    expect(outcome.results[0].outcome).toBe('signed-out');
  });

  it('stops the rest of the run at a challenge', async () => {
    const { promise, requests } = run([asset(A), asset(B)], (r) => {
      if (r.kind === 'states') return states({ [A]: false, [B]: false });
      return status(403, true);
    });

    expect((await promise).results.map((r) => r.outcome)).toEqual(['action', 'action']);
    expect(requests.filter((r) => r.kind === 'listing')).toHaveLength(1);
  });

  it('keeps an owned asset owned after a challenge stopped the run', async () => {
    const { promise } = run([asset(A), asset(B)], (r) => (r.kind === 'states' ? states({ [A]: false, [B]: true }) : status(403, true)));

    const outcome = await promise;

    expect(outcome.results.map((r) => r.outcome)).toEqual(['action', 'owned']);
    expect(fabClaimStage(outcome.results)).toBe('ok');
  });

  it('keeps an owned asset owned after a 401 stopped the run', async () => {
    const { promise } = run([asset(A), asset(B)], (r) => (r.kind === 'states' ? states({ [A]: false, [B]: true }) : status(401)));

    const outcome = await promise;

    expect(outcome.results.map((r) => r.outcome)).toEqual(['signed-out', 'owned']);
    expect(outcome.signedIn).toBe(false);
  });

  // Fab's own "Add to library" shows its licence agreement first while the account hasn't accepted it; the add
  // then answers 400 (a fresh Fab account, Dec 21 2026).
  it("sends no add while the account hasn't accepted Fab's licence agreement", async () => {
    const { promise, requests } = run([asset(A), asset(B)], (r) => (r.kind === 'states' ? states({ [A]: false, [B]: true }) : ok(listing)),
      ok({ hasAcceptedBuyerTos: 'not_accepted' }));

    const outcome = await promise;

    expect(outcome).toEqual({ signedIn: true, results: [{ ...asset(A), outcome: 'terms' }, { ...asset(B), outcome: 'owned' }] });
    expect(kinds(requests)).toEqual(['states', 'account']);
  });

  it('asks nothing about the agreement when every asset is owned', async () => {
    const { promise, requests } = run([asset(A)], () => states({ [A]: true }), ok({ hasAcceptedBuyerTos: 'not_accepted' }));

    expect((await promise).results[0].outcome).toBe('owned');
    expect(kinds(requests)).toEqual(['states']);
  });

  it.each([
    ['answers 500', status(500)],
    ['gets no answer', status(0)],
    ['has no agreement field', ok({})],
    ['has an agreement field that is not text', ok({ hasAcceptedBuyerTos: true })],
    ['is not an object', ok(null)],
  ])('claims as before when the account read %s', async (_, account) => {
    let added = false;
    const { promise } = run([asset(A)], (r) => {
      if (r.kind === 'states') return states({ [A]: added });
      if (r.kind === 'listing') return ok(listing);
      added = true;
      return status(204);
    }, account);

    expect((await promise).results[0].outcome).toBe('claimed');
  });

  it('stops as signed out or at a challenge when the account read answers so', async () => {
    const handler: Handler = (r) => (r.kind === 'states' ? states({ [A]: false }) : ok(listing));

    const signedOut = await run([asset(A)], handler, status(401)).promise;
    expect(signedOut).toEqual({ signedIn: false, results: [{ ...asset(A), outcome: 'signed-out' }] });

    const challenged = await run([asset(A)], handler, status(403, true)).promise;
    expect(challenged.results[0].outcome).toBe('action');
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
  it.each([407, 429, 500, 503])('treats a %i answer as an outage, not a changed store', (code) => {
    expect(fabClaimStage([r('failed', code)])).toBeNull();
  });
  it('is nothing for signed out or not free', () => expect(fabClaimStage([r('signed-out'), r('not-free')])).toBeNull());
  it('is terms when the agreement held an asset back, even beside an owned one', () => {
    expect(fabClaimStage([r('owned'), r('terms')])).toBe('terms');
  });
});
