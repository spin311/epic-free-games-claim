// What a claim run left behind, read from the extension's storage: for the unattended claim.
export const STORES = ["epic", "fab", "steam", "gog", "indieGala", "primeGaming"];

export function runLineSince(stored, since) {
    return (stored.activityLog ?? []).find((entry) => entry.at >= since && entry.text.startsWith("run ("));
}

export function logSince(stored, since) {
    return (stored.activityLog ?? []).filter((entry) => entry.at >= since).reverse().map((entry) => entry.text);
}

export function problemsSince(stored, since) {
    return STORES.flatMap((store) => [`${store}Health`, `${store}ClaimHealth`])
        .filter((key) => {
            const { lastError, lastOkAt } = stored[key] ?? {};
            return lastError && lastError.at >= since && !(lastOkAt && lastOkAt >= lastError.at);
        })
        .map((key) => `${key}: ${stored[key].lastError.problem} (${stored[key].lastError.detail})`);
}
