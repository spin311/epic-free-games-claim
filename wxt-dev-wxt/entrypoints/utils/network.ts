import { wait } from "@/entrypoints/utils/helpers.ts";
import type { HealthDetailKey } from "@/entrypoints/utils/health.ts";

// Kept short in total: a check can run right after browser start, before the network is up,
// and an MV3 service worker is shut down after ~30 s without extension activity.
export const RETRY_DELAYS_MS = [2_000, 5_000, 10_000];
const PROXY_LOGIN_REQUIRED = 407;

// No answer even after the retries. Kept apart from a store's real answer so the health
// status can say "can't reach the store" rather than "the store changed".
export class NetworkError extends Error {
    constructor(message: string, options?: { cause?: unknown }) {
        super(message, options);
        this.name = "NetworkError";
    }
}

// A 403: a rate limit or bot check refusing the worker for now (#166, #168). Reported like an unreachable
// store, but a tab, with the user's session in a real browser, may still get through.
export class StoreRefusedError extends NetworkError {
    constructor(message: string) {
        super(message);
        this.name = "StoreRefusedError";
    }
}

// The store answered in a shape the extension doesn't recognise: it needs an update.
export class StoreChangedError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "StoreChangedError";
    }
}

// A check only the user can pass (Cloudflare's, still up in a real tab): neither a change nor an outage.
export class StoreNeedsUserError extends Error {
    constructor(message: string, readonly detailKey: HealthDetailKey) {
        super(message);
        this.name = "StoreNeedsUserError";
    }
}

// The store said the account is signed out: proof it's reachable, and not a
// health problem (the popup's login status already shows it).
export class SignedOutError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "SignedOutError";
    }
}

// Overloaded or failing: worth another try. Anything else (200, 401, 404,
// ...) is the store's real answer and goes straight back to the caller.
function isRetryableStatus(status: number): boolean {
    return status === 429 || status >= 500;
}

// Matches fetch's signature, so it can stand in wherever a `fetchImpl` is accepted.
export async function fetchWithRetry(
    input: RequestInfo | URL,
    init?: RequestInit,
    delays: readonly number[] = RETRY_DELAYS_MS,
    waitFn: (ms: number) => Promise<void> = wait,
): Promise<Response> {
    // A caller's time limit can run out mid-retry, and its timeout error says nothing
    // about why the retries were needed.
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
    // Nothing failed before: the timeout is the whole story.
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

// After the retries, 429/5xx means the store is struggling, 403 that it refuses the worker for now and 407 that
// a proxy on the user's side wants its login (#381): all are reported like an unreachable store. Any other
// non-OK answer means it changed.
export function assertStoreOk(response: Response, what: string): Response {
    if (response.ok) return response;
    const message = `${what} answered ${response.status}`;
    if (response.status === 403) throw new StoreRefusedError(message);
    if (response.status === PROXY_LOGIN_REQUIRED || isRetryableStatus(response.status)) throw new NetworkError(message);
    throw new StoreChangedError(message);
}
