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
