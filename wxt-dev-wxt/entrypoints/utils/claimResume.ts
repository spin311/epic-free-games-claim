import { epicProductKey } from "@/entrypoints/utils/epicGames.ts";

// Cloudflare's check reloads the tab once passed, ending the claim script, so a sessionStorage mark lets
// the reloaded page resume. Only on the same game's page and for a while, so a tab taken elsewhere never claims.
const RESUME_KEY = "freeGameClaimer.resumeClaim";
export const CLAIM_RESUME_MAX_AGE_MS = 15 * 60_000;

interface ResumeMark {
    key: string;
    at: number;
}

// `since` is when the check was first shown: a check that keeps reloading itself (Cloudflare failing a
// browser, every ~10 s) must not restart the wait or the announcement.
export function markClaimResume(storage: Pick<Storage, "setItem">, url: string, since: number): void {
    const key = epicProductKey(url);
    if (!key) return;
    try {
        storage.setItem(RESUME_KEY, JSON.stringify({ key, at: since } satisfies ResumeMark));
    } catch (error: unknown) {
        console.warn("[claimer] Could not mark the claim to resume:", error);
    }
}

// The mark is used up either way.
export function takeClaimResume(storage: Pick<Storage, "getItem" | "removeItem">, url: string, now: number): number | null {
    try {
        const raw = storage.getItem(RESUME_KEY);
        if (raw === null) return null;
        storage.removeItem(RESUME_KEY);
        const mark = JSON.parse(raw) as Partial<ResumeMark>;
        const key = epicProductKey(url);
        const isResumable = key !== null && mark.key === key && typeof mark.at === "number" && now - mark.at <= CLAIM_RESUME_MAX_AGE_MS;
        return isResumable ? mark.at! : null;
    } catch {
        return null;
    }
}
