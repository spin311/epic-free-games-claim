import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { setStorageItem } from "@/entrypoints/hooks/useStorage.ts";
import { wait } from "@/entrypoints/utils/helpers.ts";

// `null` means "no usable signal", NOT signed out: a failed read must leave the last known
// state alone instead of reporting a signed-out account.
export type LoginState = boolean | null;

export const LOGIN_STATE_KEYS: Record<Platforms, string> = {
    [Platforms.Epic]: "epicLoggedIn",
    [Platforms.Steam]: "steamLoggedIn",
    [Platforms.Fab]: "fabLoggedIn",
    [Platforms.GOG]: "gogLoggedIn",
    [Platforms.IndieGala]: "indieGalaLoggedIn",
    [Platforms.PrimeGaming]: "primeGamingLoggedIn",
};

// A signed-in account without Prime can't claim, so it must not read as a plain "Logged in".
// Unset means not known yet.
export const PRIME_MEMBERSHIP_KEY = "primeGamingHasPrime";

export async function recordPrimeMembership(hasPrime: boolean): Promise<void> {
    await setStorageItem(PRIME_MEMBERSHIP_KEY, hasPrime);
}

const POLL_INTERVAL_MS = 250;
const DETECT_TIMEOUT_MS = 5_000;

// Epic sets `isloggedin` on its <egs-navigation> header only once it hydrates, so the element
// alone proves nothing.
export function readEpicLoginState(doc: Document): LoginState {
    if (isEpicSitePage(doc)) return null;
    const attribute = doc.querySelector('egs-navigation')?.getAttribute('isloggedin');
    if (attribute == null) return null;
    return attribute === 'true';
}

// Epic's /site/ pages aren't store pages: a claim tab Epic sent to one read its header as signed out
// between two claims that went through (#159).
export function isEpicSitePage(doc: Document): boolean {
    return /^\/site\//.test(doc.location?.pathname ?? '');
}

// A live Document, or the node-html-parser root the service worker builds from fetched HTML.
export interface QueryRoot {
    querySelector(selector: string): QueryRoot | null;
}

// #global_actions is on every Steam store page, with #account_pulldown inside only when signed
// in, so a missing container means no rendered header (or changed markup), not signed out.
export function readSteamLoginState(doc: QueryRoot): LoginState {
    const actions = doc.querySelector('#global_actions');
    if (!actions) return null;
    return !!actions.querySelector('#account_pulldown');
}

// freebies.indiegala.com puts .header-top-notlogged in .header-top-user only when signed out.
// www.indiegala.com serves #main-menu-user as .not-logged to everyone and its script swaps in
// .logged once signed in, so only .logged counts there.
export function readIndieGalaLoginState(doc: QueryRoot): LoginState {
    const userCont = doc.querySelector('.header-top-user');
    if (userCont) return !userCont.querySelector('.header-top-notlogged');
    return doc.querySelector('#main-menu-user > .logged') ? true : null;
}

// The user dropdown renders only when signed in, a "Sign in" button only when signed out;
// neither means the page hasn't hydrated, or is as narrow as a phone: there both are in the account menu.
// Luna translates the label but not data-a-target.
export function readPrimeGamingLoginState(doc: Document): LoginState {
    if (doc.querySelector('[data-a-target="user-dropdown-first-name-text"], [data-a-target="user-dropdown__sign-out"]')) return true;
    const hasSignIn = doc.querySelector('[data-a-target="sign-in-button"], [data-a-target="user-dropdown__sign-in"]') !== null
        || Array.from(doc.querySelectorAll('button')).some(
            (btn) => (btn.textContent ?? '').trim().toLowerCase() === 'sign in'
        );
    if (hasSignIn) return false;
    return null;
}

const PRIME_ACCOUNT_MENU = '[data-a-target="amazon-dropdown-header-interactable"]';
const PRIME_HEADER_SETTLE_MS = 1_000;

// Opens Luna's account menu on a page too narrow to show the session beside it, and returns what closes it again.
export async function openPrimeAccountMenu(doc: Document = document, timeoutMs: number = DETECT_TIMEOUT_MS): Promise<() => void> {
    const stay = () => {};
    const deadline = Date.now() + timeoutMs;
    while (!doc.querySelector(PRIME_ACCOUNT_MENU)) {
        if (readPrimeGamingLoginState(doc) !== null || Date.now() >= deadline) return stay;
        await wait(POLL_INTERVAL_MS);
    }
    await wait(PRIME_HEADER_SETTLE_MS);
    if (readPrimeGamingLoginState(doc) !== null) return stay;
    const toggle = () => { doc.querySelector<HTMLElement>(PRIME_ACCOUNT_MENU)?.click(); };
    toggle();
    return toggle;
}

// No GOG: its session comes from /giveaway/status, which the GOG content script records
// itself, so detectAndRecordLoginState stays a no-op on gog.com.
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

export const EPIC_SIGN_IN_RECHECK_KEY = "epicSignInRecheckAt";
// Epic's store tokens last 8 hours, so a daily run checks each time and an hourly one twice a day.
export const EPIC_SIGN_IN_RECHECK_MS = 12 * 60 * 60_000;

// An unreadable time, or one in the future (the clock set back), counts as never checked.
export function isSignInRecheckDue(lastCheckAt: unknown, now: Date): boolean {
    const at = typeof lastCheckAt === "string" ? Date.parse(lastCheckAt) : NaN;
    if (Number.isNaN(at) || at > now.getTime()) return true;
    return now.getTime() - at >= EPIC_SIGN_IN_RECHECK_MS;
}

export async function recordLoginState(platform: Platforms, state: LoginState): Promise<void> {
    if (state === null) return;
    await setStorageItem(LOGIN_STATE_KEYS[platform], state);
}

// For a page that can't prove a sign-out (a luna.amazon.com page while the session is on the country's
// site). Never throws.
export async function recordSignInFromPage(
    platform: Platforms,
    doc: Document = document,
    timeoutMs: number = DETECT_TIMEOUT_MS
): Promise<void> {
    try {
        if ((await detectLoginState(platform, doc, timeoutMs)) === true) await recordLoginState(platform, true);
    } catch (error: unknown) {
        console.error(`[loginState] ${platform} detection failed:`, error);
    }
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

// A sign-in takes less than the recheck's 2-minute throttle, so for a while after a popup "Log in" link opens, every
// popup opening asks that store again: its "Log in" goes as soon as the sign-in counts. Only that store, and only
// until it is recorded signed in, so the other stores' lookups keep the throttle.
export const LOGIN_LINK_OPENED_KEY = "loginLinkOpened";
export const LOGIN_LINK_RECHECK_WINDOW_MS = 10 * 60_000;

export function markLoginLinkOpened(platform: Platforms, now: Date = new Date()): void {
    setStorageItem(LOGIN_LINK_OPENED_KEY, { platform, at: now.toISOString() })
        .catch((e: unknown) => console.error("Saving the Log in link's time failed:", e));
}

// A time in the future (the clock set back) or one that doesn't read counts as no link.
export function recentLoginLinkStore(stored: unknown, now: Date): Platforms | null {
    if (!stored || typeof stored !== "object") return null;
    const { platform, at } = stored as { platform?: unknown; at?: unknown };
    if (typeof at !== "string" || !Object.values(Platforms).includes(platform as Platforms)) return null;
    const elapsed = now.getTime() - Date.parse(at);
    return elapsed >= 0 && elapsed <= LOGIN_LINK_RECHECK_WINDOW_MS ? platform as Platforms : null;
}
