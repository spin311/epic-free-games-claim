import { findButtonByText } from "@/entrypoints/utils/helpers.ts";

// Shared by the GOG and Microsoft redeem pages, so it stays generic and one set of tests covers both.

// React and some Vue forms override the instance's `value` setter, so a direct assignment goes unseen;
// the prototype's setter plus a real 'input' event reaches them, and plain inputs too.
export function setControlledInputValue(input: HTMLInputElement, value: string): void {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
}

// The two companies' redeem pages have no stable id or name, so the hint is matched across the
// attributes a label is likely to live in.
export function findInputByHint(root: Document | HTMLElement, hint: RegExp): HTMLInputElement | null {
    const inputs = Array.from(root.querySelectorAll<HTMLInputElement>('input'));
    return inputs.find((el) => {
        const haystack = [el.id, el.name, el.getAttribute('aria-label') ?? '', el.placeholder].join(' ');
        return hint.test(haystack);
    }) ?? null;
}

// The wording ("Next", "Redeem", "Continue") isn't confirmed for every site.
export function findButtonByAnyText(root: Document | HTMLElement, texts: string[]): HTMLButtonElement | null {
    for (const text of texts) {
        const button = findButtonByText(root, text);
        if (button) return button;
    }
    return null;
}

function isClickable(button: HTMLButtonElement): boolean {
    return !button.disabled && button.getAttribute('aria-disabled') !== 'true';
}

export type RedeemOutcome = "redeemed" | "not-redeemed";

// A URL change is no success signal (Microsoft's flow spans three URLs; GOG's moves on even when
// redemption failed), so each new button (a new element or label: GOG turns "Continue" into "Redeem"
// in place) is clicked once, and the button staying gone for settleMs reads as "redeemed". On GOG it
// can vanish with nothing redeemed, so callers that can check positively must.
// Real flows need 2 (GOG: Continue -> Redeem; Microsoft: Next -> Confirm).
const MAX_SUBMIT_CLICKS = 4;

export async function submitRedeemCode(
    code: string,
    input: HTMLInputElement,
    findSubmitButton: () => HTMLButtonElement | null,
    setInputValue: (input: HTMLInputElement, value: string) => void,
    clickFn: (el: HTMLElement) => void,
    waitFn: (ms: number) => Promise<void>,
    timeoutMs = 20000,
    pollIntervalMs = 250,
    settleMs = 1000,
): Promise<RedeemOutcome> {
    setInputValue(input, code);

    let lastClicked: HTMLButtonElement | null = null;
    let lastClickedLabel = '';
    let clickCount = 0;
    let noButtonSince: number | null = null;
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
        const button = findSubmitButton();
        if (button) {
            noButtonSince = null;
            const label = (button.textContent ?? '').trim();
            const isNewStep = button !== lastClicked || label !== lastClickedLabel;
            if (isNewStep && isClickable(button) && clickCount < MAX_SUBMIT_CLICKS) {
                clickFn(button);
                lastClicked = button;
                lastClickedLabel = label;
                clickCount++;
            }
        } else if (clickCount > 0) {
            noButtonSince ??= Date.now();
            if (Date.now() - noButtonSince >= settleMs) return "redeemed";
        }
        await waitFn(pollIntervalMs);
    }
    return "not-redeemed";
}

// Our own markers, not the redeem pages': they carry the code (and the title, for the pending list)
// across the cross-origin navigation to the redeem page's content script.
export const REDEEM_CODE_PARAM = "extCode";
export const REDEEM_TITLE_PARAM = "extTitle";

export function extractRedeemCodeParam(search: string): string | null {
    return new URLSearchParams(search).get(REDEEM_CODE_PARAM);
}

export function extractRedeemTitleParam(search: string): string | null {
    return new URLSearchParams(search).get(REDEEM_TITLE_PARAM);
}

export function appendRedeemParams(baseUrl: string, code: string, title?: string): string {
    const url = new URL(baseUrl);
    url.searchParams.set(REDEEM_CODE_PARAM, code);
    if (title) url.searchParams.set(REDEEM_TITLE_PARAM, title);
    return url.toString();
}
