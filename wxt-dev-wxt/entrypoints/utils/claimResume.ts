import { epicProductKey } from "@/entrypoints/utils/epicGames.ts";

// Cloudflare's check reloads the tab once passed, ending the claim script, so a sessionStorage mark lets
// the reloaded page resume. Only on the same game's page and for a while, so a tab taken elsewhere never claims.
const RESUME_KEY = "freeGameClaimer.resumeClaim";
// A page that showed no buy button is reloaded once (epic.content.ts); this mark resumes the claim there.
const BUTTON_RELOAD_KEY = "freeGameClaimer.reloadForButton";
export const CLAIM_RESUME_MAX_AGE_MS = 15 * 60_000;

interface ResumeMark {
    key: string;
    at: number;
}

// `since` is when the check was first shown: a check that keeps reloading itself (Cloudflare failing a
// browser, every ~10 s) must not restart the wait or the announcement.
export function markClaimResume(storage: Pick<Storage, "setItem">, url: string, since: number): void {
    writeMark(storage, RESUME_KEY, url, since);
}

// The mark is used up either way.
export function takeClaimResume(storage: Pick<Storage, "getItem" | "removeItem">, url: string, now: number): number | null {
    return takeMark(storage, RESUME_KEY, url, now)?.at ?? null;
}

// False when nothing was marked (a page naming no game, storage refused): a reload would then end the claim.
export function markButtonReload(storage: Pick<Storage, "setItem">, url: string, now: number): boolean {
    return writeMark(storage, BUTTON_RELOAD_KEY, url, now);
}

// The mark is used up either way.
export function takeButtonReload(storage: Pick<Storage, "getItem" | "removeItem">, url: string, now: number): boolean {
    return takeMark(storage, BUTTON_RELOAD_KEY, url, now) !== null;
}

function writeMark(storage: Pick<Storage, "setItem">, storageKey: string, url: string, at: number): boolean {
    const key = epicProductKey(url);
    if (!key) return false;
    try {
        storage.setItem(storageKey, JSON.stringify({ key, at } satisfies ResumeMark));
        return true;
    } catch (error: unknown) {
        console.warn("[claimer] Could not mark the claim to resume:", error);
        return false;
    }
}

function takeMark(storage: Pick<Storage, "getItem" | "removeItem">, storageKey: string, url: string, now: number): ResumeMark | null {
    try {
        const raw = storage.getItem(storageKey);
        if (raw === null) return null;
        storage.removeItem(storageKey);
        const mark = JSON.parse(raw) as Partial<ResumeMark>;
        const key = epicProductKey(url);
        const isResumable = key !== null && mark.key === key && typeof mark.at === "number" && now - mark.at <= CLAIM_RESUME_MAX_AGE_MS;
        return isResumable ? { key, at: mark.at! } : null;
    } catch {
        return null;
    }
}
