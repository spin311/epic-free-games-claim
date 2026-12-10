import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { getStorageItem } from '@/entrypoints/hooks/useStorage.ts';
import {
    addPendingRedemption,
    copyToClipboardBestEffort,
    PENDING_REDEMPTIONS_STORAGE_KEY,
    PendingRedemption,
    recordMissingCode,
    recordRedeemFallback,
    removePendingRedemption,
} from './pendingRedemptions.ts';

function makeEntry(overrides: Partial<PendingRedemption> = {}): PendingRedemption {
    return {
        code: 'ABC123',
        platform: 'GOG',
        title: 'Some Game',
        redeemUrl: 'https://www.gog.com/redeem?extCode=ABC123',
        addedAt: '2026-09-22T00:00:00.000Z',
        ...overrides,
    };
}

beforeEach(() => {
    fakeBrowser.reset();
});

describe('addPendingRedemption / removePendingRedemption', () => {
    it('persists a new entry', async () => {
        const entry = makeEntry();
        await addPendingRedemption(entry);

        const stored = await getStorageItem<PendingRedemption[]>(PENDING_REDEMPTIONS_STORAGE_KEY);
        expect(stored).toEqual([entry]);
    });

    it('appends to existing entries rather than overwriting them', async () => {
        await addPendingRedemption(makeEntry({ code: 'AAA' }));
        await addPendingRedemption(makeEntry({ code: 'BBB' }));

        const stored = await getStorageItem<PendingRedemption[]>(PENDING_REDEMPTIONS_STORAGE_KEY);
        expect(stored?.map((e) => e.code)).toEqual(['AAA', 'BBB']);
    });

    it('replaces rather than duplicates an entry for the same code', async () => {
        await addPendingRedemption(makeEntry({ code: 'ABC123', title: 'First attempt' }));
        await addPendingRedemption(makeEntry({ code: 'ABC123', title: 'Second attempt' }));

        const stored = await getStorageItem<PendingRedemption[]>(PENDING_REDEMPTIONS_STORAGE_KEY);
        expect(stored).toHaveLength(1);
        expect(stored?.[0].title).toBe('Second attempt');
    });

    it('removes only the matching entry', async () => {
        await addPendingRedemption(makeEntry({ code: 'AAA' }));
        await addPendingRedemption(makeEntry({ code: 'BBB' }));

        await removePendingRedemption('AAA');

        const stored = await getStorageItem<PendingRedemption[]>(PENDING_REDEMPTIONS_STORAGE_KEY);
        expect(stored?.map((e) => e.code)).toEqual(['BBB']);
    });

    it('preserves distinct synthetic fallback codes written concurrently', async () => {
        await Promise.all([
            addPendingRedemption(makeEntry({code: 'SYNTHETIC-A'})),
            addPendingRedemption(makeEntry({code: 'SYNTHETIC-B'})),
        ]);
        const stored = await getStorageItem<PendingRedemption[]>(PENDING_REDEMPTIONS_STORAGE_KEY);
        expect(stored?.map((entry) => entry.code).sort()).toEqual(['SYNTHETIC-A', 'SYNTHETIC-B']);
    });

    it('does not resurrect a removed code when another fallback is added concurrently', async () => {
        await addPendingRedemption(makeEntry({code: 'SYNTHETIC-A'}));
        await Promise.all([
            removePendingRedemption('SYNTHETIC-A'),
            addPendingRedemption(makeEntry({code: 'SYNTHETIC-B'})),
        ]);
        const stored = await getStorageItem<PendingRedemption[]>(PENDING_REDEMPTIONS_STORAGE_KEY);
        expect(stored?.map((entry) => entry.code)).toEqual(['SYNTHETIC-B']);
    });

    it('removes only the requested code-less offer by its URL', async () => {
        const a = makeEntry({code: '', redeemUrl: 'https://luna.amazon.com/claims/synthetic-a/details'});
        const b = makeEntry({code: '', redeemUrl: 'https://luna.amazon.com/claims/synthetic-b/details'});
        await addPendingRedemption(a);
        await addPendingRedemption(b);
        await removePendingRedemption(a.redeemUrl);
        expect(await getStorageItem(PENDING_REDEMPTIONS_STORAGE_KEY)).toEqual([b]);
    });

    it('removing a code that was never added is a safe no-op', async () => {
        await expect(removePendingRedemption('NEVER-ADDED')).resolves.toBeUndefined();
    });
});

describe('copyToClipboardBestEffort', () => {
    it('returns true when the clipboard write succeeds', async () => {
        const writeText = vi.fn().mockResolvedValue(undefined);
        vi.stubGlobal('navigator', { clipboard: { writeText } });

        await expect(copyToClipboardBestEffort('ABC123')).resolves.toBe(true);
        expect(writeText).toHaveBeenCalledWith('ABC123');

        vi.unstubAllGlobals();
    });

    it('returns false (never throws) when the clipboard write is denied', async () => {
        const writeText = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
        vi.stubGlobal('navigator', { clipboard: { writeText } });

        await expect(copyToClipboardBestEffort('ABC123')).resolves.toBe(false);

        vi.unstubAllGlobals();
    });
});

describe('copyToClipboardBestEffort timeout', () => {
    // Confirmed live: from a content script's isolated world the write can
    // stay pending indefinitely instead of rejecting.
    it('returns false once the clipboard write has not settled within the timeout', async () => {
        vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(() => new Promise(() => {})) } });

        await expect(copyToClipboardBestEffort('ABC123', 10)).resolves.toBe(false);

        vi.unstubAllGlobals();
    });
});

describe('recordRedeemFallback', () => {
    it('persists the pending entry even when the clipboard write never settles', async () => {
        vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(() => new Promise(() => {})) } });

        void recordRedeemFallback('NEVER1', 'GOG', 'DOOM', 'https://www.gog.com/redeem?extCode=NEVER1');
        await vi.waitFor(async () => {
            const stored = await getStorageItem<PendingRedemption[]>(PENDING_REDEMPTIONS_STORAGE_KEY);
            expect(stored?.map((entry) => entry.code)).toEqual(['NEVER1']);
        });

        vi.unstubAllGlobals();
    });

    it('copies the code and persists a pending entry, and never throws even if the clipboard is denied', async () => {
        const writeText = vi.fn().mockRejectedValue(new Error('denied'));
        vi.stubGlobal('navigator', { clipboard: { writeText } });

        await expect(
            recordRedeemFallback('XYZ789', 'Windows', 'DOOM Eternal', 'https://account.microsoft.com/billing/redeem')
        ).resolves.toBeUndefined();

        const stored = await getStorageItem<PendingRedemption[]>(PENDING_REDEMPTIONS_STORAGE_KEY);
        expect(stored).toHaveLength(1);
        expect(stored?.[0]).toMatchObject({
            code: 'XYZ789',
            platform: 'Windows',
            title: 'DOOM Eternal',
            redeemUrl: 'https://account.microsoft.com/billing/redeem',
        });
        expect(writeText).toHaveBeenCalledWith('XYZ789');

        vi.unstubAllGlobals();
    });
});

describe('recordMissingCode', () => {
    const WARBREEDS_DETAILS = 'https://luna.amazon.com/claims/warbreeds-gog/dp/amzn1.pg.item.886d/details';
    const CONARIUM_DETAILS = 'https://luna.amazon.com/claims/conarium-gog/dp/amzn1.pg.item.82e2/details';

    it('persists a code-less entry pointing at the Amazon page that shows the code', async () => {
        await recordMissingCode('GOG', 'WarBreeds', WARBREEDS_DETAILS);

        const stored = await getStorageItem<PendingRedemption[]>(PENDING_REDEMPTIONS_STORAGE_KEY);
        expect(stored).toEqual([
            expect.objectContaining({ code: '', platform: 'GOG', title: 'WarBreeds', redeemUrl: WARBREEDS_DETAILS }),
        ]);
    });

    it('keeps code-less entries for different offers apart, and dedupes the same offer', async () => {
        await recordMissingCode('GOG', 'WarBreeds', WARBREEDS_DETAILS);
        await recordMissingCode('GOG', 'Conarium', CONARIUM_DETAILS);
        await recordMissingCode('GOG', 'WarBreeds', WARBREEDS_DETAILS);

        const stored = await getStorageItem<PendingRedemption[]>(PENDING_REDEMPTIONS_STORAGE_KEY);
        expect(stored?.map((entry) => entry.title)).toEqual(['Conarium', 'WarBreeds']);
    });

    it('is not cleared by a redeem script removing an (empty) code', async () => {
        await recordMissingCode('GOG', 'WarBreeds', WARBREEDS_DETAILS);
        await removePendingRedemption('');

        const stored = await getStorageItem<PendingRedemption[]>(PENDING_REDEMPTIONS_STORAGE_KEY);
        expect(stored).toHaveLength(1);
    });
});
