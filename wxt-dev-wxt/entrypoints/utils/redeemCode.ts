import { findButtonByText } from "@/entrypoints/utils/helpers.ts";

// Shared by gog.content.ts and microsoft.content.ts: both land on a redeem page and must fill in a
// code and submit a form built by someone else's SPA, so the logic is generic and injectable.

// React (and some Vue) forms track an input's value through their own wrapper over the native
// `value` setter, so assigning `.value` is never seen. Calling the prototype's original setter, then
// firing a real 'input' event, is the workaround and is harmless for plain inputs.
export function setControlledInputValue(input: HTMLInputElement, value: string): void {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
}

// Redeem pages have no stable id/name across the two companies' sites, so this matches hint text
// across the attributes a real label is likely to live in.
export function findInputByHint(root: Document | HTMLElement, hint: RegExp): HTMLInputElement | null {
    const inputs = Array.from(root.querySelectorAll<HTMLInputElement>('input'));
    return inputs.find((el) => {
        const haystack = [el.id, el.name, el.getAttribute('aria-label') ?? '', el.placeholder].join(' ');
        return hint.test(haystack);
    }) ?? null;
}

// Tries each candidate label in order and returns the first match: the exact wording ("Next",
// "Redeem", "Continue") differs by site.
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

// A URL change is not a usable success signal: Microsoft's flow uses a different URL for each of
// three steps, and GOG's SPA changes URL even when redemption fails.
//
// So this fills the code in, then clicks each submit-like button that shows up, never the same one
// twice ("same" means same element AND same label: GOG's Vue form patches its "Continue" <button>
// in place into "Redeem"), so a stuck button (bad code, captcha, terms checkbox) gets one click.
// MAX_SUBMIT_CLICKS stops a button that keeps flipping labels from being submitted forever. The
// button disappearing for a settled stretch (not a one-tick gap between steps) is reported as
// "redeemed", but that is only a candidate: on GOG the button can vanish without a redeem, so
// callers that can check positively (gog.content.ts) must.
// Real flows need 2 clicks (GOG: Continue -> Redeem; Microsoft: Next -> Confirm).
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

// Our own markers, not a feature of the redeem pages: primegaming.content.ts appends them before
// navigating so the destination's content script can read the code (and, best-effort, the game's
// title, used only for the pending-redemption fallback) back out after the cross-origin navigation.
export const REDEEM_CODE_PARAM = "extCode";
export const REDEEM_TITLE_PARAM = "extTitle";

export function extractRedeemCodeParam(search: string): string | null {
    return new URLSearchParams(search).get(REDEEM_CODE_PARAM);
}

export function extractRedeemTitleParam(search: string): string | null {
    return new URLSearchParams(search).get(REDEEM_TITLE_PARAM);
}

// Shared by buildRedeemUrl (GOG) and buildMicrosoftRedeemUrl so both use the same param names.
export function appendRedeemParams(baseUrl: string, code: string, title?: string): string {
    const url = new URL(baseUrl);
    url.searchParams.set(REDEEM_CODE_PARAM, code);
    if (title) url.searchParams.set(REDEEM_TITLE_PARAM, title);
    return url.toString();
}
