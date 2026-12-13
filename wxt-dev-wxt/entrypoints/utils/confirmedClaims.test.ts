// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { getStorageItem, setStorageItem } from '@/entrypoints/hooks/useStorage.ts';
import { Platforms } from '../enums/platforms';
import { readActivityLog } from './activityLog';
import { CLAIM_HISTORY_KEY } from './claimHistory';
import { recordConfirmedClaim, startClaimHistory } from './confirmedClaims';

const NOW = new Date('2026-12-13T18:00:00.000Z');
const julai = {
  title: 'Julai', platform: Platforms.Epic, link: 'https://store.epicgames.com/en-US/p/julai-03ca17', img: 'https://cdn.example/julai.jpg',
};

beforeEach(() => {
  fakeBrowser.reset();
  vi.restoreAllMocks();
});

describe('recordConfirmedClaim', () => {
  it("counts the claim and lists the game its tab's address names", async () => {
    await setStorageItem('counter', 4);
    await setStorageItem('epicGames', [julai]);

    await recordConfirmedClaim({ platform: Platforms.Epic }, 'https://store.epicgames.com/p/julai-03ca17?lang=en-US', NOW);

    expect(await getStorageItem('counter')).toBe(5);
    expect(await getStorageItem(CLAIM_HISTORY_KEY)).toEqual([{ ...julai, claimedAt: NOW.toISOString() }]);
  });

  // Each tab read and wrote the counter itself before 4.3, so two at once could lose one.
  it('loses no count when claims overlap', async () => {
    await Promise.all([1, 2, 3].map(() => recordConfirmedClaim({ platform: Platforms.Steam, title: 'A game' }, undefined, NOW)));

    expect(await getStorageItem('counter')).toBe(3);
  });

  // A failure after counting would make the tab count the claim again.
  it('still counts the claim, once, when listing it fails', async () => {
    vi.spyOn(fakeBrowser.storage.local, 'get').mockRejectedValueOnce(new Error('storage busy'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(recordConfirmedClaim({ platform: Platforms.Epic }, 'https://store.epicgames.com/p/julai-03ca17', NOW)).resolves.toBeUndefined();

    expect(await getStorageItem('counter')).toBe(1);
  });

  it('counts a claim no listed game matches, and logs it', async () => {
    await recordConfirmedClaim({ platform: Platforms.Epic }, 'https://store.epicgames.com/p/gone-123456', NOW);

    expect(await getStorageItem('counter')).toBe(1);
    expect(await getStorageItem(CLAIM_HISTORY_KEY)).toBeFalsy();
    expect((await readActivityLog()).at(-1)?.text).toBe(
      "Epic Games claim store.epicgames.com/p/gone-123456: confirmed, but no listed game matches it, so it's not in Claimed",
    );
  });

  it('lists a redeemed code under the store it went to, by its title', async () => {
    await recordConfirmedClaim({ platform: Platforms.PrimeGaming, title: 'Horn', store: 'GOG' }, 'https://www.gog.com/redeem', NOW);

    expect(await getStorageItem(CLAIM_HISTORY_KEY)).toEqual([
      { title: 'Horn', platform: Platforms.PrimeGaming, store: 'GOG', claimedAt: NOW.toISOString() },
    ]);
  });
});

describe('startClaimHistory', () => {
  it("starts with the games the lists mark claimed, Epic's from its claimed record", async () => {
    await setStorageItem('epicGames', [julai, { ...julai, title: 'Zi', link: 'https://store.epicgames.com/en-US/p/zi-c139be' }]);
    await setStorageItem('epicClaimed', ['p/julai-03ca17']);
    await setStorageItem('indieGalaGames', [{ title: 'Freebie', platform: Platforms.IndieGala, link: 'https://freebies.indiegala.com/freebie/', img: '', claimed: true }]);

    await startClaimHistory(NOW);

    expect((await getStorageItem<{ title: string }[]>(CLAIM_HISTORY_KEY))?.map((r) => r.title)).toEqual(['Julai', 'Freebie']);
  });

  it('leaves a history that exists alone', async () => {
    await setStorageItem(CLAIM_HISTORY_KEY, []);
    await setStorageItem('indieGalaGames', [{ title: 'Freebie', platform: Platforms.IndieGala, link: 'https://freebies.indiegala.com/freebie/', img: '', claimed: true }]);

    await startClaimHistory(NOW);

    expect(await getStorageItem(CLAIM_HISTORY_KEY)).toEqual([]);
  });
});
