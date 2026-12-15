// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { getStorageItem } from '@/entrypoints/hooks/useStorage.ts';
import { Platforms } from '../enums/platforms';
import { reportClaimConfirmed } from './claimReport';

beforeEach(() => {
  fakeBrowser.reset();
  vi.restoreAllMocks();
});

describe('reportClaimConfirmed', () => {
  it('leaves the count to the background when it answers', async () => {
    const send = vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockResolvedValue(true);

    await reportClaimConfirmed({ platform: Platforms.Steam });

    expect(send).toHaveBeenCalledWith({ target: 'background', action: 'claimConfirmed', data: { platform: Platforms.Steam } });
    expect(await getStorageItem('counter')).toBeFalsy();
  });

  it('counts the claim itself when the background could not read the report', async () => {
    vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockResolvedValue(false);

    await reportClaimConfirmed({ platform: Platforms.Steam });

    expect(await getStorageItem('counter')).toBe(1);
  });

  it('counts the claim itself when the background does not answer', async () => {
    vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockRejectedValue(new Error('Receiving end does not exist'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await reportClaimConfirmed({ platform: Platforms.Steam });

    expect(await getStorageItem('counter')).toBe(1);
  });
});
