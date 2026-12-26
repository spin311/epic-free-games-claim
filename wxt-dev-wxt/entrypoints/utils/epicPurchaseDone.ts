import { containsPhrase, EpicLabels } from "@/entrypoints/utils/epicLabels.ts";
import { countEpicOwnedButtons } from "@/entrypoints/utils/helpers.ts";

// "Get" is a quick purchase Epic completes at once or through the checkout frame; either way
// the order is done on one of these:
// - "confirmed": the checkout frame's confirmation text (labels.done).
// - "launcher prompt": Epic's post-purchase dialog, rendered only once Epic holds the receipt
//   (after a free claim it skips "It's all yours"). Its ids are Epic's own, not hashed classes.
// - "In Library": one more buy button says so than at "Get" (an owned add-on's may have all
//   along). Epic reloads what the account owns after an order, even one it couldn't confirm.
export type EpicPurchaseDone = "confirmed" | "launcher prompt" | "In Library";

const LAUNCHER_PROMPT_SELECTOR = [
    "#launcher-onboard-install-prompt-title",
    "#launcher-onboard-rewards-intro-title",
    "#launcher-onboard-install-retry-title",
].join(", ");

// How long the checkout gets after each click on its buttons: orders took up to 32 s to confirm in problem
// reports (Dec 2026), and about 50 s in a slowed Firefox background tab.
export const AFTER_CHECKOUT_CLICK_MS = 60_000;

// `roots`: every document the checkout can render in (the page and its same-origin frames);
// `ownedAtGet`: countEpicOwnedButtons(page, labels) just before "Get" was clicked.
export function readEpicPurchaseDone(page: Document, roots: readonly Document[], ownedAtGet: number, labels: EpicLabels): EpicPurchaseDone | null {
    if (roots.some((root) => containsPhrase(labels.done, renderedText(root)))) return "confirmed";
    if (roots.some((root) => root.querySelector(LAUNCHER_PROMPT_SELECTOR) !== null)) return "launcher prompt";
    if (countEpicOwnedButtons(page, labels) > ownedAtGet) return "In Library";
    return null;
}

// Never earlier than the deadline it had: a captcha's wait is longer.
export function checkoutDeadlineAfterClick(deadline: number, now: number): number {
    return Math.max(deadline, now + AFTER_CHECKOUT_CLICK_MS);
}

// innerText, not textContent: the page embeds its translations, "Thanks for your order" among them, in a
// <script>. In a page without layout innerText includes scripts, as in Firefox while a stylesheet loads.
export function renderedText(doc: Document): string {
    const { body } = doc;
    return body && body.getClientRects().length > 0 ? body.innerText : "";
}
