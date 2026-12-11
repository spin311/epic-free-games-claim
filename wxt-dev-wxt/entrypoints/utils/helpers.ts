import {getStorageItem, setStorageItem} from "@/entrypoints/hooks/useStorage.ts";

export function getRndInteger(min: number, max: number) {
    return Math.floor(Math.random() * (max - min + 1) ) + min;
}

export function isVisible(el: HTMLElement) {
    return el && el.style && el.style.visibility !== 'hidden' && el.style.display !== 'none';
}

export async function waitForElement(document: Document | HTMLElement, selector: string, timeout = 500, maxRetry = 10): Promise<HTMLElement | null> {
    return waitForMatch(() => document.querySelector(selector) as HTMLElement | null, timeout, maxRetry);
}

export async function waitForMatch<T extends HTMLElement>(find: () => T | null, timeout = 500, maxRetry = 10): Promise<T | null> {
    for (let retry = 0; retry < maxRetry; retry++) {
        const el = find();
        if (el && isVisible(el)) {
            return el;
        }
        await wait(timeout);
    }
    return null;
}

export async function waitForAllElements(document: Document, selector: string, timeout = 500, maxRetry = 10): Promise<NodeListOf<HTMLElement> | null> {
    let retry = 0;
    let el;
    let visible = false;
    while (retry < maxRetry) {
            el = document.querySelectorAll(selector) as NodeListOf<HTMLElement>;
            visible = Array.from(el).every((e: HTMLElement) => isVisible(e));
        if (el && visible) {
            return el;
        }
        await wait(timeout);
        retry++;
    }
    return null;
}


export function wait(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function clickWhenVisible(selector: string, doc: Document | HTMLElement = document) {
    const el = await waitForElement(doc, selector);
    await wait(getRndInteger(100, 500));
    realClick(el);
}

export function realClick(el: HTMLElement | null) {
    if (el === null) return;
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

export function findButtonByText(root: Document | HTMLElement, text: string): HTMLButtonElement | null {
    const target = text.trim().toLowerCase();
    const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('button'));
    return buttons.find((btn) => (btn.textContent ?? '').trim().toLowerCase() === target) ?? null;
}

// Only a "Get" label means a free, unowned game: an owned one reads "In Library" and must never
// be clicked (it hands off to the Epic launcher). The old data-testid is matched too, in case a
// page still renders it. Other "Get" buttons (free add-ons) are not the game's own.
const EPIC_BUY_BUTTON_SELECTOR = '[data-testid="purchase-cta-button"], button[class*="_sidebarBuyButton_"]';

function findEpicBuyButtonsByLabel(root: Document | HTMLElement, label: string): HTMLButtonElement[] {
    const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>(EPIC_BUY_BUTTON_SELECTOR));
    return buttons.filter((btn) => (btn.textContent ?? '').trim().toLowerCase() === label);
}

function findEpicBuyButtonByLabel(root: Document | HTMLElement, label: string): HTMLButtonElement | null {
    return findEpicBuyButtonsByLabel(root, label)[0] ?? null;
}

export function findEpicGetButton(root: Document | HTMLElement): HTMLButtonElement | null {
    return findEpicBuyButtonByLabel(root, 'get');
}

// No buy button at all means the page changed or never rendered: a failure to retry.
export function isEpicGameOwned(root: Document | HTMLElement): boolean {
    return findEpicBuyButtonByLabel(root, 'in library') !== null;
}

export function countEpicOwnedButtons(root: Document | HTMLElement): number {
    return findEpicBuyButtonsByLabel(root, 'in library').length;
}

// Epic can show an hCaptcha after "Get" and after "I accept". Its pages always carry a 0x0 frame,
// and a solved challenge's frame is hidden, so only a sized, visible frame means a person is needed.
export function isCaptchaShown(root: Document | HTMLElement): boolean {
    return Array.from(root.querySelectorAll<HTMLIFrameElement>('iframe[src*="hcaptcha.com"]')).some((frame) => {
        const rect = frame.getBoundingClientRect();
        const view = frame.ownerDocument.defaultView;
        const isHidden = view?.getComputedStyle(frame).visibility === 'hidden';
        return rect.width > 0 && rect.height > 0 && !isHidden;
    });
}

// Same-origin iframes only; Epic's checkout is one inside a dialog with no stable container.
export function sameOriginFrameDocuments(root: Document): Document[] {
    return Array.from(root.querySelectorAll('iframe')).flatMap((frame) => {
        try {
            return frame.contentDocument ? [frame.contentDocument] : [];
        } catch {
            return []; // cross-origin
        }
    });
}

// Epic can have several role="dialog" elements at once, so scan them all for the "Device not
// supported" modal.
export function findDeviceNotSupportedContinue(root: Document | HTMLElement): HTMLButtonElement | null {
    const dialogs = Array.from(root.querySelectorAll<HTMLElement>('[role="dialog"]'));
    for (const dialog of dialogs) {
        if (/not\s+(supported|compatible)/i.test(dialog.textContent ?? '')) {
            const button = findButtonByText(dialog, 'Continue');
            if (button) return button;
        }
    }
    return null;
}

// The dialog is gated by a client-side cookie, and the page underneath is already complete, so
// it's dismissed like a visitor would.
export function findAdultCheckConfirm(root: Document | HTMLElement): HTMLAnchorElement | null {
    return root.querySelector<HTMLAnchorElement>('a.adult-check-confirm');
}

export async function waitForPageLoad() {
    if (!isDocumentReady()) {
        await new Promise<void>(resolve => {
            document.addEventListener('DOMContentLoaded', () => resolve(), {once: true});
        });
    }
}

function isDocumentReady() {
    const state = document.readyState;
    return state === 'complete' || state === 'interactive';
}

// Read as a number whatever is stored: an older append-style write left [1, 1, ...], read as a sum.
export async function incrementCounter(value: number = 1) {
    const stored = await getStorageItem<unknown>("counter");
    const current = typeof stored === "number"
        ? stored
        : Array.isArray(stored)
            ? stored.reduce((sum: number, item) => sum + (typeof item === "number" ? item : 0), 0)
            : 0;
    await setStorageItem("counter", current + value);
}
