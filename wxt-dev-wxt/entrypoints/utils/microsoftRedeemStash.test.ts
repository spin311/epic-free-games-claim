// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { getStorageItem, setStorageItem } from '@/entrypoints/hooks/useStorage.ts';
import { REDEEM_STASH_MAX_AGE_MS } from '@/entrypoints/utils/microsoftRedeem.ts';
import { REDEEM_STASH_STORAGE_KEY, stashMicrosoftCode, takeMicrosoftCode } from '@/entrypoints/utils/microsoftRedeemStash.ts';

const PAGE = 'https://account.microsoft.com/billing/redeem';
const FORM = 'https://www.microsoft.com/store/purchase/buynowui/redeemnow';

const pending = (code: string, id: string) => ({
  code, platform: 'Windows', title: `Game ${code}`, redeemUrl: `${PAGE}?extRedeem=${id}`, addedAt: '2026-12-30T10:00:00.000Z',
});
const page = (tabId: number, id: string, frameId = 0) => ({ url: `${PAGE}?extRedeem=${id}`, frameId, tab: { id: tabId } }) as never;
const form = (tabId: number, url = FORM) => ({ url, frameId: 3, tab: { id: tabId } }) as never;
const pendingCodes = async () => (await getStorageItem<{ code: string }[]>('pendingRedemptions') ?? []).map(({ code }) => code);

describe('the code between Microsoft\'s redeem page and its form', () => {
  beforeEach(async () => {
    fakeBrowser.reset();
    await setStorageItem('pendingRedemptions', [pending('CODE-A', 'a'), pending('CODE-B', 'b')]);
  });

  it('goes to one form only, however many ask at once', async () => {
    await stashMicrosoftCode(page(1, 'a'));

    const taken = await Promise.all([takeMicrosoftCode(form(1)), takeMicrosoftCode(form(1)), takeMicrosoftCode(form(1))]);

    expect(taken.filter(Boolean)).toEqual([expect.objectContaining({ code: 'CODE-A', title: 'Game CODE-A', redeemUrl: `${PAGE}?extRedeem=a` })]);
  });

  it('goes to no form in another tab, and stays for its own', async () => {
    await stashMicrosoftCode(page(1, 'a'));

    expect(await takeMicrosoftCode(form(2))).toBeNull();
    expect(await takeMicrosoftCode(form(1))).toMatchObject({ code: 'CODE-A' });
  });

  it('is stashed only for a link the extension made, from the page itself', async () => {
    await stashMicrosoftCode(page(1, 'planted'));
    await stashMicrosoftCode(page(1, 'a', 4));
    await stashMicrosoftCode({ url: 'https://evil.example/?extRedeem=a', frameId: 0, tab: { id: 1 } } as never);
    await stashMicrosoftCode(undefined);

    expect(await getStorageItem(REDEEM_STASH_STORAGE_KEY)).toBeNull();
  });

  it('is not given to a page other than the redeem form', async () => {
    await stashMicrosoftCode(page(1, 'a'));

    expect(await takeMicrosoftCode(form(1, 'https://www.microsoft.com/store/purchase/buynowui/checkout'))).toBeNull();
    expect(await takeMicrosoftCode(form(1, 'https://evil.example/store/purchase/buynowui/redeemnow'))).toBeNull();
    expect(await takeMicrosoftCode(undefined)).toBeNull();
  });

  it('stays in the pending list when another code replaces it unread', async () => {
    await stashMicrosoftCode(page(1, 'a'));
    await setStorageItem('pendingRedemptions', [pending('CODE-B', 'b')]);

    await stashMicrosoftCode(page(2, 'b'));

    expect(await pendingCodes()).toEqual(['CODE-B', 'CODE-A']);
    expect(await takeMicrosoftCode(form(2))).toMatchObject({ code: 'CODE-B' });
  });

  it.each([
    ['too old', { stashedAt: Date.now() - REDEEM_STASH_MAX_AGE_MS - 1_000, tabId: 1 }],
    ['saved by 4.2.0, without a time', {}],
  ])('is kept for the user, not filled in, when %s', async (_why, extra) => {
    await setStorageItem('pendingRedemptions', []);
    await setStorageItem(REDEEM_STASH_STORAGE_KEY, { code: 'OLD', title: 'Old game', redeemUrl: PAGE, ...extra });

    expect(await takeMicrosoftCode(form(1))).toBeNull();

    expect(await pendingCodes()).toEqual(['OLD']);
    expect(await getStorageItem(REDEEM_STASH_STORAGE_KEY)).toBeNull();
  });
});
