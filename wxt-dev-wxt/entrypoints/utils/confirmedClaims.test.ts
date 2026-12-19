// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { getStorageItem, setStorageItem } from '@/entrypoints/hooks/useStorage.ts';
import { Platforms } from '../enums/platforms';
import { readActivityLog } from './activityLog';
import { CLAIM_HISTORY_KEY } from './claimHistory';
import { addListedClaims, recordConfirmedClaim, startClaimHistory } from './confirmedClaims';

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

  it('marks a confirmed Steam game claimed in Free Games at once', async () => {
    const tomb = { title: 'Tomb', platform: Platforms.Steam, link: 'https://store.steampowered.com/app/123/Tomb/', img: 'https://cdn.example/tomb.jpg' };
    const other = { title: 'Other', platform: Platforms.Steam, link: 'https://store.steampowered.com/app/456/Other/', img: '' };
    await setStorageItem('steamGames', [tomb, other]);

    await recordConfirmedClaim({ platform: Platforms.Steam }, 'https://store.steampowered.com/app/123/Tomb/?snr=1', NOW);

    expect(await getStorageItem('steamGames')).toEqual([{ ...tomb, claimed: true }, other]);
    expect(await getStorageItem(CLAIM_HISTORY_KEY)).toEqual([{ ...tomb, claimedAt: NOW.toISOString() }]);
  });

  it('marks a confirmed GOG giveaway claimed in Free Games at once', async () => {
    const horn = { title: 'Horn', platform: Platforms.GOG, link: 'https://www.gog.com/en/game/horn', img: '' };
    await setStorageItem('gogGames', [horn]);

    await recordConfirmedClaim({ platform: Platforms.GOG }, 'https://www.gog.com/en/game/horn', NOW);

    expect(await getStorageItem('gogGames')).toEqual([{ ...horn, claimed: true }]);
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

// Free Games marks a game the store's library already holds claimed; Claimed shows it too,
// on a fresh install as well, which has no list to start from.
describe('addListedClaims', () => {
  const zi = { ...julai, title: 'Zi', link: 'https://store.epicgames.com/en-US/p/zi-c139be' };

  it('adds the games the lists mark claimed, an Epic game already in the library too, once', async () => {
    await setStorageItem('epicGames', [julai, zi]);
    await setStorageItem('epicClaimed', ['p/julai-03ca17']);

    await addListedClaims(NOW);
    await addListedClaims(new Date('2026-12-14T09:00:00.000Z'));

    expect(await getStorageItem(CLAIM_HISTORY_KEY)).toEqual([{ ...julai, claimedAt: NOW.toISOString() }]);
  });

  it('puts them above the claims already there and counts nothing', async () => {
    const horn = { title: 'Horn', platform: Platforms.PrimeGaming, store: 'GOG', claimedAt: '2026-12-01T10:00:00.000Z' };
    await setStorageItem(CLAIM_HISTORY_KEY, [horn]);
    await setStorageItem('indieGalaGames', [{ title: 'Freebie', platform: Platforms.IndieGala, link: 'https://freebies.indiegala.com/freebie/', img: '', claimed: true }]);

    await addListedClaims(NOW);

    expect((await getStorageItem<{ title: string }[]>(CLAIM_HISTORY_KEY))?.map((r) => r.title)).toEqual(['Freebie', 'Horn']);
    expect(await getStorageItem('counter')).toBeFalsy();
  });

  it('writes nothing while no listed game is claimed', async () => {
    await setStorageItem('epicGames', [julai]);

    await addListedClaims(NOW);

    expect(await getStorageItem(CLAIM_HISTORY_KEY)).toBeFalsy();
  });
});
