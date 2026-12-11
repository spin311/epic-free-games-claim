import { getStorageItem, setStorageItem } from "@/entrypoints/hooks/useStorage.ts";
import { describeError } from "@/entrypoints/utils/diagnosticText.ts";

// A short record of what the extension did lately, so a problem report shows what happened rather
// than only the last error. Written by the background only; English. Public store data only: page
// addresses without their query, Epic's own labels, error messages, never page text.
export const ACTIVITY_LOG_KEY = "activityLog";
export const MAX_ACTIVITY_ENTRIES = 30;
export const MAX_ACTIVITY_TEXT = 500;

export interface ActivityEntry {
    at: string;
    text: string;
}

// Claim tabs report at the same moment and each write reads the log first: writes are queued so none
// overwrites another.
let writes: Promise<void> = Promise.resolve();

// Never rejects: a lost entry must not break what it describes.
export function logActivity(text: string, now: Date = new Date()): Promise<void> {
    return append(text, now, () => false);
}

function append(text: string, now: Date, isRepeat: (log: ActivityEntry[], entry: ActivityEntry) => boolean): Promise<void> {
    const entry: ActivityEntry = { at: now.toISOString(), text: oneLine(text) };
    writes = writes
        .then(async () => {
            const log = await readActivityLog();
            if (isRepeat(log, entry)) return;
            await setStorageItem(ACTIVITY_LOG_KEY, [...log, entry].slice(-MAX_ACTIVITY_ENTRIES));
        })
        .catch((error: unknown) => console.warn("Could not log activity:", error));
    return writes;
}

// The same error from the same place is logged again only after this long, so a repeating one can't
// fill the log. Read from the log itself: Chrome stops an idle background worker within a minute and
// its memory goes with it.
export const ERROR_REPEAT_MS = 60 * 60_000;
// An error logged where it was caught and then thrown on (a message's, which
// goes back to its sender) can surface again as an unhandled rejection.
const loggedErrorObjects = new WeakSet<object>();

// A background error nothing else records, with where it happened. Never rejects.
export function logError(where: string, error: unknown, now: Date = new Date()): Promise<void> {
    if (typeof error === "object" && error !== null) {
        if (loggedErrorObjects.has(error)) return writes;
        loggedErrorObjects.add(error);
    }
    return append(`error in ${where}: ${describeError(error)}`, now, (log, entry) =>
        log.some((logged) => logged.text === entry.text && now.getTime() - Date.parse(logged.at) < ERROR_REPEAT_MS)
    );
}

export async function readActivityLog(): Promise<ActivityEntry[]> {
    const stored = await getStorageItem<unknown>(ACTIVITY_LOG_KEY);
    return Array.isArray(stored) ? stored.filter(isActivityEntry) : [];
}

// Newest first, as many lines as fit in `budget` characters, so a report leaves out the oldest.
export function formatActivity(entries: readonly ActivityEntry[], budget: number): string[] {
    const lines: string[] = [];
    let used = 0;
    for (const entry of [...entries].reverse()) {
        const line = `  ${entry.at} ${entry.text}`;
        if (used + line.length + 1 > budget) break;
        lines.push(line);
        used += line.length + 1;
    }
    return lines;
}

// Where a tab is, for the log: host and path only, since a query can carry a checkout's purchase
// token.
export function pageAddress(url: string | undefined): string {
    try {
        const parsed = new URL(url ?? "");
        return `${parsed.host}${parsed.pathname}`;
    } catch {
        return "unknown page";
    }
}

function isActivityEntry(value: unknown): value is ActivityEntry {
    const entry = value as Partial<ActivityEntry> | null;
    return typeof entry?.at === "string" && typeof entry.text === "string";
}

function oneLine(text: string): string {
    const plain = text.replace(/\s+/g, " ").trim();
    return plain.length > MAX_ACTIVITY_TEXT ? `${plain.slice(0, MAX_ACTIVITY_TEXT - 1)}…` : plain;
}
