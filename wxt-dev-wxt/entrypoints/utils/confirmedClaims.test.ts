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

  // A Steam card took its mark only from the ownership list, so a claim that went through kept "Claim" (#435).
  it('marks a confirmed Steam claim in the Steam list', async () => {
    const party = { title: 'Vampire Party', platform: Platforms.Steam, link: 'https://store.steampowered.com/app/5711280/Vampire_Party/', img: '' };
    const other = { title: 'Other Game', platform: Platforms.Steam, link: 'https://store.steampowered.com/app/10/Other_Game/', img: '' };
    await setStorageItem('steamGames', [party, other]);

    await recordConfirmedClaim({ platform: Platforms.Steam }, 'https://store.steampowered.com/app/5711280/Vampire_Party/?snr=1_7', NOW);

    expect(await getStorageItem('steamGames')).toEqual([{ ...party, claimed: true }, other]);
  });

  // GOG's card waited for the next run's giveaway status, a day later, which a 401 or 404 never gave (#426).
  it('marks a confirmed GOG claim in the GOG list', async () => {
    const deadAge = { title: 'Dead Age 2', platform: Platforms.GOG, link: 'https://www.gog.com/en/game/dead_age_2', img: '' };
    await setStorageItem('gogGames', [deadAge]);

    await recordConfirmedClaim({ platform: Platforms.GOG }, 'https://www.gog.com/de/game/dead_age_2', NOW);

    expect(await getStorageItem('gogGames')).toEqual([{ ...deadAge, claimed: true }]);
  });

  it('marks nothing in the GOG list for a page that names another game', async () => {
    const deadAge = { title: 'Dead Age 2', platform: Platforms.GOG, link: 'https://www.gog.com/en/game/dead_age_2', img: '' };
    await setStorageItem('gogGames', [deadAge]);

    await recordConfirmedClaim({ platform: Platforms.GOG }, 'https://www.gog.com/en/game/other_game', NOW);

    expect(await getStorageItem('gogGames')).toEqual([deadAge]);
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
