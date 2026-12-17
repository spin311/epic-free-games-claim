import { scrubText } from "@/entrypoints/utils/diagnosticText.ts";
import { MAX_HEALTH_NOTE_LENGTH } from "@/entrypoints/utils/health.ts";

// Goes into problem reports, so only Epic's own labels and the first part of a frame's path:
// never the page's other text (an alert could name the account), a query or a price.

export interface CheckoutStep {
    readonly step: string;
    readonly at: number;
    readonly times: number;
}

export interface CheckoutTrace {
    readonly start: number;
    readonly steps: readonly CheckoutStep[];
}

const MAX_STEPS_TEXT = 150;
const MAX_SCREEN_TEXT = 200;
const MAX_LABEL_LENGTH = 30;
const MAX_BUTTONS_LISTED = 6;
const MAX_LANG_LENGTH = 12;
// From a price's first digit or currency sign through the digits, separators and signs after it, in any
// script's digits (Arabic is one of Epic's store languages: "٣٫٩٩").
const PRICE = /[\p{Sc}\p{Nd}][\p{Sc}\p{Nd}.,'’٫٬\s]*/gu;
const DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"]';

export function startCheckoutTrace(now: number): CheckoutTrace {
    return { start: now, steps: [] };
}

export function addCheckoutStep(trace: CheckoutTrace, step: string, now: number): CheckoutTrace {
    const last = trace.steps.at(-1);
    if (last?.step === step) {
        return { ...trace, steps: [...trace.steps.slice(0, -1), { ...last, times: last.times + 1 }] };
    }
    return { ...trace, steps: [...trace.steps, { step, at: now, times: 1 }] };
}

// "Get 0s > Device not supported 2s ×2 > Add to library 5s"; the latest steps are kept.
export function describeCheckoutSteps(trace: CheckoutTrace, maxLength = MAX_STEPS_TEXT): string {
    const parts = trace.steps.map(({ step, at, times }) =>
        `${step} ${Math.round((at - trace.start) / 1000)}s${times > 1 ? ` ×${times}` : ""}`
    );
    let text = parts.join(" > ");
    while (text.length > maxLength && parts.length > 1) {
        parts.shift();
        text = `… > ${parts.join(" > ")}`;
    }
    if (text.length > maxLength) text = `${text.slice(0, Math.max(maxLength - 1, 0))}…`;
    return text || "no steps";
}

// A claim's note: its steps, the time in all, its labels and what the screen shows. A health record keeps
// MAX_HEALTH_NOTE_LENGTH characters, so the oldest steps give way and the screen description stays whole.
export function describeCheckoutNote(trace: CheckoutTrace, now: number, claimLabels: string, screen?: string): string {
    const seconds = Math.round((now - trace.start) / 1000);
    const tail = `; ${seconds}s in all; ${claimLabels}${screen === undefined ? "" : `; showing: ${screen}`}`;
    return `${describeCheckoutSteps(trace, Math.min(MAX_STEPS_TEXT, MAX_HEALTH_NOTE_LENGTH - tail.length))}${tail}`;
}

// "Pay €3.99" is written as "Pay".
export function withoutPrice(label: string): string {
    return label.replace(PRICE, " ").replace(/\s+/g, " ").trim();
}

// The order button's label, whether the labels came from the page's own messages, and the page's
// language when it isn't English: what a report needs when Epic rewords a label or shows another language.
export function describeClaimLabels(orderLabel: string | null, fromPage: boolean, lang: string): string {
    const label = scrubText(withoutPrice(orderLabel ?? ""), MAX_LABEL_LENGTH);
    const language = scrubText(lang, MAX_LANG_LENGTH);
    return [
        label && `order button ${quote(label)}`,
        `labels: ${fromPage ? "page" : "built-in"}`,
        language && !/^en\b/i.test(language) && `lang=${language}`,
    ].filter(Boolean).join("; ");
}

export function describeCheckoutScreen(doc: Document): string {
    const dialogs = Array.from(doc.querySelectorAll<HTMLElement>(DIALOG_SELECTOR))
        .filter((dialog) => !dialog.parentElement?.closest(DIALOG_SELECTOR));
    const parts = dialogs.map(describeDialog);
    const alerts = [doc, ...frameDocuments(doc)].reduce((count, root) => count + countAlerts(root), 0);
    if (alerts) parts.push(`${alerts} ${alerts === 1 ? "alert" : "alerts"} shown`);
    const text = parts.length ? parts.join("; ") : "no dialog open";
    return scrubText(text, MAX_SCREEN_TEXT);
}

function describeDialog(dialog: HTMLElement): string {
    const label = scrubText(dialog.getAttribute("aria-label") ?? "", MAX_LABEL_LENGTH);
    const buttons = describeButtons(dialog);
    const frames = Array.from(dialog.querySelectorAll("iframe")).map(describeFrame);
    return [`dialog${label ? ` ${quote(label)}` : ""}`, buttons && `with ${buttons}`, ...frames]
        .filter(Boolean)
        .join(" ");
}

function describeFrame(frame: HTMLIFrameElement): string {
    const inner = readableDocument(frame);
    if (!inner) return `frame ${hostOf(frame.src)}`;
    const buttons = describeButtons(inner);
    return `frame ${firstPathSegment(inner)}${buttons ? ` with ${buttons}` : ""}`;
}

// Labels only, a disabled one marked. Not a menu button (aria-haspopup):
// an account menu shows the account's name.
function describeButtons(root: Document | HTMLElement): string {
    const labels = Array.from(root.querySelectorAll<HTMLButtonElement>("button"))
        .filter((button) => !button.hasAttribute("aria-haspopup"))
        .map((button) => {
            const label = scrubText(withoutPrice(button.textContent || button.getAttribute("aria-label") || ""), MAX_LABEL_LENGTH);
            return label && `${quote(label)}${button.disabled ? " (disabled)" : ""}`;
        })
        .filter((label) => label.length > 0);
    const unique = [...new Set(labels)];
    const listed = unique.slice(0, MAX_BUTTONS_LISTED).join(", ");
    return unique.length > MAX_BUTTONS_LISTED ? `${listed} +${unique.length - MAX_BUTTONS_LISTED} more` : listed;
}

// Alerts with something in them; Epic keeps empty live regions around.
function countAlerts(doc: Document): number {
    return Array.from(doc.querySelectorAll<HTMLElement>('[role="alert"]'))
        .filter((alert) => (alert.textContent ?? "").trim().length > 0).length;
}

// "/checkout": the rest of a path could hold an order's id.
export function firstPathSegment(doc: Document): string {
    const segments = (doc.location?.pathname ?? "").split("/").filter(Boolean);
    if (!segments.length) return "/";
    return `/${segments[0]}${segments.length > 1 ? "/…" : ""}`;
}

function frameDocuments(doc: Document): Document[] {
    return Array.from(doc.querySelectorAll("iframe")).flatMap((frame) => {
        const inner = readableDocument(frame);
        return inner ? [inner] : [];
    });
}

function readableDocument(frame: HTMLIFrameElement): Document | null {
    try {
        return frame.contentDocument;
    } catch {
        return null; // another site's
    }
}

// A checkout URL can carry a purchase token in the query and an order id in the path.
export function hostOf(url: string): string {
    try {
        const { protocol, host } = new URL(url);
        return protocol === "https:" || protocol === "http:" ? host : "?";
    } catch {
        return "?";
    }
}

function quote(text: string): string {
    return `"${text}"`;
}
