import { findEpicGetButton, isEpicGameOwned } from "@/entrypoints/utils/helpers.ts";
import { scrubText } from "@/entrypoints/utils/diagnosticText.ts";
import { readEpicLoginState } from "@/entrypoints/utils/loginState.ts";

// What an Epic claim tab is looking at, read from its markup (verified on
// Epic's live pages and in its store bundle, Nov 30 2026; issue #54):
// - "get" / "owned": the buy button, ready to claim or saying "In Library"
// - "signedOut": the store's header says no one is signed in. "Get" then only
//   leads to Epic's sign-in page, which ends the claim, and the date-of-birth
//   gate is Epic's signed-out one (its pdp-main bundle, Dec 4 2026: signed
//   in, it asks the account's age controls instead). Nothing to claim here.
// - "gate": one of Epic's full-screen content gates (date of birth, age
//   verification, parental PIN, ...) over an inert page. Only the user can
//   pass it, so the claim waits for them as it does for a captcha.
// - "regionLocked": the offer isn't sold in this account's region or on this
//   platform ("This content is currently unavailable in your platform or
//   region", issue #106). Nothing the user can do on the page changes that,
//   so the claim tab closes at once, the game is remembered as unclaimable,
//   and no later run opens another tab for it.
// - "securityCheck": Cloudflare's "Just a moment..." page instead of the
//   store. Also the user's to pass; the page reloads once they have.
// - "loading": still deciding (a gate's spinner, a "Loading" buy button)
// - "otherButton": a buy button with another label ("Buy Now", ...)
// - "unknown": no buy button at all
export type EpicPageState =
    | { kind: "get"; button: HTMLButtonElement }
    | { kind: "owned" }
    | { kind: "signedOut" }
    | { kind: "gate"; heading: string }
    | { kind: "regionLocked"; evidence: string }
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
const MAX_TEXT_LENGTH = 80;
const MIN_HEADING_LENGTH = 12;

// Epic's own words for an offer it won't sell here (issue #106):
// "This content is currently unavailable in your platform or region."
// Claim pages are forced to English upstream. Require a platform or region:
// a generic "currently unavailable" may only be a temporary store error.
const REGION_TEXT =
    /not available in your (country|region)|unavailable in your (platform|region|country)|not (sold|offered) in your (country|region)/i;
// The buy button's label while an offer is unavailable.
const UNAVAILABLE_BUTTON_LABELS = new Set(["unavailable", "not available"]);

export function readEpicPage(doc: Document): EpicPageState {
    if (isSecurityCheck(doc)) return { kind: "securityCheck" };
    if (readEpicLoginState(doc) === false) return { kind: "signedOut" };
    return readEpicPageContent(doc);
}

// What the page shows, signed in or not: the canary, signed out, says so
// when "Get" is missing.
export function readEpicPageContent(doc: Document): EpicPageState {
    if (isSecurityCheck(doc)) return { kind: "securityCheck" };
    const gate = doc.querySelector<HTMLElement>(CONTENT_GATE_SELECTOR);
    if (gate) {
        // A region block draws the same full-screen gate as a date-of-birth
        // check, and the two need opposite handling: one is the user's to
        // pass, the other never will be. See isRegionLockedGate.
        const locked = regionLockEvidence(gate, doc);
        if (locked) return { kind: "regionLocked", evidence: locked };
        return { kind: "gate", heading: gateHeading(gate) };
    }
    if (doc.querySelector(GATE_LOADING_SELECTOR)) return { kind: "loading" };
    const button = findEpicGetButton(doc);
    if (button) return { kind: "get", button };
    if (isEpicGameOwned(doc)) return { kind: "owned" };
    // Store navigation (such as its search field) cannot pass a product gate.
    const content = doc.querySelector<HTMLElement>("main") ?? doc.body ?? doc;
    const label = buyButtonLabel(doc);
    if (label === null) {
        // No buy button at all, but the page says why: still a region block.
        const locked = regionLockEvidence(content, doc);
        return locked ? { kind: "regionLocked", evidence: locked } : { kind: "unknown" };
    }
    const normalized = label.toLowerCase();
    if (normalized === "loading") return { kind: "loading" };
    // "Unavailable" on the buy button itself, with Epic's region wording
    // somewhere on the page: the offer is not sold here.
    if (UNAVAILABLE_BUTTON_LABELS.has(normalized)) {
        const locked = regionLockEvidence(content, doc);
        return locked ? { kind: "regionLocked", evidence: locked } : { kind: "otherButton", label };
    }
    return { kind: "otherButton", label };
}

// Epic's region wording when it is the page's own message, or null.
//
// Two signals have to agree, so a date-of-birth gate whose footer merely
// mentions a region can never be read as a dead offer:
// - Epic says the content is unavailable here (REGION_TEXT), and
// - the page offers the user nothing to do about it: no field to fill in,
//   no enabled "Continue", no link that leads somewhere to fix it. A gate the
//   user can pass always has one of those.
//
// The gate's heading is skipped when looking for the message: on a gate it is
// the game's title, and a game whose own name contains "unavailable" would
// otherwise decide this alone.
function regionLockEvidence(root: HTMLElement | Document, doc: Document): string | null {
    let text = renderedText(root);
    const gate = doc.querySelector<HTMLElement>(CONTENT_GATE_SELECTOR);
    const title = root === gate ? gate?.getAttribute("aria-label")?.trim() : null;
    if (title && Array.from(root.querySelectorAll("h1, h2, h3, h4, h5, h6"))
        .some((heading) => heading.textContent?.trim() === title)) {
        text = text.replace(title, "");
    }
    if (!REGION_TEXT.test(text)) return null;
    if (hasUserActionToPass(root, doc)) return null;
    return firstMatchingLine(text) ?? "region";
}

// Whether the page holds something the user can act on: a field of any kind,
// an enabled button, or a verification link. A blocked offer's store/legal
// navigation does not help the user pass it.
function hasUserActionToPass(root: HTMLElement | Document, doc: Document): boolean {
    if (root.querySelector("input, textarea, select")) return true;
    const gate = doc.querySelector<HTMLElement>(CONTENT_GATE_SELECTOR);
    if (gate) {
        if (gate.querySelector("input, textarea, select")) return true;
        if (Array.from(gate.querySelectorAll("button")).some((button) => !button.disabled)) return true;
        if (Array.from(gate.querySelectorAll<HTMLAnchorElement>("a[href]")).some((link) => {
            const href = link.getAttribute("href")?.trim() ?? "";
            // Verification links can pass a gate. Store navigation and legal
            // links are also shown on offers that are blocked for good.
            if (!href || href === "#" || /^javascript:/i.test(href)) return false;
            return !/^(back to store|view our privacy policy)$/i.test(link.textContent?.trim() ?? "")
                && !/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/?)?$/i.test(href)
                && !/privacy|terms|legal/i.test(href);
        })) return true;
    }
    return false;
}

// Just the sentence that says it, for a problem report's note (never the
// body). innerText doesn't reliably keep line breaks, so the match is located
// in the text and its sentence taken, rather than trusting a split by line:
// otherwise the rest of the page ("Back to Store") comes along.
function firstMatchingLine(text: string): string | null {
    const match = REGION_TEXT.exec(text);
    if (!match) return null;
    const start = match.index;
    // Back to the previous sentence end, on to the next one.
    const before = text.slice(0, start);
    const sentenceStart = Math.max(
        before.lastIndexOf(". "), before.lastIndexOf("! "), before.lastIndexOf("? "),
        before.lastIndexOf("\n"),
    ) + 1;
    const after = text.slice(start);
    // Any sentence end, whitespace or not: some DOM implementations join
    // blocks without a space ("…region.Back to Store").
    const end = after.search(/[.!?]/);
    const sentence = text.slice(sentenceStart, end === -1 ? undefined : start + end + 1)
        .replace(/\s+/g, " ")
        .trim();
    return sentence ? sentence.slice(0, MAX_TEXT_LENGTH) : null;
}

// innerText, so a scripted translation table in the page never counts.
function renderedText(root: HTMLElement | Document): string {
    if (root instanceof Document) return root.body?.innerText ?? "";
    return root.innerText ?? root.textContent ?? "";
}

// Whether waiting longer could change nothing the claim acts on: "Get" and
// "In Library" are acted on, a signed-out store ends the claim, a gate or a
// check goes to the user. Another
// label or no button may still be the page loading, so it's waited out. A
// region block is settled too: no amount of waiting changes it.
export function isEpicPageSettled(state: EpicPageState): boolean {
    return state.kind === "get" || state.kind === "owned" || state.kind === "signedOut"
        || state.kind === "regionLocked" || isEpicUserCheck(state);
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
        case "regionLocked":
            return `unavailable in this region ("${state.evidence}")`;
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
