import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { getStorageItem, setStorageItem, setStorageItems } from "@/entrypoints/hooks/useStorage.ts";
import { wait } from "@/entrypoints/utils/helpers.ts";
import { isLunaRegionalHost } from "@/entrypoints/utils/optionalAccess.ts";
import { PRIME_REGIONAL_HOST_KEY } from "@/entrypoints/utils/primeGamingApi.ts";

// `null` means "the page gave us no usable signal" — it is NOT "logged out".
// Keeping the two apart is the whole point of this module: a failed read must
// leave the last known state alone instead of falsely reporting a signed-out
// account (and the popup shows no badge at all until something is known).
export type LoginState = boolean | null;

export const LOGIN_STATE_KEYS: Record<Platforms, string> = {
    [Platforms.Epic]: "epicLoggedIn",
    [Platforms.Steam]: "steamLoggedIn",
    [Platforms.GOG]: "gogLoggedIn",
    [Platforms.IndieGala]: "indieGalaLoggedIn",
    [Platforms.PrimeGaming]: "primeGamingLoggedIn",
};

// Prime Gaming only: signed in isn't enough to claim anything — a signed-in
// account without Prime can't, and must not read as a plain "Logged in" in
// the popup as if all were fine. Unset means not known yet.
export const PRIME_MEMBERSHIP_KEY = "primeGamingHasPrime";

export async function recordPrimeMembership(hasPrime: boolean): Promise<void> {
    await setStorageItem(PRIME_MEMBERSHIP_KEY, hasPrime);
}

const POLL_INTERVAL_MS = 250;
const DETECT_TIMEOUT_MS = 5_000;

// Epic renders its header as an <egs-navigation> web component and only sets
// `isloggedin` once that component hydrates, so the element's presence alone
// proves nothing — the attribute has to exist before we can read a state.
export function readEpicLoginState(doc: Document): LoginState {
    const attribute = doc.querySelector('egs-navigation')?.getAttribute('isloggedin');
    if (attribute == null) return null;
    return attribute === 'true';
}

// What readSteamLoginState needs from its input: a live Document, or the
// node-html-parser root the service worker builds from fetched HTML.
export interface QueryRoot {
    querySelector(selector: string): QueryRoot | null;
}

// Steam's header is server-rendered: #global_actions is on every store page,
// and #account_pulldown sits inside it only for a signed-in session. So a
// missing container means we aren't looking at a rendered store header yet
// (or the markup changed) rather than a signed-out user.
export function readSteamLoginState(doc: QueryRoot): LoginState {
    const actions = doc.querySelector('#global_actions');
    if (!actions) return null;
    return !!actions.querySelector('#account_pulldown');
}

// Two hosts, two headers (both confirmed live, Nov 2026):
// - freebies.indiegala.com serves .header-top-user on every page, wrapping a
//   .header-top-notlogged child only when signed out.
// - www.indiegala.com serves #main-menu-user as .not-logged to everyone; the
//   site's own script swaps in .logged once it learns the visitor is signed
//   in. So .not-logged there proves nothing, and only .logged counts.
export function readIndieGalaLoginState(doc: QueryRoot): LoginState {
    const userCont = doc.querySelector('.header-top-user');
    if (userCont) return !userCont.querySelector('.header-top-notlogged');
    return doc.querySelector('#main-menu-user > .logged') ? true : null;
}

// Confirmed live by vogler/free-games-claimer's prime-gaming.js: the user
// dropdown only renders once signed in; a "Sign in" button renders only when
// signed out. Neither present yet means the page hasn't hydrated.
// Confirmed live (Nov 2026): Luna translates the button's label but not its
// data-a-target; the English label is only a fallback.
export function readPrimeGamingLoginState(doc: Document): LoginState {
    if (doc.querySelector('[data-a-target="user-dropdown-first-name-text"]')) return true;
    const hasSignIn = doc.querySelector('[data-a-target="sign-in-button"]') !== null
        || Array.from(doc.querySelectorAll('button')).some(
            (btn) => (btn.textContent ?? '').trim().toLowerCase() === 'sign in'
        );
    if (hasSignIn) return false;
    return null;
}

// GOG is deliberately absent: its session is proven by /giveaway/status
// answering 401 or not, so the GOG content script calls recordLoginState
// directly instead of reading the DOM. Returning null here keeps
// detectAndRecordLoginState a no-op for GOG rather than silently applying
// Steam's selectors to a gog.com page.
export function readLoginState(platform: Platforms, doc: Document): LoginState {
    switch (platform) {
        case Platforms.Epic:
            return readEpicLoginState(doc);
        case Platforms.Steam:
            return readSteamLoginState(doc);
        case Platforms.IndieGala:
            return readIndieGalaLoginState(doc);
        case Platforms.PrimeGaming:
            return readPrimeGamingLoginState(doc);
        default:
            return null;
    }
}

// Both signals depend on rendering we don't control, so poll briefly rather
// than taking a single post-DOMContentLoaded snapshot.
export async function detectLoginState(
    platform: Platforms,
    doc: Document = document,
    timeoutMs: number = DETECT_TIMEOUT_MS
): Promise<LoginState> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const state = readLoginState(platform, doc);
        if (state !== null) return state;
        if (Date.now() >= deadline) return null;
        await wait(POLL_INTERVAL_MS);
    }
}

export async function recordLoginState(platform: Platforms, state: LoginState): Promise<void> {
    if (state === null) return;
    const key = LOGIN_STATE_KEYS[platform];
    if (platform === Platforms.PrimeGaming && state === false) {
        // The next sign-in may be a different account.
        await setStorageItems({ [key]: false, [PRIME_MEMBERSHIP_KEY]: null });
        return;
    }
    await setStorageItem(key, state);
}

// Fire-and-forget from the content scripts: detection must never delay or fail
// a claim, so errors are logged and swallowed rather than propagated.
export async function detectAndRecordLoginState(
    platform: Platforms,
    doc: Document = document
): Promise<LoginState> {
    try {
        const state = await detectLoginState(platform, doc);
        if (platform === Platforms.PrimeGaming && state === false) {
            const regionalHost = await getStorageItem<string>(PRIME_REGIONAL_HOST_KEY);
            // A different Luna site cannot see the regional site's session.
            if (isLunaRegionalHost(regionalHost) && doc.location?.hostname !== regionalHost) return state;
        }
        await recordLoginState(platform, state);
        return state;
    } catch (error: unknown) {
        console.error(`[loginState] ${platform} detection failed:`, error);
        return null;
    }
}
