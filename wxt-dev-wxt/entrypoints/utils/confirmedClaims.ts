import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {getStorageItem, getStorageItems} from "@/entrypoints/hooks/useStorage.ts";
import {updateStorageItem} from "@/entrypoints/utils/storageQueue.ts";
import {readCounter} from "@/entrypoints/utils/helpers.ts";
import {EPIC_CLAIMED_KEY, EPIC_UNAVAILABLE_KEY, readProductKeys, withEpicClaimStatus} from "@/entrypoints/utils/epicGames.ts";
import {logActivity, logError, pageAddress} from "@/entrypoints/utils/activityLog.ts";
import {FAB_GAMES_KEY} from "@/entrypoints/utils/fabGiveaway.ts";
import {steamAppId} from "@/entrypoints/utils/steamOwnership.ts";
import {
    addClaimRecord,
    CLAIM_HISTORY_KEY,
    ClaimConfirmed,
    claimRecord,
    findClaimedGame,
    readClaimHistory,
    seedClaimHistory,
} from "@/entrypoints/utils/claimHistory.ts";

export const GAME_LIST_KEYS: Record<Platforms, string> = {
    [Platforms.Epic]: "epicGames",
    [Platforms.Steam]: "steamGames",
    [Platforms.Fab]: FAB_GAMES_KEY,
    [Platforms.GOG]: "gogGames",
    [Platforms.IndieGala]: "indieGalaGames",
    [Platforms.PrimeGaming]: "primeGamingGames",
};

export async function readListedGames(platforms: readonly Platforms[] = Object.values(Platforms)): Promise<FreeGame[]> {
    const stored = await getStorageItems([...platforms.map((platform) => GAME_LIST_KEYS[platform]), EPIC_CLAIMED_KEY, EPIC_UNAVAILABLE_KEY]);
    return platforms.flatMap((platform) => {
        const listed = Array.isArray(stored[GAME_LIST_KEYS[platform]]) ? stored[GAME_LIST_KEYS[platform]] as FreeGame[] : [];
        return platform === Platforms.Epic
            ? withEpicClaimStatus(listed, readProductKeys(stored[EPIC_CLAIMED_KEY]), readProductKeys(stored[EPIC_UNAVAILABLE_KEY]))
            : listed;
    });
}

async function addToClaimHistory(claim: ClaimConfirmed, url: string | undefined, now: Date): Promise<void> {
    const record = claimRecord(claim, findClaimedGame(await readListedGames([claim.platform]), claim, url), now);
    if (!record) {
        await logActivity(`${claim.platform} claim ${pageAddress(url)}: confirmed, but no listed game matches it, so it's not in Claimed`);
        return;
    }
    await updateStorageItem<unknown>(CLAIM_HISTORY_KEY, (stored) => addClaimRecord(readClaimHistory(stored), record));
}

// Otherwise a Steam card's mark comes only from Steam's ownership list, read at the next check (#435).
async function markSteamClaim(url: string | undefined): Promise<void> {
    const appId = url ? steamAppId(url) : null;
    if (appId === null) return;
    await updateStorageItem<FreeGame[]>(GAME_LIST_KEYS[Platforms.Steam], (stored) => {
        if (!Array.isArray(stored) || !stored.some((game) => steamAppId(game.link) === appId && game.claimed !== true)) return stored;
        return stored.map((game) => steamAppId(game.link) === appId ? { ...game, claimed: true } : game);
    });
}

// Background only: the one place that counts a confirmed claim, so two tabs confirming at once
// can't lose one. The count comes last: a tab whose report fails counts the claim itself.
export async function recordConfirmedClaim(claim: ClaimConfirmed, url: string | undefined, now: Date = new Date()): Promise<void> {
    await addToClaimHistory(claim, url, now).catch((error: unknown) => logError("claimHistory", error, now));
    if (claim.platform === Platforms.Steam) await markSteamClaim(url).catch((error: unknown) => logError("steamClaimMark", error, now));
    await updateStorageItem<unknown>("counter", (stored) => readCounter(stored) + 1);
}

// What Free Games marks claimed goes in Claimed too, a game the store's library already held
// included: on a fresh install whose account owns the week's games, Claimed was empty.
export async function addListedClaims(now: Date = new Date()): Promise<void> {
    const listed = seedClaimHistory(await readListedGames(), now);
    if (listed.length === 0) return;
    await updateStorageItem<unknown>(CLAIM_HISTORY_KEY, (stored) =>
        listed.reduceRight((history, record) => addClaimRecord(history, record), readClaimHistory(stored)));
}

export async function startClaimHistory(now: Date = new Date()): Promise<void> {
    if (await getStorageItem(CLAIM_HISTORY_KEY) != null) return;
    await updateStorageItem<unknown>(CLAIM_HISTORY_KEY, async (stored) =>
        stored != null ? stored : seedClaimHistory(await readListedGames(), now));
}
