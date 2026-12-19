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

// When Epic's next claim tab opens while it waits for the order window, in epoch ms, for the popup.
// Written by the background only, and cleared when the wait ends and at every start.
export const EPIC_NEXT_CLAIM_AT_KEY = "epicNextClaimAt";

// A time already past is nothing to show: a worker stopped mid-wait leaves its time behind.
export function readEpicNextClaimAt(value: unknown, now: number): number | null {
    return typeof value === "number" && Number.isFinite(value) && value > now ? value : null;
}
