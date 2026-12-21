// Each time a recorded Epic sign-in turned into a sign-out (#430, #444: Epic signed out at every
// browser start). Two within the window mean the session doesn't last, so the popup explains why.
export const EPIC_SIGN_OUTS_KEY = "epicSignOuts";
export const EPIC_SIGN_OUT_WINDOW_MS = 14 * 24 * 60 * 60_000;
export const EPIC_SIGN_IN_FAQ_URL = "https://svitspindler.com/free-game-claimer#epic-sign-in";
const REPEATED_SIGN_OUTS = 2;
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

export function keepsSigningOut(stored: unknown, now: Date): boolean {
    return recentSignOuts(stored, now) >= REPEATED_SIGN_OUTS;
}
