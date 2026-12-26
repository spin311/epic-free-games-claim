import { describe, expect, it } from 'vitest';
import listing from '../tests/fixtures/fab/listing.json';
import { FAB_LICENSE_KEY, hasReadablePrice, pickFreeOffer, readFabLicense, readsAsFabListing } from './fabLicense';

const PERSONAL = { offerId: '86cc7f1333974d3b8ce21c06ee9ca590', slug: 'personal', isListedFree: false, name: 'Personal' };
const PROFESSIONAL = { offerId: 'f68ab0b6d7814ebcb9e2b8661c511f74', slug: 'professional', isListedFree: false, name: 'Professional' };

function withDiscounts(personal: unknown, professional: unknown) {
  const [first, second] = listing.licenses;
  return {
    ...listing,
    licenses: [
      { ...first, priceTier: { ...first.priceTier, discountedPrice: personal } },
      { ...second, priceTier: { ...second.priceTier, discountedPrice: professional } },
    ],
  };
}

describe('readFabLicense', () => {
  it('keeps the two known licences', () => {
    expect(readFabLicense('personal')).toBe('personal');
    expect(readFabLicense('professional')).toBe('professional');
  });

  it('reads anything else as professional', () => {
    expect(readFabLicense('enterprise')).toBe('professional');
    expect(readFabLicense(undefined)).toBe('professional');
    expect(readFabLicense(null)).toBe('professional');
    expect(readFabLicense(3)).toBe('professional');
  });

  it('stores the choice under fabLicense', () => {
    expect(FAB_LICENSE_KEY).toBe('fabLicense');
  });
});

describe('pickFreeOffer', () => {
  it('takes the chosen licence when it is free', () => {
    expect(pickFreeOffer(listing, 'personal')).toEqual(PERSONAL);
    expect(pickFreeOffer(listing, 'professional')).toEqual(PROFESSIONAL);
  });

  it('falls back to the other free licence', () => {
    expect(pickFreeOffer(withDiscounts(0, 65.05), 'professional')).toEqual(PERSONAL);
  });

  it('gives nothing when no licence reads exactly 0', () => {
    expect(pickFreeOffer(withDiscounts('0.00', 0.01), 'personal')).toBeNull();
    expect(pickFreeOffer(withDiscounts(null, undefined), 'personal')).toBeNull();
  });

  it('takes the free licence beside one without a price tier', () => {
    const [personal, professional] = listing.licenses;
    const { priceTier: _priceTier, ...priceless } = professional;
    expect(pickFreeOffer({ ...listing, licenses: [priceless, personal] }, 'professional')).toEqual(PERSONAL);
    expect(pickFreeOffer({ ...listing, licenses: [{ ...professional, priceTier: null }, personal] }, 'professional')).toEqual(PERSONAL);
  });

  // The week's batch: discounted to 0 from a list price, which Fab sells through its checkout.
  it('says whether the licence lists at 0, which Fab adds to the library without a checkout', () => {
    const [personal, professional] = listing.licenses;
    const listedFree = { ...personal, priceTier: { ...personal.priceTier, price: 0 } };
    expect(pickFreeOffer({ ...listing, licenses: [listedFree, professional] }, 'personal')).toEqual({ ...PERSONAL, isListedFree: true });
    const priceText = { ...personal, priceTier: { ...personal.priceTier, price: '0' } };
    expect(pickFreeOffer({ ...listing, licenses: [priceText] }, 'personal')).toEqual(PERSONAL);
  });

  it("keeps the licence's name for Fab's licence menu, or none when it has none", () => {
    const [personal] = listing.licenses;
    expect(pickFreeOffer({ ...listing, licenses: [{ ...personal, name: '  Privat ' }] }, 'personal')?.name).toBe('Privat');
    expect(pickFreeOffer({ ...listing, licenses: [{ ...personal, name: '' }] }, 'personal')?.name).toBeNull();
    expect(pickFreeOffer({ ...listing, licenses: [{ ...personal, name: 7 }] }, 'personal')?.name).toBeNull();
  });

  it('gives nothing for a listing without licences or an offer id', () => {
    expect(pickFreeOffer(null, 'personal')).toBeNull();
    expect(pickFreeOffer({ licenses: 'x' }, 'personal')).toBeNull();
    const noOffer = { licenses: [{ slug: 'personal', priceTier: { discountedPrice: 0 } }] };
    expect(pickFreeOffer(noOffer, 'personal')).toBeNull();
  });
});

describe('hasReadablePrice', () => {
  it('reads a discounted price, and an undiscounted licence by its list price', () => {
    expect(hasReadablePrice({ priceTier: { price: 32.52, discountedPrice: 0 } })).toBe(true);
    expect(hasReadablePrice({ priceTier: { price: 32.52, discountedPrice: 9.36 } })).toBe(true);
    expect(hasReadablePrice({ priceTier: { price: 32.52, discountedPrice: null } })).toBe(true);
    expect(hasReadablePrice({ priceTier: { price: 0, discountedPrice: null } })).toBe(true);
  });

  it('reads no price without a tier, without any number, or with a missing or retyped discount', () => {
    expect(hasReadablePrice({ slug: 'personal' })).toBe(false);
    expect(hasReadablePrice({ priceTier: null })).toBe(false);
    expect(hasReadablePrice({ priceTier: { price: null, discountedPrice: null } })).toBe(false);
    expect(hasReadablePrice({ priceTier: { discountedPrice: null } })).toBe(false);
    expect(hasReadablePrice({ priceTier: { price: 32.52 } })).toBe(false);
    expect(hasReadablePrice({ priceTier: { price: 32.52, discountedPrice: '0.00' } })).toBe(false);
    expect(hasReadablePrice(null)).toBe(false);
  });
});

describe('readsAsFabListing', () => {
  const uid = listing.uid;
  const noNumber = (licence: (typeof listing.licenses)[number]) =>
    ({ ...licence, priceTier: { ...licence.priceTier, price: null, discountedPrice: null } });

  it('reads a listing with every licence priced', () => {
    expect(readsAsFabListing(listing, uid)).toBe(true);
    expect(readsAsFabListing(listing, uid.toUpperCase())).toBe(true);
  });

  it('reads a listing where one licence has a price and another none, as the free list does', () => {
    const [personal, professional] = listing.licenses;
    const { priceTier: _priceTier, ...priceless } = professional;
    expect(readsAsFabListing({ ...listing, licenses: [personal, priceless] }, uid)).toBe(true);
    expect(readsAsFabListing({ ...listing, licenses: [personal, noNumber(professional)] }, uid)).toBe(true);
    expect(readsAsFabListing(withDiscounts('0.00', 37.16), uid)).toBe(true);
  });

  // A sale that ended between the free list and the claim: not discounted, list price only.
  it('reads a listing whose licences are not discounted', () => {
    expect(readsAsFabListing(withDiscounts(null, null), uid)).toBe(true);
  });

  it('does not read a listing where no licence has a readable price', () => {
    expect(readsAsFabListing({ ...listing, licenses: listing.licenses.map(noNumber) }, uid)).toBe(false);
    expect(readsAsFabListing(withDiscounts('0.00', undefined), uid)).toBe(false);
    expect(readsAsFabListing({ ...listing, licenses: [] }, uid)).toBe(false);
  });

  it("does not read another listing's uid, or a body without licences", () => {
    expect(readsAsFabListing(listing, 'a1b2c3d4-0000-4000-8000-000000000002')).toBe(false);
    expect(readsAsFabListing({ ...listing, licenses: 'x' }, uid)).toBe(false);
    expect(readsAsFabListing(null, uid)).toBe(false);
  });
});
