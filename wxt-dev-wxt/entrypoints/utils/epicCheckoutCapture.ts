import {getStorageItem, setStorageItem} from "@/entrypoints/hooks/useStorage.ts";

// Only the capture build (npm run build:capture) saves checkouts, for the test fixtures in
// entrypoints/tests/fixtures/epic-checkout/; npm run live-claim writes them to disk.
export const CHECKOUT_CAPTURES_KEY = "checkoutCaptures";
const MAX_CAPTURES = 10;

export const NAME_PLACEHOLDER = "PlayerName1234";
export const EMAIL_PLACEHOLDER = "user@example.com";
// Epic's security check, in every checkout's markup, shows the visitor's IP address and a session id
// (Dec 16 2026), and a hidden input carries the purchase token. A documentation address stands in.
export const IP_PLACEHOLDER = "192.0.2.1";
export const IPV6_PLACEHOLDER = "2001:db8::1";
export const ID_PLACEHOLDER = "00000000-0000-0000-0000-000000000000";
const IPV4_ADDRESS = /(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.])/g;
const HEX_GROUP = "[0-9a-f]{1,4}";
const IPV6_ADDRESS = new RegExp(
    `(?<![\\w:])(?:(?:${HEX_GROUP}:){7}${HEX_GROUP}|${HEX_GROUP}(?::${HEX_GROUP})*::${HEX_GROUP}(?::${HEX_GROUP})*)(?![\\w:])`,
    "gi",
);
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
export const REMOVED_VALUE = "removed";
// The messages script also sets the checkout's page state: the account's id, the purchase token, and Epic's payment
// and analytics client keys, which secret scanners flag; Cloudflare's beacon attribute has a token too (Dec 21 2026).
// A JSON key, quoted or escaped, or an assignment; a key that only ends in one of these names stays.
const PAGE_STATE_SECRET =
    /((?<!\w)\\?"?(?:identityId|adyenClientKey|statsigClientKey|purchaseToken|token)\\?"?\s*[:=]\s*\\?")[^"\\]*/g;
const HIDDEN_INPUT = 'input[type="hidden"]';
const INITIAL_PLACEHOLDER = "P";
// The account's display name and its initial sit in `.purchase-avatar` (Dec 14 2026).
const AVATAR = '[class*="avatar"], [class*="Avatar"]';
// A shorter name would also replace parts of the checkout's own words.
const MIN_NAME_LENGTH = 3;
const EMAIL_ADDRESS = /\S+@\S+/g;
const EMPTIED = "script, style, noscript, svg";
// Epic's own texts, keyed like "add.to.library", so a button's label can be read in any language.
const MESSAGES_SCRIPT = /window\.i18n|messageProperties/;
const URL_ATTRIBUTES = ["href", "src", "action"];

// "free": about to be ordered; "held": seen until the deadline without reading free.
export type CaptureReading = "free" | "held";

export interface CheckoutCapture {
    html: string;
    read: CaptureReading;
    page: string;
    frame: string;
    at: string;
}

export async function saveCheckoutCapture(doc: Document, read: CaptureReading): Promise<void> {
    try {
        const html = checkoutSnapshot(doc);
        const saved = (await getStorageItem<CheckoutCapture[]>(CHECKOUT_CAPTURES_KEY)) ?? [];
        if (saved.at(-1)?.html === html) return;
        const capture: CheckoutCapture = {
            html,
            read,
            frame: (doc.location ?? location).pathname,
            page: `${location.origin}${location.pathname}`,
            at: new Date().toISOString(),
        };
        await setStorageItem(CHECKOUT_CAPTURES_KEY, [...saved, capture].slice(-MAX_CAPTURES));
    } catch (error: unknown) {
        console.error('[claimer] Could not save the checkout capture:', error);
    }
}

// The document as markup that parses back into the same text nodes: React's <!-- --> marks stay, and
// an empty <!----> goes between two text nodes the page had side by side, which markup would merge.
export function checkoutSnapshot(doc: Document): string {
    const root = doc.documentElement.cloneNode(true) as HTMLElement;
    root.querySelectorAll(EMPTIED).forEach((element) => {
        if (!isMessagesScript(element)) element.replaceChildren();
    });
    root.querySelectorAll("[style]").forEach((element) => element.removeAttribute("style"));
    root.querySelectorAll(HIDDEN_INPUT).forEach((element) => element.setAttribute("value", ""));
    const names = scrubAvatars(root);
    for (const text of textNodes(root)) text.data = scrubbed(text.data, names);
    for (const element of Array.from(root.querySelectorAll("*"))) scrubAttributes(element, names);
    for (const text of textNodes(root)) {
        if (text.previousSibling?.nodeType === 3 /* Node.TEXT_NODE */) text.before(doc.createComment(""));
    }
    return root.outerHTML;
}

function isMessagesScript(element: Element): boolean {
    return element.tagName === "SCRIPT" && MESSAGES_SCRIPT.test(element.textContent ?? "");
}

// Each innermost element's text as a whole: a name split into text nodes is still one name.
function scrubAvatars(root: Element): string[] {
    const names = new Set<string>();
    for (const avatar of Array.from(root.querySelectorAll(AVATAR))) {
        const leaves = [avatar, ...Array.from(avatar.querySelectorAll("*"))].filter((element) => element.children.length === 0);
        for (const leaf of leaves) {
            const shown = (leaf.textContent ?? "").trim();
            if (!shown || shown === NAME_PLACEHOLDER || shown === INITIAL_PLACEHOLDER) continue;
            if (shown.length >= MIN_NAME_LENGTH) names.add(shown);
            leaf.replaceChildren(shown.length === 1 ? INITIAL_PLACEHOLDER : NAME_PLACEHOLDER);
        }
    }
    return [...names];
}

function scrubAttributes(element: Element, names: string[]): void {
    for (const attribute of Array.from(element.attributes)) {
        const value = URL_ATTRIBUTES.includes(attribute.name) ? attribute.value.replace(/[?#].*$/s, "") : attribute.value;
        const clean = scrubbed(value, names);
        if (clean !== attribute.value) element.setAttribute(attribute.name, clean);
    }
}

function scrubbed(text: string, names: string[]): string {
    const withoutNames = names.reduce((current, name) => current.replaceAll(name, NAME_PLACEHOLDER), text);
    return withoutNames
        .replace(EMAIL_ADDRESS, EMAIL_PLACEHOLDER)
        .replace(IPV4_ADDRESS, IP_PLACEHOLDER)
        .replace(IPV6_ADDRESS, IPV6_PLACEHOLDER)
        .replace(UUID, ID_PLACEHOLDER)
        .replace(PAGE_STATE_SECRET, `$1${REMOVED_VALUE}`);
}

function textNodes(root: Node): Text[] {
    const doc = root.ownerDocument ?? (root as Document);
    const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
    const texts: Text[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) texts.push(node as Text);
    return texts;
}
