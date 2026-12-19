import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {getStorageItem, getStorageItems} from "@/entrypoints/hooks/useStorage.ts";
import {updateStorageItem} from "@/entrypoints/utils/storageQueue.ts";
import {readCounter} from "@/entrypoints/utils/helpers.ts";
import {EPIC_CLAIMED_KEY, EPIC_UNAVAILABLE_KEY, readProductKeys, withEpicClaimStatus} from "@/entrypoints/utils/epicGames.ts";
import {logActivity, logError, pageAddress} from "@/entrypoints/utils/activityLog.ts";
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

function withGameClaimed(stored: unknown, link: string): unknown {
    if (!Array.isArray(stored)) return stored;
    const games = stored as FreeGame[];
    return games.some((game) => game?.link === link && game.claimed !== true)
        ? games.map((game) => game?.link === link ? {...game, claimed: true} : game)
        : stored;
}

// Epic's and IndieGala's lists are marked from their claim tabs' records; Steam's and GOG's only
// from the store's lookup at the next run, so a confirmed claim marks them here.
async function markListedGameClaimed(platform: Platforms, game: FreeGame): Promise<void> {
    if ((platform !== Platforms.Steam && platform !== Platforms.GOG) || game.claimed === true) return;
    await updateStorageItem<unknown>(GAME_LIST_KEYS[platform], (stored) => withGameClaimed(stored, game.link));
}

async function addToClaimHistory(claim: ClaimConfirmed, url: string | undefined, now: Date): Promise<void> {
    const game = findClaimedGame(await readListedGames([claim.platform]), claim, url);
    if (game) await markListedGameClaimed(claim.platform, game).catch((error: unknown) => logError("markListedGameClaimed", error, now));
    const record = claimRecord(claim, game, now);
    if (!record) {
        await logActivity(`${claim.platform} claim ${pageAddress(url)}: confirmed, but no listed game matches it, so it's not in Claimed`);
        return;
    }
    await updateStorageItem<unknown>(CLAIM_HISTORY_KEY, (stored) => addClaimRecord(readClaimHistory(stored), record));
}

// Background only: the one place that counts a confirmed claim, so two tabs confirming at once
// can't lose one. The count comes last: a tab whose report fails counts the claim itself.
export async function recordConfirmedClaim(claim: ClaimConfirmed, url: string | undefined, now: Date = new Date()): Promise<void> {
    await addToClaimHistory(claim, url, now).catch((error: unknown) => logError("claimHistory", error, now));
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
