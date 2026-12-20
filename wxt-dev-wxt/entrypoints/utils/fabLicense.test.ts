import { describe, expect, it } from 'vitest';
import listing from '../tests/fixtures/fab/listing.json';
import { FAB_LICENSE_KEY, pickFreeOffer, readFabLicense } from './fabLicense';

const PERSONAL = { offerId: '86cc7f1333974d3b8ce21c06ee9ca590', slug: 'personal' };
const PROFESSIONAL = { offerId: 'f68ab0b6d7814ebcb9e2b8661c511f74', slug: 'professional' };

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

  it('gives nothing for a listing without licences or an offer id', () => {
    expect(pickFreeOffer(null, 'personal')).toBeNull();
    expect(pickFreeOffer({ licenses: 'x' }, 'personal')).toBeNull();
    const noOffer = { licenses: [{ slug: 'personal', priceTier: { discountedPrice: 0 } }] };
    expect(pickFreeOffer(noOffer, 'personal')).toBeNull();
  });
});
