import { containsPhrase, EpicLabels, hasLabel } from "@/entrypoints/utils/epicLabels.ts";
import { withCheckoutLabels } from "@/entrypoints/utils/epicPageLabels.ts";
import { checkoutDocuments, isCheckoutDrawn, isStillFreeOrder, OrderReading, readOrder } from "@/entrypoints/utils/epicOrderTotal.ts";
import { orderAfterClick, purchaseEndAtDeadline } from "@/entrypoints/utils/epicClaimEnd.ts";
import { checkoutDeadlineAfterClick, renderedText } from "@/entrypoints/utils/epicPurchaseDone.ts";
import { addCheckoutStep, CheckoutTrace, describeCheckoutSteps, startCheckoutTrace, withoutPrice } from "@/entrypoints/utils/epicCheckoutTrace.ts";
import type { CaptureReading } from "@/entrypoints/utils/epicCheckoutCapture.ts";
import { scrubText } from "@/entrypoints/utils/diagnosticText.ts";
import { MAX_HEALTH_NOTE_LENGTH } from "@/entrypoints/utils/health.ts";

// Fab sells a -100% sale's licence through Epic's own checkout, in a same-origin frame on www.fab.com
// (/payment/web/purchase; Fab's script writes into that frame's window, Dec 21 2026). Its "Buy now" opens it, and
// the order guard Epic's claims use (epicOrderTotal.ts) decides what is clicked there: only Epic's free-order label.

export interface FabCheckoutTask {
    uid: string;
    // The licence to pick in Fab's licence menu (its name there, its slug for the note); null keeps Fab's pick.
    licence: { name: string; slug: string } | null;
}

// "ordered": the free order's button was clicked and the checkout said done. "notFree": a Total row still cost
// something at the deadline. "changed": no Buy button, or a checkout that drew only buttons the extension doesn't
// know, or a paid order's button after the free one. "unfinished": out of time or closed. "captcha": a captcha not
// solved in 10 minutes. "captured": the capture build saved the checkout and ordered nothing.
export type FabCheckoutEnd =
    | { kind: "ordered"; note: string }
    | { kind: "notFree"; note: string }
    | { kind: "changed"; note: string }
    | { kind: "unfinished"; note: string }
    | { kind: "captcha"; note: string }
    | { kind: "captured"; note: string };

export interface FabCheckoutDeps {
    page: Document;
    // The page's same-origin frames' documents, the checkout's among them once it opens.
    frames: () => Document[];
    labels: EpicLabels;
    now: () => number;
    wait: (ms: number) => Promise<void>;
    click: (element: HTMLElement) => void;
    isCaptchaShown: (root: Document) => boolean;
    // The reason in the checkout's own close message to Fab's page ("WasSuccessful", "UserCanceled", ...).
    closeReason: () => string | null;
    onBuyClicked: () => Promise<void>;
    onOrderClicked: () => Promise<void>;
    onCaptcha: () => Promise<void>;
    onCaptchaPassed: () => Promise<void>;
    onStalled: () => Promise<void>;
    // The capture build's: saves the checkout and orders nothing.
    capture?: (doc: Document, read: CaptureReading) => Promise<void>;
}

const PAGE_WAIT_MS = 30_000;
const MENU_WAIT_MS = 5_000;
// As Epic's claims: 120 s from the click, at least 30 s after each click in the checkout (#386: slow hidden tabs).
const CHECKOUT_TIMEOUT_MS = 120_000;
const CHECKOUT_STALL_MS = 30_000;
const CAPTCHA_WAIT_MS = 10 * 60_000;
const POLL_MS = 250;
const SETTLE_MS = 300;
const AFTER_CLICK_MS = 1000;
const AFTER_CAPTCHA_MS = 3000;
const SUCCESS = "WasSuccessful";
const CLOSE_REASON = /^\w{1,30}$/;
// Fab's design system: the buy box's main button, "Buy now" on a sale, "Add to library" on a free licence.
const PRIMARY_BUTTON = 'button[class*="Button--primary"]';
const LICENCE_MENU = "license-select";
const LICENCE_LABEL = '[class*="Eyebrow"]';

// Set on the page's window by the checkout's script; the background reads it to tell that page from a reloaded one.
export const FAB_CHECKOUT_FLAG = "_myFabCheckoutInjected";

const END_KINDS: ReadonlySet<string> = new Set(["ordered", "notFree", "changed", "unfinished", "captcha", "captured"]);
const UID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z-]{1,40}$/;
const MAX_LICENCE_NAME = 60;

// The background reads the claim tab's message: anything else is no answer.
export function parseFabCheckoutEnd(data: unknown): FabCheckoutEnd | null {
    if (!data || typeof data !== "object") return null;
    const { kind, note } = data as { kind?: unknown; note?: unknown };
    if (typeof kind !== "string" || !END_KINDS.has(kind)) return null;
    return { kind, note: scrubText(typeof note === "string" ? note : "", MAX_HEALTH_NOTE_LENGTH) } as FabCheckoutEnd;
}

// The claim tab reads the background's answer: no task, no checkout.
export function parseFabCheckoutTask(data: unknown): FabCheckoutTask | null {
    if (!data || typeof data !== "object") return null;
    const { uid, licence } = data as { uid?: unknown; licence?: unknown };
    if (typeof uid !== "string" || !UID.test(uid)) return null;
    if (licence === null) return { uid, licence: null };
    if (!licence || typeof licence !== "object") return null;
    const { name, slug } = licence as { name?: unknown; slug?: unknown };
    const isLicence = typeof name === "string" && name.trim() !== "" && name.length <= MAX_LICENCE_NAME
        && typeof slug === "string" && SLUG.test(slug);
    return isLicence ? { uid, licence: { name: name.trim(), slug } } : null;
}

// Epic's checkout tells the page holding it that it closed: {message: {name: "epicPurchase.requestClose", reason}},
// as an object or as its JSON (Fab's purchase script reads both).
export function readCloseReason(data: unknown): string | null {
    let value = data;
    if (typeof value === "string") {
        try {
            value = JSON.parse(value);
        } catch {
            return null;
        }
    }
    const message = value && typeof value === "object" ? (value as { message?: unknown }).message : null;
    if (!message || typeof message !== "object") return null;
    const { name, reason } = message as { name?: unknown; reason?: unknown };
    return name === "epicPurchase.requestClose" && typeof reason === "string" ? reason : null;
}

export async function runFabCheckout(task: FabCheckoutTask, deps: FabCheckoutDeps): Promise<FabCheckoutEnd> {
    if (!await waitFor(() => findBuyButton(deps.page), PAGE_WAIT_MS, deps)) return { kind: "changed", note: "no buy button" };
    const licenceNote = task.licence ? await pickLicence(task.licence, deps) : null;
    const buy = findBuyButton(deps.page);
    if (!buy) return { kind: "changed", note: "no buy button" };
    deps.click(buy);
    const run = new CheckoutRun(deps, licenceNote);
    await deps.onBuyClicked();
    return run.complete();
}

function findBuyButton(page: Document): HTMLButtonElement | null {
    const box = buyBox(page);
    if (!box) return null;
    return Array.from(box.querySelectorAll<HTMLButtonElement>(PRIMARY_BUTTON))
        .find((button) => !button.disabled && !button.hasAttribute("aria-haspopup") && (button.textContent ?? "").trim() !== "") ?? null;
}

// The page's <aside>; without one, the nearest box around the licence menu that holds a main button.
function buyBox(page: Document): ParentNode | null {
    const aside = page.querySelector("aside");
    if (aside) return aside;
    for (let box = page.getElementById(LICENCE_MENU)?.parentElement; box; box = box.parentElement) {
        if (box.querySelector(PRIMARY_BUTTON)) return box;
    }
    return null;
}

// Fab picks the cheapest licence when every one is free. One not picked is noted, and the checkout still decides.
async function pickLicence(licence: { name: string; slug: string }, deps: FabCheckoutDeps): Promise<string> {
    const menu = deps.page.getElementById(LICENCE_MENU);
    if (!menu) return "one licence";
    if (isLicenceShown(menu, licence.name)) return `licence ${licence.slug}`;
    deps.click(menu);
    const option = await waitFor(() => findLicenceOption(deps.page, licence.name), MENU_WAIT_MS, deps);
    if (option) {
        deps.click(option);
        if (await waitFor(() => isLicenceShown(menu, licence.name) || null, MENU_WAIT_MS, deps)) return `licence ${licence.slug}`;
    }
    if (menu.getAttribute("aria-expanded") === "true") deps.click(menu);
    return `licence ${licence.slug} not picked`;
}

function isLicenceShown(menu: HTMLElement, name: string): boolean {
    const label = menu.querySelector(LICENCE_LABEL);
    return label ? (label.textContent ?? "").trim() === name : (menu.textContent ?? "").trim().startsWith(name);
}

function findLicenceOption(page: Document, name: string): HTMLElement | null {
    const options = Array.from(page.querySelectorAll<HTMLElement>('[role="option"]'))
        .filter((option) => (option.textContent ?? "").trim().startsWith(name));
    return options.length === 1 ? options[0] : null;
}

async function waitFor<T>(find: () => T | null, timeoutMs: number, deps: Pick<FabCheckoutDeps, "now" | "wait">): Promise<T | null> {
    const end = deps.now() + timeoutMs;
    for (;;) {
        const found = find();
        if (found) return found;
        if (deps.now() >= end) return null;
        await deps.wait(POLL_MS);
    }
}

// One checkout after "Buy now", read the way Epic's claims read theirs (epic.content.ts' completePurchase): nothing
// is clicked under a captcha, the free order's button once, read again right before the click, and the EU consent
// only after it while no paid label shows.
class CheckoutRun {
    private deadline: number;
    private readonly buyAt: number;
    private trace: CheckoutTrace;
    // Steps clicked since the last captcha: Epic may want the interrupted one again after it.
    private clickedSteps = new Set<"order" | "consent">();
    private isOrderClicked = false;
    private captchaSince: number | null = null;
    private isStallShown = false;
    private hasCheckout = false;
    private hasCheckoutDrawn = false;
    private lastReading: OrderReading | null = null;
    private lastCheckout: Document | null = null;
    private labels: EpicLabels;

    constructor(private readonly deps: FabCheckoutDeps, private readonly licenceNote: string | null) {
        this.buyAt = deps.now();
        this.labels = deps.labels;
        this.deadline = this.buyAt + CHECKOUT_TIMEOUT_MS;
        this.trace = addCheckoutStep(startCheckoutTrace(this.buyAt), "Buy", this.buyAt);
    }

    async complete(): Promise<FabCheckoutEnd> {
        while (this.deps.now() < this.currentDeadline()) {
            const end = await this.pass();
            if (end) return end;
        }
        // A slowed background tab's last pause can take seconds: the order may have finished during it.
        return this.readDone() ?? this.endAtDeadline();
    }

    // A captcha's wait outlasts the checkout's own deadline.
    private currentDeadline(): number {
        return this.captchaSince === null ? this.deadline : Math.max(this.deadline, this.captchaSince + CAPTCHA_WAIT_MS);
    }

    private async pass(): Promise<FabCheckoutEnd | null> {
        const { deps } = this;
        const checkout = checkoutDocuments(deps.frames(), deps.page);
        if (checkout.length > 0) {
            this.hasCheckout = true;
            this.lastCheckout = checkout[0];
            this.labels = withCheckoutLabels(deps.labels, checkout);
        }
        this.hasCheckoutDrawn ||= isCheckoutDrawn(checkout);
        const done = this.readDone();
        if (done) return done;
        if (await this.holdForCaptcha(checkout)) return null;
        if (this.isOrderClicked && orderAfterClick(checkout, this.labels) === "stop") return this.end("changed", "paid order after Add to library");
        const step = await this.orderStep(checkout);
        if (step) return step === "again" ? null : step;
        if (await this.consentStep(checkout)) return null;
        if (!this.isStallShown && deps.now() - this.buyAt >= CHECKOUT_STALL_MS) {
            this.isStallShown = true;
            await deps.onStalled();
        }
        await deps.wait(POLL_MS);
        return null;
    }

    private readDone(): FabCheckoutEnd | null {
        const closed = this.readClose();
        if (closed) return closed;
        const checkout = checkoutDocuments(this.deps.frames(), this.deps.page);
        return checkout.some((doc) => containsPhrase(this.labels.done, renderedText(doc))) ? this.end("ordered", "confirmed") : null;
    }

    private readClose(): FabCheckoutEnd | null {
        const reason = this.deps.closeReason();
        if (reason === null) return null;
        if (reason === SUCCESS) return this.end("ordered", "closed as done");
        return this.end("unfinished", `checkout closed: ${CLOSE_REASON.test(reason) ? reason : "unknown"}`);
    }

    // Once it's gone Epic may move on by itself or want the interrupted step again: a moment, then the steps again.
    private async holdForCaptcha(checkout: Document[]): Promise<boolean> {
        const { deps } = this;
        if ([deps.page, ...checkout].some((root) => deps.isCaptchaShown(root))) {
            if (this.captchaSince === null) {
                this.captchaSince = deps.now();
                this.step("captcha");
                await deps.onCaptcha();
            }
            await deps.wait(AFTER_CLICK_MS);
            return true;
        }
        if (this.captchaSince === null) return false;
        this.captchaSince = null;
        this.step("captcha passed");
        await deps.onCaptchaPassed();
        this.deadline = checkoutDeadlineAfterClick(this.deadline, deps.now());
        this.clickedSteps.clear();
        await deps.wait(AFTER_CAPTCHA_MS);
        return true;
    }

    // "again": the pass did something, so the next one reads the checkout afresh.
    private async orderStep(checkout: Document[]): Promise<"again" | FabCheckoutEnd | null> {
        const { deps } = this;
        const order = readOrder(checkout, this.labels);
        if (!this.isOrderClicked) this.lastReading = order;
        if (order.kind !== "free" || this.clickedSteps.has("order")) return null;
        if (deps.capture) {
            await deps.capture(order.button.ownerDocument, "free");
            return this.end("captured", "captured, not ordered");
        }
        await deps.wait(SETTLE_MS);
        if (!isStillFreeOrder(checkoutDocuments(deps.frames(), deps.page), order.button, this.labels)) return "again";
        deps.click(order.button);
        this.clickedSteps.add("order");
        this.step(withoutPrice(order.button.textContent ?? "") || "free order");
        this.deadline = checkoutDeadlineAfterClick(this.deadline, deps.now());
        if (!this.isOrderClicked) {
            this.isOrderClicked = true;
            await deps.onOrderClicked();
        }
        await deps.wait(AFTER_CLICK_MS);
        return "again";
    }

    private async consentStep(checkout: Document[]): Promise<boolean> {
        const { deps } = this;
        if (!this.isOrderClicked || this.clickedSteps.has("consent")) return false;
        const consent = checkout.flatMap((doc) => Array.from(doc.querySelectorAll<HTMLButtonElement>("button")))
            .find((button) => !button.disabled && hasLabel(this.labels.consent, button.textContent ?? ""));
        if (!consent) return false;
        await deps.wait(SETTLE_MS);
        if (orderAfterClick(checkoutDocuments(deps.frames(), deps.page), this.labels) !== "go on") return false;
        deps.click(consent);
        this.clickedSteps.add("consent");
        this.step("consent");
        this.deadline = checkoutDeadlineAfterClick(this.deadline, deps.now());
        await deps.wait(AFTER_CLICK_MS);
        return true;
    }

    private async endAtDeadline(): Promise<FabCheckoutEnd> {
        if (!this.hasCheckout) return this.end("unfinished", "no checkout after Buy");
        const end = purchaseEndAtDeadline(this.lastReading, this.hasCheckoutDrawn,
            { orderClicked: this.isOrderClicked, captchaPending: this.captchaSince !== null });
        if (end.kind === "timeout" && this.captchaSince !== null) return this.end("captcha", "captcha not solved");
        if (end.kind === "timeout") return this.end("unfinished", this.isOrderClicked ? "no confirmation" : this.drawnReason());
        if (this.deps.capture && this.lastCheckout) await this.deps.capture(this.lastCheckout, "held");
        // Never the price: the note goes into problem reports.
        return end.kind === "notFree" ? this.end("notFree", "paid total") : this.end("changed", "no known order button");
    }

    private drawnReason(): string {
        return this.hasCheckoutDrawn ? "order not free yet" : "checkout not drawn";
    }

    private step(step: string): void {
        this.trace = addCheckoutStep(this.trace, step, this.deps.now());
    }

    private end(kind: FabCheckoutEnd["kind"], why: string): FabCheckoutEnd {
        this.step(why);
        const steps = describeCheckoutSteps(this.trace);
        return { kind, note: this.licenceNote ? `${this.licenceNote}; ${steps}` : steps };
    }
}
