// Which claim tab a run is on, of how many its store's claims open (see the
// background's claimGames), for the popup's header: "Claiming 2 of 5".
// Written by the background only, and cleared when the claims end.
export const CLAIM_PROGRESS_KEY = "claimProgress";

export interface ClaimProgress {
    current: number;
    total: number;
}

// The stored count, or null when there is none to show: one claim tab reads
// plain "Claiming…".
export function readClaimProgress(value: unknown): ClaimProgress | null {
    if (typeof value !== "object" || value === null) return null;
    const { current, total } = value as Record<string, unknown>;
    if (typeof current !== "number" || typeof total !== "number") return null;
    if (!Number.isInteger(current) || !Number.isInteger(total)) return null;
    if (total < 2 || current < 1 || current > total) return null;
    return { current, total };
}
