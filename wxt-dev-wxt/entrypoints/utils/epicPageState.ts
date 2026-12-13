import { findEpicGetButton, isEpicGameOwned } from "@/entrypoints/utils/helpers.ts";
import { scrubText } from "@/entrypoints/utils/diagnosticText.ts";
import { isEpicSitePage, readEpicLoginState } from "@/entrypoints/utils/loginState.ts";

// What an Epic claim tab is looking at, read from its markup (verified on
// Epic's live pages and in its store bundle, Nov 30 2026; issue #54):
// - "get" / "owned": the buy button, ready to claim or saying "In Library"
// - "signedOut": the store's header says no one is signed in. "Get" then only
//   leads to Epic's sign-in page, which ends the claim, and the date-of-birth
//   gate is Epic's signed-out one (its pdp-main bundle, Dec 4 2026: signed
//   in, it asks the account's age controls instead). Nothing to claim here.
// - "gate": one of Epic's full-screen content gates (date of birth, age
//   verification, parental PIN, region, ...) over an inert page. Only the
//   user can pass it, so the claim waits for them as it does for a captcha.
// - "unavailable": the region gate ("This content is currently unavailable in
//   your platform or region.", #103, #106), which no one can pass from this
//   account, so the claim ends without the user.
// - "notFound": a /site/ page instead of the product (isEpicSitePage). Nothing
//   to claim there now, but one such page proves little (#159), so the game is
//   tried again tomorrow.
// - "securityCheck": Cloudflare's "Just a moment..." page instead of the
//   store. Also the user's to pass; the page reloads once they have.
// - "loading": still deciding (a gate's spinner, a "Loading" buy button)
// - "otherButton": a buy button with another label ("Unavailable", ...)
// - "unknown": no buy button at all
export type EpicPageState =
    | { kind: "get"; button: HTMLButtonElement }
    | { kind: "owned" }
    | { kind: "signedOut" }
    | { kind: "gate"; heading: string }
    | { kind: "unavailable" }
    | { kind: "notFound" }
    | { kind: "securityCheck" }
    | { kind: "loading" }
    | { kind: "otherButton"; label: string }
    | { kind: "unknown" };

export type EpicUserCheck = Extract<EpicPageState, { kind: "gate" | "securityCheck" }>;

const BUY_BUTTON_SELECTOR = 'button[class*="_sidebarBuyButton_"], [data-testid="purchase-cta-button"]';
const CONTENT_GATE_SELECTOR = 'section[data-testid="content-gate"]';
const GATE_LOADING_SELECTOR = '[data-testid="content-gate-loading"]';
// Not Cloudflare's /cdn-cgi/challenge-platform/ scripts: it injects those
// into ordinary pages too.
const SECURITY_CHECK_SELECTOR = ".cf_challenge_container, #challenge-form, #challenge-running";
const SECURITY_CHECK_TITLE = /^just a moment/i;
// Claim tabs open Epic's pages in English (withEpicEnglishLocale).
const REGION_GATE_TEXT = /unavailable in your (?:platform or )?region/i;
const MAX_TEXT_LENGTH = 80;
const MIN_HEADING_LENGTH = 12;

export function readEpicPage(doc: Document): EpicPageState {
    if (isSecurityCheck(doc)) return { kind: "securityCheck" };
    if (isEpicSitePage(doc)) return { kind: "notFound" };
    if (readEpicLoginState(doc) === false) return { kind: "signedOut" };
    return readEpicPageContent(doc);
}

// What the page shows, signed in or not: the canary, signed out, says so
// when "Get" is missing.
export function readEpicPageContent(doc: Document): EpicPageState {
    if (isSecurityCheck(doc)) return { kind: "securityCheck" };
    const gate = doc.querySelector<HTMLElement>(CONTENT_GATE_SELECTOR);
    if (gate) return isRegionGate(gate) ? { kind: "unavailable" } : { kind: "gate", heading: gateHeading(gate) };
    if (doc.querySelector(GATE_LOADING_SELECTOR)) return { kind: "loading" };
    const button = findEpicGetButton(doc);
    if (button) return { kind: "get", button };
    if (isEpicGameOwned(doc)) return { kind: "owned" };
    const label = buyButtonLabel(doc);
    if (label === null) return { kind: "unknown" };
    return label.toLowerCase() === "loading" ? { kind: "loading" } : { kind: "otherButton", label };
}

// Whether waiting longer could change nothing the claim acts on: "Get" and
// "In Library" are acted on, a signed-out store or the region gate ends the
// claim, a gate or a check goes to the user. Another
// label or no button may still be the page loading, so it's waited out.
export function isEpicPageSettled(state: EpicPageState): boolean {
    return state.kind === "get" || state.kind === "owned" || state.kind === "signedOut" || state.kind === "unavailable"
        || state.kind === "notFound" || isEpicUserCheck(state);
}

export function isEpicUserCheck(state: EpicPageState): state is EpicUserCheck {
    return state.kind === "gate" || state.kind === "securityCheck";
}

// For a problem report (English, like the rest of the diagnostics): what the
// page showed, from Epic's own labels and the page's title and path only.
// Never the page's body text (Cloudflare's shows the user's IP address) or
// its query (a checkout's purchase token).
export function describeEpicPage(state: EpicPageState, doc: Document): string {
    switch (state.kind) {
        case "get":
            return '"Get" button';
        case "owned":
            return '"In Library"';
        case "signedOut":
            return "signed out of the store";
        case "gate":
            return `Epic gate "${state.heading}"`;
        case "unavailable":
            return "not available in this region or platform";
        case "notFound":
            return `no product page, at ${pageAddress(doc)}`;
        case "securityCheck":
            return "Cloudflare security check";
        case "loading":
            return "still loading";
        case "otherButton":
            return `buy button "${state.label}"`;
        case "unknown":
            return `no buy button; page "${clean(doc.title)}" at ${pageAddress(doc)}`;
    }
}

function isSecurityCheck(doc: Document): boolean {
    return SECURITY_CHECK_TITLE.test(doc.title.trim()) || doc.querySelector(SECURITY_CHECK_SELECTOR) !== null;
}

// Its message can be the gate's label as well as its text.
function isRegionGate(gate: HTMLElement): boolean {
    return REGION_GATE_TEXT.test(`${gate.getAttribute("aria-label") ?? ""} ${(gate.textContent ?? "").replace(/\s+/g, " ")}`);
}

// The gate's message ("Enter your date of birth to continue"): its first
// line of text that isn't the game's title (the dialog's label, also on its
// card) or a field's placeholder.
function gateHeading(gate: HTMLElement): string {
    const title = (gate.getAttribute("aria-label") ?? "").trim();
    const heading = leafTexts(gate).find((text) => text !== title && text.length >= MIN_HEADING_LENGTH);
    return clean(heading ?? "");
}

function leafTexts(root: HTMLElement): string[] {
    return Array.from(root.querySelectorAll<HTMLElement>("*"))
        .filter((element) => element.children.length === 0)
        .map((element) => (element.textContent ?? "").replace(/\s+/g, " ").trim())
        .filter((text) => text.length > 0);
}

function buyButtonLabel(doc: Document): string | null {
    const button = doc.querySelector<HTMLElement>(BUY_BUTTON_SELECTOR);
    return button ? clean(button.textContent ?? "") : null;
}

function pageAddress(doc: Document): string {
    const location = doc.location;
    return location ? `${location.host}${location.pathname}` : "unknown address";
}

function clean(text: string): string {
    return scrubText(text, MAX_TEXT_LENGTH);
}
