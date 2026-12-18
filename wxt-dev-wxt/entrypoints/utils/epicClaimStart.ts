import { EpicPageState, EpicUserCheck, isEpicPageSettled, isEpicUserCheck } from "@/entrypoints/utils/epicPageState.ts";

export interface ClaimStartDeps {
    read: () => EpicPageState;
    wait: (ms: number) => Promise<void>;
    now: () => number;
    // Resolves with what the page shows once the user is past the check, or when the wait is over.
    waitForUser: (check: EpicUserCheck) => Promise<EpicPageState>;
}

export interface ClaimStartTimeouts {
    pageMs: number;
    // For a page that says it's still loading ("Loading", a gate's spinner).
    loadingMs: number;
}

const POLL_MS = 500;
const CLICK_DELAY_MIN_MS = 100;
const CLICK_DELAY_MAX_MS = 500;

export async function waitForClaimablePage(deps: ClaimStartDeps, timeouts: ClaimStartTimeouts): Promise<EpicPageState> {
    let page = await waitForSettledPage(deps, timeouts);
    if (isEpicUserCheck(page)) page = await deps.waitForUser(page);
    if (page.kind !== "get") return page;
    // Not clicked at once, as a person wouldn't, and read again just before: a gate can render after
    // "Get" did, and a click behind it does nothing.
    await deps.wait(CLICK_DELAY_MIN_MS + Math.floor(Math.random() * (CLICK_DELAY_MAX_MS - CLICK_DELAY_MIN_MS)));
    const latest = deps.read();
    if (latest.kind === "signedOut" || latest.kind === "unavailable" || latest.kind === "pageError") return latest;
    if (isEpicUserCheck(latest)) return deps.waitForUser(latest);
    return latest.kind === "get" ? latest : page;
}

async function waitForSettledPage(deps: ClaimStartDeps, timeouts: ClaimStartTimeouts): Promise<EpicPageState> {
    const start = deps.now();
    for (;;) {
        const state = deps.read();
        if (isEpicPageSettled(state)) return state;
        const limit = state.kind === "loading" ? timeouts.loadingMs : timeouts.pageMs;
        if (deps.now() - start >= limit) return state;
        await deps.wait(POLL_MS);
    }
}
