// Which claim tab of how many a store's claims are on, for the popup's "Claiming 2 of 5".
// Written by the background only, and cleared when the claims end.
export const CLAIM_PROGRESS_KEY = "claimProgress";

export interface ClaimProgress {
    current: number;
    total: number;
}

// Null when there is nothing to show: one claim tab reads plain "Claiming…".
export function readClaimProgress(value: unknown): ClaimProgress | null {
    if (typeof value !== "object" || value === null) return null;
    const { current, total } = value as Record<string, unknown>;
    if (typeof current !== "number" || typeof total !== "number") return null;
    if (!Number.isInteger(current) || !Number.isInteger(total)) return null;
    if (total < 2 || current < 1 || current > total) return null;
    return { current, total };
}
