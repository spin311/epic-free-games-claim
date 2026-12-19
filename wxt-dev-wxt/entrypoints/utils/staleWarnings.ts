import { FreeGame } from "@/entrypoints/types/freeGame.ts";
import { epicProductKey } from "@/entrypoints/utils/epicGames.ts";

// A claim warning names one game. It is stale once that game is no longer listed or is settled
// (claimed, or not available here): nothing is left to claim, so the warning has no use.
export function isClaimWarningStale(
    game: string | undefined,
    listedKeys: ReadonlySet<string>,
    settledKeys: ReadonlySet<string>
): boolean {
    if (!game) return false;
    return !listedKeys.has(game) || settledKeys.has(game);
}

export function epicListingKeys(listed: readonly FreeGame[], claimedKeys: readonly string[], unavailableKeys: readonly string[]) {
    const keyOf = (game: FreeGame) => epicProductKey(game.link) ?? "";
    const isClaimed = (game: FreeGame) => claimedKeys.includes(keyOf(game));
    const isSettled = (game: FreeGame) => isClaimed(game) || game.unavailable === true || unavailableKeys.includes(keyOf(game));
    return {
        isClaimed,
        isSettled,
        listedKeys: new Set(listed.map(keyOf)),
        settledKeys: new Set(listed.filter(isSettled).map(keyOf)),
    };
}
