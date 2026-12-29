import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { storage } from '#imports';
import { getStorageItem } from '@/entrypoints/hooks/useStorage.ts';
import {
    addPendingRedemption,
    copyToClipboardBestEffort,
    PENDING_REDEMPTIONS_STORAGE_KEY,
    PendingRedemption,
    recordMissingCode,
    readPendingRedemption,
    recordRedeemFallback,
    removePendingRedemption,
    savePendingRedemption,
    dropPendingRedemption,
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

    it('removing a code that was never added is a safe no-op', async () => {
        await expect(removePendingRedemption('NEVER-ADDED')).resolves.toBeUndefined();
    });
});

// Content scripts and the popup change the list from separate tabs at the same time.
describe('changes from several tabs at once', () => {
    const stored = async () =>
        (await getStorageItem<PendingRedemption[]>(PENDING_REDEMPTIONS_STORAGE_KEY))?.map((entry) => entry.code);

    it('keeps both codes when two are saved at once', async () => {
        await Promise.all([savePendingRedemption(makeEntry({ code: 'AAA' })), savePendingRedemption(makeEntry({ code: 'BBB' }))]);

        expect(await stored()).toEqual(['AAA', 'BBB']);
    });

    it('keeps a code saved while another is removed', async () => {
        await savePendingRedemption(makeEntry({ code: 'AAA' }));

        await Promise.all([dropPendingRedemption('AAA'), savePendingRedemption(makeEntry({ code: 'BBB' }))]);

        expect(await stored()).toEqual(['BBB']);
    });

    it('asks the background and writes nothing itself when the background has stored it', async () => {
        const messages: unknown[] = [];
        fakeBrowser.runtime.onMessage.addListener((message: unknown) => {
            messages.push(message);
            return Promise.resolve(true);
        });
        const entry = makeEntry();

        await addPendingRedemption(entry);
        await removePendingRedemption('OTHER');

        expect(messages).toEqual([
            { target: 'background', action: 'pendingRedemption', data: { add: entry } },
            { target: 'background', action: 'pendingRedemption', data: { remove: 'OTHER' } },
        ]);
        expect(await stored()).toBeUndefined();
    });

    it('writes nothing when the removed code was never pending', async () => {
        await savePendingRedemption(makeEntry({ code: 'AAA' }));
        const write = vi.spyOn(storage, 'setItem');

        await dropPendingRedemption('REDEEMED-AT-ONCE');

        expect(write).not.toHaveBeenCalled();
        write.mockRestore();
    });

    it("removes a code-less entry by its page, as the popup's dismiss does", async () => {
        const page = 'https://luna.amazon.com/claims/warbreeds-gog/dp/amzn1.pg.item.886d/details';
        await recordMissingCode('GOG', 'WarBreeds', page);
        await addPendingRedemption(makeEntry({ code: 'AAA' }));

        await removePendingRedemption(page);

        expect(await stored()).toEqual(['AAA']);
    });
});

describe('readPendingRedemption', () => {
    it('reads an entry as stored', () => {
        const entry = makeEntry({ reasonKey: 'pendingReasonSteamUsed' });
        expect(readPendingRedemption(entry)).toEqual(entry);
    });

    it.each([
        ['no object', 'ABC'],
        ['an unknown store', makeEntry({ platform: 'Origin' as never })],
        ['a missing title', { ...makeEntry(), title: undefined }],
        ['neither a code nor a page', makeEntry({ code: '', redeemUrl: '' })],
    ])('turns down %s', (_case, value) => {
        expect(readPendingRedemption(value)).toBeNull();
    });

    it.each(['javascript:alert(1)', 'http://www.gog.com/redeem', 'not a link'])('keeps a code without its link (%s)', (redeemUrl) => {
        expect(readPendingRedemption(makeEntry({ redeemUrl }))).toEqual(makeEntry({ redeemUrl: '' }));
        expect(readPendingRedemption(makeEntry({ code: '', redeemUrl }))).toBeNull();
    });

    it('drops a reason key no message has', () => {
        expect(readPendingRedemption({ ...makeEntry(), reasonKey: 'madeUp' })).toEqual(makeEntry());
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
    // From a content script's isolated world the write can stay pending forever
    // instead of rejecting.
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
