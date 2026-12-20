// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FAB_BLADE_URL,
  fabListingLink,
  fabListingUid,
  fetchFabFreeContent,
  parseFabFreeContent,
  withFabClaimStatus,
} from './fabGiveaway';
import { Platforms } from '@/entrypoints/enums/platforms.ts';
import { NetworkError, StoreChangedError, StoreRefusedError } from './network';

type Licence = { priceTier: Record<string, unknown> } & Record<string, unknown>;
type Listing = { licenses?: Licence[] } & Record<string, unknown>;
type Blade = { tiles: { listing: Listing }[] } & Record<string, unknown>;

// Fab's real answer, signed out, Dec 16 2026.
const blade: Blade = JSON.parse(readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '..', 'tests', 'fixtures', 'fab', 'free_content_blade.json'), 'utf8'));
const FROSTSCAPE = 'd998e898-995e-4287-a765-7f60df233438';

// A copy whose first listing went through `change`.
function withFirstListing(change: (listing: Listing) => Listing): Blade {
  const [first, ...rest] = blade.tiles;
  return { ...blade, tiles: [{ ...first, listing: change(first.listing) }, ...rest] };
}

const priced = (licence: Licence, discountedPrice: unknown): Licence =>
  ({ ...licence, priceTier: { ...licence.priceTier, discountedPrice } });

describe('parseFabFreeContent', () => {
  it("lists the period's three assets with their end date", () => {
    const games = parseFabFreeContent(blade);
    expect(games.map((g) => g.title)).toEqual(['Inspection System Pro by Moonville', 'Frostscape', 'VLGS 2D Sidescroller Framework']);
    expect(games[1]).toMatchObject({
      platform: Platforms.Fab,
      link: `https://www.fab.com/listings/${FROSTSCAPE}`,
      startDate: '2026-12-15T15:00:00Z',
      endDate: '2026-12-29T14:59:00Z',
      description: 'CropCraft Studios',
    });
    // The 320 px thumbnail.
    expect(games[1].img).toContain('488a8ead-3bae-489c-913e-fcba9583fd06');
  });

  it('treats no tiles as an empty period', () => {
    expect(parseFabFreeContent({ ...blade, tiles: [] })).toEqual([]);
  });

  it('throws StoreChangedError without tiles', () => {
    expect(() => parseFabFreeContent({})).toThrow(StoreChangedError);
    expect(() => parseFabFreeContent(null)).toThrow(StoreChangedError);
  });

  it('throws StoreChangedError for a listing without licenses', () => {
    const changed = withFirstListing(({ licenses: _dropped, ...listing }) => listing);
    expect(() => parseFabFreeContent(changed)).toThrow(StoreChangedError);
  });

  it('throws StoreChangedError for a tile without a listing, or a listing whose uid is no uuid', () => {
    expect(() => parseFabFreeContent({ ...blade, tiles: [{}] })).toThrow(StoreChangedError);
    expect(() => parseFabFreeContent(withFirstListing((listing) => ({ ...listing, uid: '../x' })))).toThrow(StoreChangedError);
    expect(() => parseFabFreeContent(withFirstListing(({ uid: _dropped, ...listing }) => listing))).toThrow(StoreChangedError);
  });

  it('leaves out a listing with no licence at 0', () => {
    const changed = withFirstListing((listing) => ({ ...listing, licenses: listing.licenses!.map((l) => priced(l, 5)) }));
    expect(parseFabFreeContent(changed).map((g) => g.title)).toEqual(['Frostscape', 'VLGS 2D Sidescroller Framework']);
  });

  // Only the number 0 is free: a string or a missing price could mean anything.
  // Fab renaming or retyping the price would otherwise empty the list and still read as a working check.
  it('throws StoreChangedError when no licence of a listing has a readable price', () => {
    for (const price of ['0', '0.00', undefined]) {
      const changed = withFirstListing((listing) => ({ ...listing, licenses: listing.licenses!.map((l) => priced(l, price)) }));
      expect(() => parseFabFreeContent(changed), String(price)).toThrow(StoreChangedError);
    }
    const noNumber = withFirstListing((listing) => ({
      ...listing,
      licenses: listing.licenses!.map((l) => ({ ...l, priceTier: { ...l.priceTier, price: null, discountedPrice: null } })),
    }));
    expect(() => parseFabFreeContent(noNumber)).toThrow(StoreChangedError);
    const missing = withFirstListing((listing) => ({
      ...listing,
      licenses: listing.licenses!.map(({ priceTier: { discountedPrice: _dropped, ...tier }, ...l }) => ({ ...l, priceTier: tier })),
    }));
    expect(() => parseFabFreeContent(missing)).toThrow(StoreChangedError);
    const renamed = withFirstListing((listing) => ({
      ...listing,
      licenses: listing.licenses!.map(({ priceTier, ...l }) => ({ ...l, pricing: priceTier }) as unknown as Licence),
    }));
    expect(() => parseFabFreeContent(renamed)).toThrow(StoreChangedError);
    expect(() => parseFabFreeContent(withFirstListing((listing) => ({ ...listing, licenses: [] })))).toThrow(StoreChangedError);
  });

  // Beside a discounted licence, one that isn't discounted (`discountedPrice: null`) or doesn't read is not free.
  it('reads a licence without a discounted price, beside one with it, as not free', () => {
    for (const price of ['0', null, undefined]) {
      const withSecond = (second: unknown) => withFirstListing((listing) => {
        const [first, other] = listing.licenses!;
        return { ...listing, licenses: [priced(first, price), priced(other, second)] };
      });
      expect(parseFabFreeContent(withSecond(0)), String(price)).toHaveLength(3);
      expect(parseFabFreeContent(withSecond(5)).map((g) => g.title), String(price))
          .toEqual(['Frostscape', 'VLGS 2D Sidescroller Framework']);
    }
  });

  // Not discounted: `discountedPrice: null` beside its list price, as a sale that ended or a permanently free listing.
  it('leaves out a listing whose licences are not discounted, without throwing', () => {
    for (const price of [32.52, 0]) {
      const undiscounted = withFirstListing((listing) => ({
        ...listing,
        licenses: listing.licenses!.map((l) => ({ ...l, priceTier: { ...l.priceTier, price, discountedPrice: null } })),
      }));
      expect(parseFabFreeContent(undiscounted).map((g) => g.title), String(price))
          .toEqual(['Frostscape', 'VLGS 2D Sidescroller Framework']);
    }
  });

  it('counts only the number 0 as free, not a price just above it', () => {
    const changed = withFirstListing((listing) => ({ ...listing, licenses: listing.licenses!.map((l) => priced(l, 0.01)) }));
    expect(parseFabFreeContent(changed)).toHaveLength(2);
  });

  it('takes the dates from the free licences only, the earliest of each', () => {
    const changed = withFirstListing((listing) => {
      const [personal, professional] = listing.licenses!;
      return {
        ...listing,
        licenses: [
          { ...personal, priceTier: { ...personal.priceTier, discountEndDate: '2026-12-20T14:59:00Z' } },
          { ...professional, priceTier: { ...professional.priceTier, discountedPrice: 9.99, discountStartDate: '2026-12-01T00:00:00Z' } },
        ],
      };
    });
    expect(parseFabFreeContent(changed)[0]).toMatchObject({ startDate: '2026-12-15T15:00:00Z', endDate: '2026-12-20T14:59:00Z' });
  });

  it('falls back to the thumbnail itself without sized images, and to no image without a thumbnail', () => {
    const [first] = blade.tiles;
    const thumbnail = (first.listing.thumbnails as Record<string, unknown>[])[0];
    const unsized = withFirstListing((listing) => ({ ...listing, thumbnails: [{ ...thumbnail, images: [] }] }));
    expect(parseFabFreeContent(unsized)[0].img).toBe(thumbnail.mediaUrl);
    const bare = withFirstListing(({ thumbnails: _dropped, ...listing }) => listing);
    expect(parseFabFreeContent(bare)[0].img).toBe('');
  });
});

describe('listing links', () => {
  it('reads back the uid of a link it builds', () => {
    expect(fabListingUid(fabListingLink(FROSTSCAPE))).toBe(FROSTSCAPE);
  });

  it('reads no uid from another site, another page or a malformed id', () => {
    expect(fabListingUid(undefined)).toBeNull();
    expect(fabListingUid('not a link')).toBeNull();
    expect(fabListingUid(`https://www.example.com/listings/${FROSTSCAPE}`)).toBeNull();
    expect(fabListingUid(`https://www.fab.com/sellers/${FROSTSCAPE}`)).toBeNull();
    expect(fabListingUid('https://www.fab.com/listings/d998e898')).toBeNull();
    expect(fabListingUid(`https://www.fab.com/listings/${FROSTSCAPE}/../x`)).toBeNull();
  });
});

describe('withFabClaimStatus', () => {
  it('marks claimed uids', () => {
    const games = withFabClaimStatus(parseFabFreeContent(blade), [FROSTSCAPE]);
    expect(games.map((g) => g.claimed)).toEqual([undefined, true, undefined]);
  });

  // Claim records hold what fabListingUid reads, so both sides are lower case.
  it('reads uids in lower case, so a record matches a listing Fab wrote in upper case', () => {
    const upper = FROSTSCAPE.toUpperCase();
    expect(fabListingUid(`https://www.fab.com/listings/${upper}`)).toBe(FROSTSCAPE);

    const games = parseFabFreeContent({ ...blade, tiles: [{ listing: { ...blade.tiles[1].listing, uid: upper } }] });
    expect(games[0].link).toBe(fabListingLink(FROSTSCAPE));
    expect(withFabClaimStatus(games, [fabListingUid(`https://www.fab.com/listings/${upper}`)!])[0].claimed).toBe(true);
  });
});

describe('fetchFabFreeContent', () => {
  it('asks for the blade without cookies and parses it', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(blade), { status: 200 }));

    const games = await fetchFabFreeContent(fetchImpl as typeof fetch);

    expect(games).toHaveLength(3);
    expect(fetchImpl).toHaveBeenCalledWith(FAB_BLADE_URL, { credentials: 'omit' });
  });

  it('reads 403 as a refusal, 503 as unreachable and 404 as changed', async () => {
    const answering = (status: number) => (async () => new Response('', { status })) as typeof fetch;
    await expect(fetchFabFreeContent(answering(403))).rejects.toBeInstanceOf(StoreRefusedError);
    await expect(fetchFabFreeContent(answering(503))).rejects.toBeInstanceOf(NetworkError);
    await expect(fetchFabFreeContent(answering(404))).rejects.toBeInstanceOf(StoreChangedError);
  });
});
