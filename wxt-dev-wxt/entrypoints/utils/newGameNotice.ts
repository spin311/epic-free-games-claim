import { FreeGame } from "@/entrypoints/types/freeGame.ts";
import { withoutEnded } from "@/entrypoints/utils/gameDates.ts";
import { gameKey, SEEN_GAMES_LIMIT } from "@/entrypoints/utils/newGames.ts";
import { AccessRequestOutcome, PENDING_ACCESS_REQUEST_TTL_MS } from "@/entrypoints/utils/optionalAccess.ts";

// A desktop notice when a check lists a game no notice named before. Effective only with the
// browser's optional "notifications" permission, which the popup asks for when the switch goes on.
export const NOTIFY_NEW_GAMES_KEY = "notifyNewGames";
export const NOTIFICATIONS_PERMISSION = "notifications" as const;
// Kept only while notices are on, so switching them on never names the games listed meanwhile.
export const NOTIFIED_GAMES_KEY = "notifiedGames";
export const PENDING_NOTIFICATIONS_REQUEST_KEY = "pendingNotificationsRequest";
export const NOTICE_LINES = 5;

export type PendingNotificationsRequest = { requestedAt: string };

type NotificationPermissions = {
    request(permissions: { permissions: Array<typeof NOTIFICATIONS_PERMISSION> }): Promise<boolean>;
};

// Claimed games count: a game the run just claimed is news too.
export function noticeableGames(
    games: readonly FreeGame[],
    isSkipped: (game: FreeGame) => boolean,
    now: Date = new Date()
): FreeGame[] {
    return withoutEnded(games, now).filter((game) => !game.future && game.unavailable !== true && !isSkipped(game));
}

export function gamesToNotify(games: readonly FreeGame[], notified: unknown): FreeGame[] {
    if (!Array.isArray(notified)) return [];
    const known = new Set(notified);
    const byKey = new Map(games.map((game) => [gameKey(game), game]));
    return [...byKey].filter(([key]) => !known.has(key)).map(([, game]) => game);
}

// Games are never dropped for leaving the list: "Claim now" empties the lists while it runs.
export function nextNotifiedRecord(notified: unknown, games: readonly FreeGame[]): string[] {
    const known = Array.isArray(notified) ? notified.filter((key): key is string => typeof key === "string") : [];
    const added = [...new Set(games.map(gameKey))].filter((key) => !known.includes(key));
    return [...known, ...added].slice(-SEEN_GAMES_LIMIT);
}

// The notice's title gives the count, so the lines need no "and 3 more".
export function noticeMessage(games: readonly FreeGame[]): string {
    return games.slice(0, NOTICE_LINES).map((game) => `${game.title} (${game.platform})`).join("\n");
}

// Call it synchronously, first thing, in the change handler: Firefox prompts only inside the
// gesture, and may close the popup on its prompt, so the background finishes a remembered request.
// The flag goes on only once granted.
export function toggleNotifications(
    checked: boolean,
    setFlag: (value: boolean) => void,
    permissions: NotificationPermissions,
    rememberRequest: (request: PendingNotificationsRequest | null) => void,
    granted: boolean | null
): Promise<AccessRequestOutcome> {
    if (!checked) {
        setFlag(false);
        return Promise.resolve("off");
    }
    if (granted === null) return Promise.resolve("notReady");
    if (granted) {
        setFlag(true);
        return Promise.resolve("granted");
    }

    let request: Promise<boolean>;
    try {
        request = permissions.request({ permissions: [NOTIFICATIONS_PERMISSION] });
    } catch (e) {
        request = Promise.reject(e);
    }
    rememberRequest({ requestedAt: new Date().toISOString() });
    return request.then(
        (isGranted): AccessRequestOutcome => {
            if (isGranted) setFlag(true);
            rememberRequest(null);
            return isGranted ? "granted" : "denied";
        },
        (e): AccessRequestOutcome => {
            console.error("Requesting the notifications permission failed:", e);
            rememberRequest(null);
            return "failed";
        }
    );
}

export function notificationsRequestToComplete(
    pending: unknown,
    isGranted: boolean,
    now: Date,
    ttlMs = PENDING_ACCESS_REQUEST_TTL_MS
): boolean {
    if (!isGranted || typeof pending !== "object" || pending === null) return false;
    const { requestedAt } = pending as Record<string, unknown>;
    if (typeof requestedAt !== "string") return false;
    const ageMs = now.getTime() - new Date(requestedAt).getTime();
    return ageMs >= 0 && ageMs <= ttlMs;
}
