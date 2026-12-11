import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { setStorageItem } from "@/entrypoints/hooks/useStorage.ts";
import { wait } from "@/entrypoints/utils/helpers.ts";

// `null` means "no usable signal", NOT "logged out": a failed read must leave the last known
// state alone instead of reporting a signed-out account.
export type LoginState = boolean | null;

export const LOGIN_STATE_KEYS: Record<Platforms, string> = {
    [Platforms.Epic]: "epicLoggedIn",
    [Platforms.Steam]: "steamLoggedIn",
    [Platforms.GOG]: "gogLoggedIn",
    [Platforms.IndieGala]: "indieGalaLoggedIn",
    [Platforms.PrimeGaming]: "primeGamingLoggedIn",
};

// Prime Gaming only: a signed-in account without Prime can't claim, so it must not read as a
// plain "Logged in". Unset means not known yet.
export const PRIME_MEMBERSHIP_KEY = "primeGamingHasPrime";

export async function recordPrimeMembership(hasPrime: boolean): Promise<void> {
    await setStorageItem(PRIME_MEMBERSHIP_KEY, hasPrime);
}

const POLL_INTERVAL_MS = 250;
const DETECT_TIMEOUT_MS = 5_000;

// Epic sets `isloggedin` only once its <egs-navigation> component hydrates, so the element
// alone proves nothing.
export function readEpicLoginState(doc: Document): LoginState {
    const attribute = doc.querySelector('egs-navigation')?.getAttribute('isloggedin');
    if (attribute == null) return null;
    return attribute === 'true';
}

export interface QueryRoot {
    querySelector(selector: string): QueryRoot | null;
}

// #account_pulldown sits inside #global_actions only when signed in. A missing container means
// the header isn't rendered yet, not a signed-out user.
export function readSteamLoginState(doc: QueryRoot): LoginState {
    const actions = doc.querySelector('#global_actions');
    if (!actions) return null;
    return !!actions.querySelector('#account_pulldown');
}

// freebies.indiegala.com wraps .header-top-notlogged in .header-top-user only when signed out.
// www.indiegala.com serves .not-logged to everyone until its script swaps in .logged, so only
// .logged counts there.
export function readIndieGalaLoginState(doc: QueryRoot): LoginState {
    const userCont = doc.querySelector('.header-top-user');
    if (userCont) return !userCont.querySelector('.header-top-notlogged');
    return doc.querySelector('#main-menu-user > .logged') ? true : null;
}

// The user dropdown renders only once signed in; a "Sign in" button only when signed out. Neither
// means the page hasn't hydrated. Luna translates the button's label but not its data-a-target.
export function readPrimeGamingLoginState(doc: Document): LoginState {
    if (doc.querySelector('[data-a-target="user-dropdown-first-name-text"]')) return true;
    const hasSignIn = doc.querySelector('[data-a-target="sign-in-button"]') !== null
        || Array.from(doc.querySelectorAll('button')).some(
            (btn) => (btn.textContent ?? '').trim().toLowerCase() === 'sign in'
        );
    if (hasSignIn) return false;
    return null;
}

// GOG is absent: its session is proven by /giveaway/status answering 401, which its content
// script records directly. Null here keeps GOG from falling through to Steam's selectors.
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

// Both signals depend on rendering we don't control, so poll briefly.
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
    await setStorageItem(LOGIN_STATE_KEYS[platform], state);
}

// Detection must never delay or fail a claim, so errors are logged and swallowed.
export async function detectAndRecordLoginState(
    platform: Platforms,
    doc: Document = document
): Promise<LoginState> {
    try {
        const state = await detectLoginState(platform, doc);
        await recordLoginState(platform, state);
        return state;
    } catch (error: unknown) {
        console.error(`[loginState] ${platform} detection failed:`, error);
        return null;
    }
}
