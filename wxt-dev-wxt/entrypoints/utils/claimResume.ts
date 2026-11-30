import { epicProductKey } from "@/entrypoints/utils/epicGames.ts";

// Cloudflare's security check (see epicPageState.ts) reloads the tab once
// the user passes it, which ends the content script mid-claim; the background
// sent its one claim message to the page that's gone. So the script marks the
// tab first, in the page's sessionStorage (per tab, kept across reloads), and
// the reloaded page's script resumes the claim. Only on the same game's page
// and only for a while, so a tab the user later takes elsewhere never claims.
const RESUME_KEY = "freeGameClaimer.resumeClaim";
export const CLAIM_RESUME_MAX_AGE_MS = 15 * 60_000;

interface ResumeMark {
    key: string;
    at: number;
}

export function markClaimResume(storage: Pick<Storage, "setItem">, url: string, now: number): void {
    const key = epicProductKey(url);
    if (!key) return;
    try {
        storage.setItem(RESUME_KEY, JSON.stringify({ key, at: now } satisfies ResumeMark));
    } catch (error: unknown) {
        console.warn("[claimer] Could not mark the claim to resume:", error);
    }
}

// Whether this page should resume a claim; the mark is used up either way.
export function takeClaimResume(storage: Pick<Storage, "getItem" | "removeItem">, url: string, now: number): boolean {
    try {
        const raw = storage.getItem(RESUME_KEY);
        if (raw === null) return false;
        storage.removeItem(RESUME_KEY);
        const mark = JSON.parse(raw) as Partial<ResumeMark>;
        const key = epicProductKey(url);
        return key !== null && mark.key === key && typeof mark.at === "number" && now - mark.at <= CLAIM_RESUME_MAX_AGE_MS;
    } catch {
        return false;
    }
}
