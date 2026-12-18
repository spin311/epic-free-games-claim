import { containsPhrase, type EpicLabels, hasLabel } from "@/entrypoints/utils/epicLabels.ts";
import { findEpicGetButton, isEpicGameOwned } from "@/entrypoints/utils/helpers.ts";
import { scrubText } from "@/entrypoints/utils/diagnosticText.ts";
import { withoutPrice } from "@/entrypoints/utils/epicCheckoutTrace.ts";
import { isEpicSitePage, readEpicLoginState } from "@/entrypoints/utils/loginState.ts";

// "signedOut": "Get" would only lead to Epic's sign-in page, and the date-of-birth gate is the signed-out one
// (signed in, Epic asks the account's age controls). Only the user can pass a "gate" or Cloudflare's
// "securityCheck" (which reloads the page once passed); no one can pass the region gate ("unavailable") or
// Epic's "content unavailable" page ("pageError"), which went away within minutes (#336, #386).
// "notFound", a /site/ page (isEpicSitePage), proves little on one sighting (#159): tried again tomorrow.
// "priced": the page sells the game ("Buy Now"), as after a sale ends (#186).
export type EpicPageState =
    | { kind: "get"; button: HTMLButtonElement }
    | { kind: "owned" }
    | { kind: "signedOut" }
    | { kind: "gate"; heading: string }
    | { kind: "unavailable" }
    | { kind: "pageError" }
    | { kind: "notFound" }
    | { kind: "securityCheck" }
    | { kind: "loading" }
    | { kind: "priced"; label: string }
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
// The box holding the price, the sale's end and the buy button.
const PURCHASE_AREA_SELECTOR = 'section[class*="_sidebar_"]';
const MAX_TEXT_LENGTH = 80;
const MIN_HEADING_LENGTH = 12;
const MAX_PURCHASE_LABELS = 4;
const MAX_PURCHASE_LABEL_LENGTH = 30;

export function readEpicPage(doc: Document, labels: EpicLabels): EpicPageState {
    if (isSecurityCheck(doc)) return { kind: "securityCheck" };
    if (isEpicSitePage(doc)) return { kind: "notFound" };
    if (readEpicLoginState(doc) === false) return { kind: "signedOut" };
    return readEpicPageContent(doc, labels);
}

// Signed in or not: the canary, signed out, uses it to say what shows when "Get" is missing.
export function readEpicPageContent(doc: Document, labels: EpicLabels): EpicPageState {
    if (isSecurityCheck(doc)) return { kind: "securityCheck" };
    const gate = doc.querySelector<HTMLElement>(CONTENT_GATE_SELECTOR);
    if (gate) return readGate(gate, labels);
    if (doc.querySelector(GATE_LOADING_SELECTOR)) return { kind: "loading" };
    const button = findEpicGetButton(doc, labels);
    if (button) return { kind: "get", button };
    if (isEpicGameOwned(doc, labels)) return { kind: "owned" };
    const label = buyButtonLabel(doc);
    if (label === null) return { kind: "unknown" };
    if (hasLabel(labels.loading, label)) return { kind: "loading" };
    return hasLabel(labels.buyNow, label) ? { kind: "priced", label } : { kind: "otherButton", label };
}

// Another label or no button may still be the page loading, so it's waited out.
export function isEpicPageSettled(state: EpicPageState): boolean {
    return state.kind === "get" || state.kind === "owned" || state.kind === "signedOut" || state.kind === "unavailable"
        || state.kind === "pageError" || state.kind === "notFound" || isEpicUserCheck(state);
}

export function isEpicUserCheck(state: EpicPageState): state is EpicUserCheck {
    return state.kind === "gate" || state.kind === "securityCheck";
}

// Epic's labels and the page's title and path only: never the body text (Cloudflare's shows the user's
// IP address) or the query (a checkout's purchase token).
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
        case "pageError":
            return 'Epic\'s "content unavailable" page';
        case "notFound":
            return `no product page, at ${pageAddress(doc)}`;
        case "securityCheck":
            return "Cloudflare security check";
        case "loading":
            return "still loading";
        case "priced":
            return `buy button "${state.label}": sold, not free`;
        case "otherButton":
            return `buy button "${state.label}"${pageLanguageNote(doc)}`;
        case "unknown":
            return `no buy button; page "${clean(doc.title)}" at ${pageAddress(doc)}; purchase area: ${describePurchaseArea(doc)}`;
    }
}

// Its buttons' labels only: the box also shows prices.
function describePurchaseArea(doc: Document): string {
    const area = doc.querySelector(PURCHASE_AREA_SELECTOR);
    if (!area) return "none";
    const labels = Array.from(area.querySelectorAll("button"))
        .map((button) => scrubText(withoutPrice(button.getAttribute("aria-label") || button.textContent || ""), MAX_PURCHASE_LABEL_LENGTH))
        .filter((label) => label.length > 0)
        .slice(0, MAX_PURCHASE_LABELS);
    return labels.length ? labels.map((label) => `"${label}"`).join(", ") : "no buttons";
}

function isSecurityCheck(doc: Document): boolean {
    return SECURITY_CHECK_TITLE.test(doc.title.trim()) || doc.querySelector(SECURITY_CHECK_SELECTOR) !== null;
}

// The region message contains the error one's words in some languages, so it is read first.
function readGate(gate: HTMLElement, labels: EpicLabels): EpicPageState {
    if (isRegionGate(gate, labels)) return { kind: "unavailable" };
    if (isErrorGate(gate, labels)) return { kind: "pageError" };
    return { kind: "gate", heading: gateHeading(gate) };
}

// Its message can be the gate's label as well as its text.
function isRegionGate(gate: HTMLElement, labels: EpicLabels): boolean {
    return containsPhrase(labels.regionGate, `${gate.getAttribute("aria-label") ?? ""} ${gate.textContent ?? ""}`);
}

function isErrorGate(gate: HTMLElement, labels: EpicLabels): boolean {
    return [gate.getAttribute("aria-label") ?? "", ...leafTexts(gate)].some((text) => hasLabel(labels.errorGate, text));
}

// The first line that isn't the game's title (the gate's label, also on its card) or a field's placeholder.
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

function pageLanguageNote(doc: Document): string {
    const lang = clean(doc.documentElement?.lang ?? "");
    return lang && !/^en\b/i.test(lang) ? `, page in ${lang}` : "";
}

function pageAddress(doc: Document): string {
    const location = doc.location;
    return location ? `${location.host}${location.pathname}` : "unknown address";
}

function clean(text: string): string {
    return scrubText(text, MAX_TEXT_LENGTH);
}
