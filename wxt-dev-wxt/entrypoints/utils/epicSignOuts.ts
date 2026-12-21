// Each time a recorded Epic sign-in turned into a sign-out (#430, #444: Epic signed out at every
// browser start). Sign-outs on two days within the window mean the session doesn't last, so the popup explains why.
export const EPIC_SIGN_OUTS_KEY = "epicSignOuts";
export const EPIC_SIGN_OUT_WINDOW_MS = 14 * 24 * 60 * 60_000;
export const EPIC_SIGN_IN_FAQ_URL = "https://svitspindler.com/free-game-claimer#epic-sign-in";
const REPEATED_SIGN_OUT_DAYS = 2;
const MAX_KEPT = 10;

function signOutTimes(value: unknown, now: Date): number[] {
    if (!Array.isArray(value)) return [];
    const from = now.getTime() - EPIC_SIGN_OUT_WINDOW_MS;
    return value
        .map((entry) => (typeof entry === "string" ? Date.parse(entry) : NaN))
        .filter((at) => !Number.isNaN(at) && at > from && at <= now.getTime());
}

export function withSignOut(stored: unknown, now: Date): string[] {
    const kept = signOutTimes(stored, now).map((at) => new Date(at).toISOString());
    return [...kept, now.toISOString()].slice(-MAX_KEPT);
}

export function recentSignOuts(stored: unknown, now: Date): number {
    return signOutTimes(stored, now).length;
}

// Days in UTC, as the stored times are.
export function keepsSigningOut(stored: unknown, now: Date): boolean {
    const days = new Set(signOutTimes(stored, now).map((at) => new Date(at).toISOString().slice(0, 10)));
    return days.size >= REPEATED_SIGN_OUT_DAYS;
}
