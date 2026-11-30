import { scrubText } from "@/entrypoints/utils/diagnosticText.ts";

// What an Epic claim tab did after clicking "Get" (see completePurchase in
// epic.content.ts), and what the checkout showed when it stopped. It goes
// with the claim's outcome as its note, so a problem report shows which step
// Epic's checkout stalled on: from Epic's own labels (buttons, dialogs) and
// the first part of a frame's path only. Never the page's other text, an
// alert's included (it could name the account), or a query.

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
const DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"]';

export function startCheckoutTrace(now: number): CheckoutTrace {
    return { start: now, steps: [] };
}

// A step repeated right after itself (a modal dismissed again) is counted
// rather than listed twice.
export function addCheckoutStep(trace: CheckoutTrace, step: string, now: number): CheckoutTrace {
    const last = trace.steps.at(-1);
    if (last?.step === step) {
        return { ...trace, steps: [...trace.steps.slice(0, -1), { ...last, times: last.times + 1 }] };
    }
    return { ...trace, steps: [...trace.steps, { step, at: now, times: 1 }] };
}

// "Get 0s > Device not supported 2s ×2 > Add to library 5s": each step with
// the seconds since the first. The latest steps are kept if it's too long.
export function describeCheckoutSteps(trace: CheckoutTrace): string {
    const parts = trace.steps.map(({ step, at, times }) =>
        `${step} ${Math.round((at - trace.start) / 1000)}s${times > 1 ? ` ×${times}` : ""}`
    );
    let text = parts.join(" > ");
    while (text.length > MAX_STEPS_TEXT && parts.length > 1) {
        parts.shift();
        text = `… > ${parts.join(" > ")}`;
    }
    return text || "no steps";
}

// What's in front when the checkout stopped: each open dialog with its
// buttons, the frames inside it (a same-origin checkout frame's path and
// buttons, another site's host), and how many alerts Epic shows.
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
            const label = scrubText(button.textContent || button.getAttribute("aria-label") || "", MAX_LABEL_LENGTH);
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
function firstPathSegment(doc: Document): string {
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

function hostOf(url: string): string {
    try {
        return new URL(url).host || "?";
    } catch {
        return "?";
    }
}

function quote(text: string): string {
    return `"${text}"`;
}
