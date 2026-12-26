import { EpicLabels, hasLabel, isPaidOrderLabel, normalizeEpicLabel } from "@/entrypoints/utils/epicLabels.ts";

// Epic's checkout carries its texts in an inline script, keyed the same in every language, and comes in more
// languages than the store's pages. "order.summary.total" and "all.yours" are left out on purpose: a "Total" that
// reads like another row could hold a free game back, and a done text found in a page's prose would count as a claim.
type MessageKey = "add.to.library" | "pay.now" | "i.accept";
type CheckoutMessages = Partial<Record<MessageKey, string>>;

const MESSAGE = /"(add\.to\.library|pay\.now|i\.accept)"\s*:\s*("(?:[^"\\]|\\.)*")/g;

// The claim reads the checkout every 250 ms and its script is over 100 KB, so what a script said is kept.
const readScripts = new WeakMap<HTMLScriptElement, { length: number; messages: CheckoutMessages }>();

function parseMessage(quoted: string): string {
    try {
        return normalizeEpicLabel(String(JSON.parse(quoted)));
    } catch {
        return "";
    }
}

function scriptMessages(script: HTMLScriptElement): CheckoutMessages {
    const text = script.textContent ?? "";
    const known = readScripts.get(script);
    if (known?.length === text.length) return known.messages;
    const found = Array.from(text.matchAll(MESSAGE), ([, key, quoted]) => [key, parseMessage(quoted)] as const);
    const messages: CheckoutMessages = Object.fromEntries(found.filter(([, label]) => label !== ""));
    readScripts.set(script, { length: text.length, messages });
    return messages;
}

function withLabel(labels: ReadonlySet<string>, label: string | undefined): ReadonlySet<string> {
    return label === undefined || hasLabel(labels, label) ? labels : new Set([...labels, label]);
}

// The built-in labels plus the checkout's own, so a claim goes through in any language Epic serves. A text that
// also reads as a paid order's button is never taken for the free order or the consent.
export function withCheckoutLabels(base: EpicLabels, checkout: readonly Document[]): EpicLabels {
    const messages: CheckoutMessages = Object.assign({}, ...checkout.flatMap((doc) =>
        Array.from(doc.querySelectorAll<HTMLScriptElement>("script:not([src])"), scriptMessages)));
    const paidOrder = withLabel(base.paidOrder, messages["pay.now"]);
    const unpaid = (label: string | undefined) => label !== undefined && isPaidOrderLabel({ ...base, paidOrder }, label) ? undefined : label;
    const freeOrder = withLabel(base.freeOrder, unpaid(messages["add.to.library"]));
    const consent = withLabel(base.consent, unpaid(messages["i.accept"]));
    if (paidOrder === base.paidOrder && freeOrder === base.freeOrder && consent === base.consent) return base;
    return { ...base, paidOrder, freeOrder, consent, fromPage: true };
}
