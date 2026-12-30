import { containsPhrase, EpicLabels, normalizeEpicLabel } from "@/entrypoints/utils/epicLabels.ts";

// Epic's own messages inside the checkout, where it can refuse an order the product page offered.

// Read from a screenshot (#523). Only the English text is known: another language ends as unfinished.
const FREE_GAME_LIMIT = ["unable to download any more free games"];
// The only button of the message a checkout can end on instead of an order (#169, #570).
const DEAD_END_BUTTON = "continue browsing";
// The checkout's scripts carry its texts too, shown or not.
const NOT_SHOWN = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT"]);

// Only on a message that ended the checkout: the same words beside an order can be about a payment method.
export function saysUnavailableInRegion(checkout: readonly Document[], labels: EpicLabels): boolean {
    return isDeadEnd(checkout) && showsPhrase(checkout, labels.regionGate);
}

export function saysFreeGameLimit(checkout: readonly Document[]): boolean {
    return showsPhrase(checkout, FREE_GAME_LIMIT);
}

export function isDeadEnd(checkout: readonly Document[]): boolean {
    return checkout.some((doc) => Array.from(doc.querySelectorAll("button"))
        .some((button) => normalizeEpicLabel(button.textContent ?? "") === DEAD_END_BUTTON));
}

function showsPhrase(docs: readonly Document[], phrases: readonly string[]): boolean {
    return docs.some((doc) => Array.from(doc.body?.querySelectorAll("*") ?? [])
        .some((element) => element.children.length === 0 && !NOT_SHOWN.has(element.tagName) && containsPhrase(phrases, element.textContent ?? "")));
}
