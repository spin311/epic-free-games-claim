import { EpicPageState, EpicUserCheck, isEpicPageSettled, isEpicUserCheck } from "@/entrypoints/utils/epicPageState.ts";

// How an Epic claim tab gets to the point of clicking "Get" (see
// epic.content.ts), apart from the page so it can be tested: wait for the
// page to show something to act on, hand a gate or security check to the
// user, and read the page once more just before the click.

export interface ClaimStartDeps {
    read: () => EpicPageState;
    wait: (ms: number) => Promise<void>;
    now: () => number;
    // Brings the check to the user and resolves with what the page shows
    // once they're past it, or when the wait for them is over.
    waitForUser: (check: EpicUserCheck) => Promise<EpicPageState>;
}

export interface ClaimStartTimeouts {
    // For the page to show anything to act on.
    pageMs: number;
    // For a page that says it's still loading ("Loading", a gate's spinner).
    loadingMs: number;
}

const POLL_MS = 500;
const CLICK_DELAY_MIN_MS = 100;
const CLICK_DELAY_MAX_MS = 500;

// "get" (click it), "owned", "signedOut" (nothing to claim with), or whatever
// the page showed when the time ran out.
export async function waitForClaimablePage(deps: ClaimStartDeps, timeouts: ClaimStartTimeouts): Promise<EpicPageState> {
    let page = await waitForSettledPage(deps, timeouts);
    if (isEpicUserCheck(page)) page = await deps.waitForUser(page);
    if (page.kind !== "get") return page;
    // Not clicked at once, as a person wouldn't; and read again right before
    // the click: a gate can render after "Get" did, and a click behind it
    // does nothing.
    await deps.wait(CLICK_DELAY_MIN_MS + Math.floor(Math.random() * (CLICK_DELAY_MAX_MS - CLICK_DELAY_MIN_MS)));
    const latest = deps.read();
    if (isEpicPageSettled(latest) && !isEpicUserCheck(latest)) return latest;
    if (isEpicUserCheck(latest)) return deps.waitForUser(latest);
    return latest.kind === "get" ? latest : page;
}

// A user check can finish by revealing an offer that cannot be claimed too.
// Return that settled outcome immediately instead of waiting out the gate timer.
export async function waitForEpicUserCheck(
    deps: Pick<ClaimStartDeps, "read" | "wait" | "now">,
    check: EpicUserCheck,
    deadline: number,
): Promise<EpicPageState> {
    let state: EpicPageState = check;
    while (deps.now() < deadline) {
        await deps.wait(1000);
        state = deps.read();
        if (isEpicPageSettled(state) && !isEpicUserCheck(state)) return state;
    }
    return state;
}

// The page once it shows something the claim acts on (see
// isEpicPageSettled), or whatever it shows when the time is up.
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
