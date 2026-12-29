import { describe, it, expect } from 'vitest';
import {
    isFreshRedeemStash,
    isMicrosoftRedeemFrame,
    MICROSOFT_REDEEM_URL,
    REDEEM_STASH_MAX_AGE_MS,
} from '@/entrypoints/utils/microsoftRedeem.ts';

// The code is filled in only inside Microsoft's redeem form, never another
// frame of its purchase pages (a checkout's promo or security-code field).
describe('isMicrosoftRedeemFrame', () => {
    it('is the redeem form', () => {
        expect(isMicrosoftRedeemFrame('/store/purchase/buynowui/redeemnow')).toBe(true);
        expect(isMicrosoftRedeemFrame('/en-us/store/purchase/buynowui/RedeemNow/')).toBe(true);
    });

    it('is not any other purchase frame', () => {
        expect(isMicrosoftRedeemFrame('/store/purchase/buynowui/checkout')).toBe(false);
        expect(isMicrosoftRedeemFrame('/store/purchase/buynowui/')).toBe(false);
        expect(isMicrosoftRedeemFrame('/store/purchase/buynowui/redeemnowish')).toBe(false);
    });
});

describe('isFreshRedeemStash', () => {
    const now = 1_765_000_000_000;
    const stash = (stashedAt?: unknown) => ({ code: 'ABC12-DEF34-GHI56-JKL78-MNO90', title: 'Game', redeemUrl: MICROSOFT_REDEEM_URL, stashedAt });

    it('is a code its redeem page saved moments ago', () => {
        expect(isFreshRedeemStash(stash(now - 5_000), now)).toBe(true);
    });

    it('is not a code left from an earlier redeem page', () => {
        expect(isFreshRedeemStash(stash(now - REDEEM_STASH_MAX_AGE_MS - 1), now)).toBe(false);
    });

    // 4.2.0 saved no time.
    it('is not a code saved without its time, or with a time to come', () => {
        expect(isFreshRedeemStash(stash(), now)).toBe(false);
        expect(isFreshRedeemStash(stash('yesterday'), now)).toBe(false);
        expect(isFreshRedeemStash(stash(now + 60_000), now)).toBe(false);
    });

    it('is not something other than a saved code', () => {
        expect(isFreshRedeemStash(null, now)).toBe(false);
        expect(isFreshRedeemStash({ stashedAt: now }, now)).toBe(false);
    });
});
