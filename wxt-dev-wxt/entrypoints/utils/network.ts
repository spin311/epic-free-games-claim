import { wait } from "@/entrypoints/utils/helpers.ts";

// Delays between attempts, short in total: a check can run right after browser start, before the
// network is up, and an MV3 worker stops after ~30s without extension activity.
export const RETRY_DELAYS_MS = [2_000, 5_000, 10_000];

// No answer at all (offline, DNS, reset) even after retries. Kept apart from a store's real answer
// so health says "can't reach" rather than "changed".
export class NetworkError extends Error {
    constructor(message: string, options?: { cause?: unknown }) {
        super(message, options);
        this.name = "NetworkError";
    }
}

// The store answered in a shape the extension doesn't recognise (a page or API change).
export class StoreChangedError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "StoreChangedError";
    }
}

// Signed out proves the store is reachable; it is not a health problem.
export class SignedOutError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "SignedOutError";
    }
}

// Overloaded or failing: retry. Any other status is the store's real answer.
function isRetryableStatus(status: number): boolean {
    return status === 429 || status >= 500;
}

export async function fetchWithRetry(
    input: RequestInfo | URL,
    init?: RequestInit,
    delays: readonly number[] = RETRY_DELAYS_MS,
    waitFn: (ms: number) => Promise<void> = wait,
): Promise<Response> {
    // A caller's time limit can run out mid-retry, and its timeout error hides why the retries were needed.
    let lastFailure: string | null = null;
    for (let attempt = 0; ; attempt++) {
        try {
            const response = await fetch(input, init);
            if (!isRetryableStatus(response.status) || attempt >= delays.length) return response;
            // Unread, it would hold its connection until garbage collection.
            await response.body?.cancel().catch(() => undefined);
            lastFailure = `${describeUrl(input)} answered ${response.status}`;
        } catch (error: unknown) {
            // Retrying with the same, already aborted signal would only fail again.
            if (init?.signal?.aborted) throw stoppedByCaller(error, lastFailure);
            if (attempt >= delays.length) throw new NetworkError(messageOf(error), { cause: error });
            lastFailure = messageOf(error);
        }
        await waitFn(delays[attempt]);
        if (init?.signal?.aborted) throw stoppedByCaller(init.signal.reason, lastFailure);
    }
}

function stoppedByCaller(abortError: unknown, lastFailure: string | null): NetworkError {
    // Nothing failed before: the store never answered in time, so the timeout is the whole story.
    const message = lastFailure ? `${lastFailure} (retried until the time limit)` : messageOf(abortError);
    return new NetworkError(message, { cause: abortError });
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

// Host and path only: a query string can be long and say little.
function describeUrl(input: RequestInfo | URL): string {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    try {
        const url = new URL(href);
        return `${url.host}${url.pathname}`;
    } catch {
        return href;
    }
}

// 429/5xx: the store is struggling (reported like an unreachable one); any other status: it changed.
export function assertStoreOk(response: Response, what: string): Response {
    if (response.ok) return response;
    const message = `${what} answered ${response.status}`;
    throw isRetryableStatus(response.status) ? new NetworkError(message) : new StoreChangedError(message);
}
