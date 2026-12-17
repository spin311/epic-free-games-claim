import { scrubText } from "@/entrypoints/utils/diagnosticText.ts";
import { EpicLabels, hasLabel, isPaidOrderLabel, PAID_ORDER_PATTERN } from "@/entrypoints/utils/epicLabels.ts";

// A claim tab reads the checkout's order total before it places an order, and
// places it only when the total is free. Anything it can't read is not free.
export type OrderTotal = "free" | "paid";

export interface OrderTotalReading {
    total: OrderTotal | null;
    // The total as the checkout shows it ("MX$129.99"), for the claim's note.
    text: string;
}

// Free orders show "Add to library": every claim reported since Epic's
// checkout redesign (Oct 2026), 149 of them by Dec 14. A paid order shows
// "Place Order", or "Pay Now" on an account with no saved payment method (Dec
// 14 2026); "Pay €3.99" and "Purchase" count as paid too, and none is ever
// clicked. Not "Buy" or "Pay with PayPal": the store page and a payment method.
export const FREE_ORDER_LABEL = "add to library";

export type OrderStep = "click" | "notFree" | "refuse" | "wait";

const FREE_WORD = /^free$/i;
// "129.99", "1 234,56", "1'234.56": digits with their group and decimal
// separators. Only Latin digits: a total in others can't be read, so its
// order isn't placed (claim tabs open Epic in en-US, which uses Latin ones).
const AMOUNT = /\d+(?:[.,'’ ]\d+)*/g;
// Claim tabs open Epic in English (withEpicEnglishLocale), its checkout too.
const TOTAL_LABEL = /^(?:order )?total:?$/i;
// How far above its label a total's amount may be: a row, maybe nested once
// or twice. Further up is the whole summary, with every row's amount.
const MAX_ROW_DEPTH = 3;
const MAX_TEXT_LENGTH = 30;
const NOT_RENDERED = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT"]);
const NO_READING: OrderTotalReading = { total: null, text: "" };
// What makes an amount a price: a currency sign beside it ("€0.00", "MX$129.99")
// or a currency's code and a space ("CHF 129.99"), as Epic's en-US checkout
// writes every currency it sells in, or cents. "Joe12", "GTA 5", "USD2024" aren't.
const SIGN_BEFORE = /\p{Lu}{0,3}\p{Sc}+[\s\p{Cf}]*$/u;
const SIGN_AFTER = /^[\s\p{Cf}]*\p{Sc}+/u;
const CODE_BEFORE = /\b(\p{Lu}{3})[\s\p{Cf}]+$/u;
const CODE_AFTER = /^[\s\p{Cf}]+(\p{Lu}{3})\b/u;
const CENTS = /[.,]\d{2}$/;
// A sign or a number in an element of its own: part of a price split across
// elements ("€0" and "99" in a <sup>), which can't be read. A name that is only
// digits ("007") refuses that order.
const SIGN_ALONE = /^[\p{Sc}\s\p{Cf}]+$/u;
const BARE_AMOUNT = /^\d+(?:[.,'’ ]\d+)*$/;
// An IPv4 address: four numbers of up to three digits joined by dots, which no
// price is written as. Epic's checkout holds its security check's markup, shown
// only when a check is needed: "Session ID: … | IP Address: 201.252.168.73". An
// address ending in two digits read as a paid amount beside "$0.00", so every
// free checkout of those users was unreadable (Dec 16 2026, 4.3.0 and 4.3.1).
const IPV4_ADDRESS = /(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.])/g;

// "Free" or a single amount of zero is free; a single other amount is paid.
// No amount, or more than one, can't be read.
export function parseOrderTotal(text: string | null | undefined): OrderTotal | null {
    const shown = normalize(text ?? "");
    if (FREE_WORD.test(shown)) return "free";
    const amounts = shown.match(AMOUNT) ?? [];
    if (amounts.length !== 1) return null;
    return /^0+$/.test(amounts[0].replace(/\D/g, "")) ? "free" : "paid";
}

// The checkout's "Total" rows: a paid one wins, and free needs every one read.
// A free order's checkout has none (Dec 14 2026: the title, "€0.00", "This is
// free.", "Add to library"), so without one its prices decide.
export function readOrderTotal(doc: Document): OrderTotalReading {
    const labels = totalLabels(doc);
    if (labels.length === 0) return readPrices(doc);
    const readings = labels.map(readTotalRow);
    const paid = readings.find((reading) => reading.total === "paid");
    if (paid) return paid;
    return readings.every((reading) => reading.total === "free") ? readings[0] : NO_READING;
}

// What to do with the order button the checkout shows (its label in lower
// case), given its total.
export function checkoutOrderStep(label: string, total: OrderTotal | null): OrderStep {
    if (total === "paid") return "notFree";
    if (label !== FREE_ORDER_LABEL) return "refuse";
    return total === "free" ? "click" : "wait";
}

// A paid order's button in any frame first, even disabled (as it is without a
// payment method): it is never clicked, and the total says why.
export function findOrderButton(roots: Document[]): HTMLButtonElement | null {
    const buttons = roots.flatMap((root) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")));
    return buttons.find((button) => PAID_ORDER_PATTERN.test(buttonLabel(button)))
        ?? buttons.find((button) => buttonLabel(button) === FREE_ORDER_LABEL && !button.disabled)
        ?? null;
}

// Asked right before the click, once Epic's dialog has settled: a total can
// still change after it was read.
export function isStillFreeOrder(roots: Document[], button: HTMLButtonElement): boolean {
    return button.isConnected && findOrderButton(roots) === button
        && checkoutOrderStep(buttonLabel(button), readOrderTotal(button.ownerDocument).total) === "click";
}

const CHECKOUT_PATH = /^\/(?:[a-z]{2}(?:-[A-Za-z]{2,4})?\/)?(?:checkout|purchase)(?:\/|$)/;

export function isCheckoutPath(pathname: string): boolean {
    return CHECKOUT_PATH.test(pathname);
}

export type OrderReading =
    | { kind: "free"; button: HTMLButtonElement }
    | { kind: "notYet"; paidLabel: string | null; paidTotal: string | null };

// Epic draws "Add to library" only for a free order, so an enabled free-labelled button with no paid
// button anywhere and no non-zero "Total" row is free. Nothing outside a Total row is read as a price.
export function readOrder(checkout: readonly Document[], labels: EpicLabels): OrderReading {
    const paidLabel = paidButtonLabel(checkout, labels);
    const paidTotal = paidTotalText(checkout, labels);
    if (paidLabel !== null || paidTotal !== null) return { kind: "notYet", paidLabel, paidTotal };
    const button = buttonsIn(checkout).find((candidate) => !candidate.disabled && hasLabel(labels.freeOrder, buttonLabel(candidate)));
    return button ? { kind: "free", button } : { kind: "notYet", paidLabel: null, paidTotal: null };
}

// Asked right before the click, once Epic's dialog has settled: the order can still change after it was read.
export function isStillFreeCheckout(checkout: readonly Document[], button: HTMLButtonElement, labels: EpicLabels): boolean {
    return button.isConnected && !button.disabled && checkout.includes(button.ownerDocument)
        && hasLabel(labels.freeOrder, buttonLabel(button)) && readOrder(checkout, labels).kind === "free";
}

// A paid order's button in any frame, even disabled (as it is without a payment method).
export function hasPaidOrderButton(checkout: readonly Document[], labels: EpicLabels): boolean {
    return paidButtonLabel(checkout, labels) !== null;
}

function buttonsIn(checkout: readonly Document[]): HTMLButtonElement[] {
    return checkout.flatMap((doc) => Array.from(doc.querySelectorAll<HTMLButtonElement>("button")));
}

function paidButtonLabel(checkout: readonly Document[], labels: EpicLabels): string | null {
    const button = buttonsIn(checkout).find((candidate) => isPaidOrderLabel(labels, buttonLabel(candidate)));
    return button ? scrubText(normalize(button.textContent ?? ""), MAX_TEXT_LENGTH) : null;
}

function paidTotalText(checkout: readonly Document[], labels: EpicLabels): string | null {
    const rows = checkout.flatMap((doc) => totalLabels(doc, labels.total).map(readTotalRow));
    return rows.find((row) => row.total === "paid")?.text ?? null;
}

export function buttonLabel(button: HTMLButtonElement): string {
    return normalize(button.textContent ?? "").toLowerCase();
}

function totalLabels(doc: Document, labelSet?: ReadonlySet<string>): HTMLElement[] {
    const isTotal = (text: string) => (labelSet ? hasLabel(labelSet, text) : TOTAL_LABEL.test(text));
    return Array.from(doc.body?.querySelectorAll<HTMLElement>("*") ?? [])
        .filter((element) => element.children.length === 0 && !NOT_RENDERED.has(element.tagName))
        .filter((element) => isTotal(normalize(element.textContent ?? "")));
}

// The row is the nearest container above the label holding anything else (an
// amount still loading is an empty element). It must show one price and
// nothing more: a container further up holds other rows ("Subtotal €0.00").
function readTotalRow(label: HTMLElement): OrderTotalReading {
    const labelText = normalize(label.textContent ?? "");
    let row = label.parentElement;
    for (let depth = 0; row && depth < MAX_ROW_DEPTH; depth++, row = row.parentElement) {
        const rest = normalize(renderedText(row).replace(labelText, ""));
        if (!rest && row.children.length <= 1) continue;
        return isLonePrice(rest) ? { total: parseOrderTotal(rest), text: scrubText(rest, MAX_TEXT_LENGTH) } : NO_READING;
    }
    return NO_READING;
}

// "€0.00", "MX$129.99 MXN", "Free" or "5", not "VAT €0.00".
function isLonePrice(text: string): boolean {
    if (FREE_WORD.test(text) || BARE_AMOUNT.test(text)) return true;
    const prices = pricesIn(text);
    return prices.length === 1 && prices[0] === text;
}

// Free only when every price shown reads zero, paid when none does; a mix (a
// base price struck through beside 0.00) can't be read. So a display name or
// title that reads as a price ("TOP 10", "Game v1.25") refuses a free order.
function readPrices(doc: Document): OrderTotalReading {
    const lines = doc.body
        ? renderedText(doc.body).split("\n").map((line) => normalize(line.replace(IPV4_ADDRESS, ""))).filter(Boolean)
        : [];
    if (lines.some((line) => SIGN_ALONE.test(line) || BARE_AMOUNT.test(line))) return NO_READING;
    const prices = lines.flatMap(pricesIn);
    const totals = new Set(prices.map(parseOrderTotal));
    const [total] = totals;
    if (totals.size !== 1 || !total) return NO_READING;
    return { total, text: scrubText(prices.join(" "), MAX_TEXT_LENGTH) };
}

// One text node's prices, each as shown with its currency sign or code.
function pricesIn(line: string): string[] {
    if (FREE_WORD.test(line)) return ["Free"];
    return Array.from(line.matchAll(AMOUNT)).flatMap((match) => {
        const start = match.index ?? 0;
        const end = start + match[0].length;
        const lead = currencyMark(line.slice(0, start).match(SIGN_BEFORE), line.slice(0, start).match(CODE_BEFORE));
        const trail = currencyMark(line.slice(end).match(SIGN_AFTER), line.slice(end).match(CODE_AFTER));
        // Signs and cents are what Epic's checkout shows: anything else beside an amount is no price.
        if (!lead && !trail && !CENTS.test(match[0])) return [];
        return [line.slice(start - lead.length, end + trail.length).trim()];
    });
}

let currencyCodes: Set<string> | null = null;

// The sign as matched, else the code if it is a real currency's ("GTA" isn't).
function currencyMark(sign: RegExpMatchArray | null, code: RegExpMatchArray | null): string {
    if (sign) return sign[0];
    currencyCodes ??= new Set(typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("currency") : []);
    return code && currencyCodes.has(code[1]) ? code[0] : "";
}

// The element's text without scripts' and styles' (the store embeds its
// translations in a <script>), a line per run of text between elements: an
// amount never runs on into the next element's digits. React writes each value
// in a sentence as a text node of its own ("over ", "18", ", are"), which
// still makes one line.
function renderedText(element: HTMLElement): string {
    const doc = element.ownerDocument;
    const walker = doc.createTreeWalker(element, 4 /* NodeFilter.SHOW_TEXT */);
    const lines: string[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (NOT_RENDERED.has(node.parentElement?.tagName ?? "")) continue;
        const text = node.textContent ?? "";
        if (lines.length > 0 && followsText(node)) lines[lines.length - 1] += text;
        else lines.push(text);
    }
    return lines.join("\n");
}

// Whether the node's previous sibling, past React's empty <!-- --> marks, is text.
function followsText(node: Node): boolean {
    let previous = node.previousSibling;
    while (previous?.nodeType === 8 /* Node.COMMENT_NODE */) previous = previous.previousSibling;
    return previous?.nodeType === 3 /* Node.TEXT_NODE */;
}

function normalize(text: string): string {
    return text.replace(/\s+/g, " ").trim();
}
