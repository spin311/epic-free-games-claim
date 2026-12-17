import { getStorageItem, setStorageItem } from "@/entrypoints/hooks/useStorage.ts";
import { describeError, scrubText } from "@/entrypoints/utils/diagnosticText.ts";

// So a problem report shows what happened, not only the last error. Background-only, in English;
// public store data only: page addresses without their query, Epic's own labels, never page text.
export const ACTIVITY_LOG_KEY = "activityLog";
export const MAX_ACTIVITY_ENTRIES = 30;
// Room for a stalled claim's checkout steps and screen.
export const MAX_ACTIVITY_TEXT = 500;

export interface ActivityEntry {
    at: string;
    text: string;
}

// Claim tabs report at the same moment, and each write reads the log first:
// queued, so none overwrites another.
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

// So an error that repeats (every alarm, every message) can't fill the log. Read from the log
// itself: Chrome stops an idle background worker within a minute, and its memory goes with it.
export const ERROR_REPEAT_MS = 60 * 60_000;
// An error logged where it was caught and then thrown on (a message's, which
// goes back to its sender) can surface again as an unhandled rejection.
const loggedErrorObjects = new WeakSet<object>();

// For background errors nothing else records (an uncaught one, a failed start-up step). Never rejects.
export function logError(where: string, error: unknown, now: Date = new Date()): Promise<void> {
    if (typeof error === "object" && error !== null) {
        if (loggedErrorObjects.has(error)) return writes;
        loggedErrorObjects.add(error);
    }
    return logActivityUnlessRecent(`error in ${where}: ${describeError(error)}`, ERROR_REPEAT_MS, now);
}

// For a line every run would repeat. Never rejects.
export function logActivityUnlessRecent(text: string, windowMs: number, now: Date = new Date()): Promise<void> {
    return append(text, now, (log, entry) =>
        log.some((logged) => logged.text === entry.text && now.getTime() - Date.parse(logged.at) < windowMs)
    );
}

export async function readActivityLog(): Promise<ActivityEntry[]> {
    const stored = await getStorageItem<unknown>(ACTIVITY_LOG_KEY);
    return Array.isArray(stored) ? stored.filter(isActivityEntry) : [];
}

// Newest first, so the oldest are what a report's budget leaves out.
export function formatActivity(entries: readonly ActivityEntry[], budget: number): string[] {
    const lines: string[] = [];
    let used = 0;
    for (const entry of [...entries].reverse()) {
        const line = `  ${entry.at} ${scrubText(entry.text, MAX_ACTIVITY_TEXT, "activity")}`;
        if (used + line.length + 1 > budget) break;
        lines.push(line);
        used += line.length + 1;
    }
    return lines;
}

// Where a tab is, for the log: host and path only. A query can carry a
// checkout's purchase token.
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
