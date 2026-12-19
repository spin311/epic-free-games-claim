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

const epicKeyOf = (game: FreeGame) => epicProductKey(game.link) ?? "";

export function epicListedKeys(listed: readonly FreeGame[]): Set<string> {
    return new Set(listed.map(epicKeyOf));
}

export function epicListingKeys(listed: readonly FreeGame[], claimedKeys: readonly string[], unavailableKeys: readonly string[]) {
    const isClaimed = (game: FreeGame) => claimedKeys.includes(epicKeyOf(game));
    const isSettled = (game: FreeGame) => isClaimed(game) || game.unavailable === true || unavailableKeys.includes(epicKeyOf(game));
    return {
        isClaimed,
        isSettled,
        settledKeys: new Set(listed.filter(isSettled).map(epicKeyOf)),
    };
}
