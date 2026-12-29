// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { getStorageItem, setStorageItem } from '@/entrypoints/hooks/useStorage.ts';
import { GOG_REDEEM_URL } from '@/entrypoints/utils/gogGiveaway.ts';
import { readRedeemCode, startRedeem } from '@/entrypoints/utils/redeemHandoff.ts';
import { PENDING_REDEMPTIONS_STORAGE_KEY, removePendingRedemption } from '@/entrypoints/utils/pendingRedemptions.ts';

const start = async (code: string, title = 'DOOM + DOOM II') => (await startRedeem('GOG', GOG_REDEEM_URL, code, title)) ?? '';

beforeEach(() => {
  vi.restoreAllMocks();
  fakeBrowser.reset();
});

describe('startRedeem and readRedeemCode', () => {
  // A bare /redeem follows the gog_lc cookie's language; /en/redeem is always English.
  it('hands a code to the English redeem page without putting it in the address', async () => {
    const url = await start('ABC123');

    expect(url.startsWith('https://www.gog.com/en/redeem?')).toBe(true);
    expect(url).not.toMatch(/ABC123|DOOM/);
    expect(await readRedeemCode('GOG', url)).toEqual({ code: 'ABC123', title: 'DOOM + DOOM II' });
  });

  it('lists the code before its page opens, until it is redeemed', async () => {
    const url = await start('ABC123');
    expect(await getStorageItem(PENDING_REDEMPTIONS_STORAGE_KEY)).toMatchObject([{ code: 'ABC123', platform: 'GOG', redeemUrl: url }]);

    await removePendingRedemption('ABC123');
    expect(await readRedeemCode('GOG', url)).toBeNull();
  });

  it('keeps two codes handed over at once apart', async () => {
    const [first, second] = await Promise.all([start('FIRST'), start('SECOND')]);

    expect((await readRedeemCode('GOG', first))?.code).toBe('FIRST');
    expect((await readRedeemCode('GOG', second))?.code).toBe('SECOND');
  });

  it.each(['', '?extCode=EVIL', '?extRedeem=EVIL', '?extRedeem=', '?extCode=EVIL&extRedeem=EVIL'])('takes nothing from a link another site made (%s)', async (search) => {
    await start('ABC123');

    expect(await readRedeemCode('GOG', `${GOG_REDEEM_URL}${search}`)).toBeNull();
  });

  it('gives no other store the code', async () => {
    expect(await readRedeemCode('Legacy', await start('ABC123'))).toBeNull();
  });

  it('opens no page for a code that could not be saved', async () => {
    vi.spyOn(fakeBrowser.storage.local, 'set').mockRejectedValue(new Error('full'));

    expect(await startRedeem('GOG', GOG_REDEEM_URL, 'ABC123', 'DOOM')).toBeNull();
  });

  it('still opens an entry saved until 4.4.1, whose link carries the code', async () => {
    const redeemUrl = `${GOG_REDEEM_URL}?extCode=ABC123&extTitle=Other`;
    await setStorageItem(PENDING_REDEMPTIONS_STORAGE_KEY, [{ code: 'ABC123', platform: 'GOG', title: 'DOOM', redeemUrl, addedAt: '2026-12-01T00:00:00.000Z' }]);

    expect(await readRedeemCode('GOG', redeemUrl)).toEqual({ code: 'ABC123', title: 'DOOM' });
  });
});
