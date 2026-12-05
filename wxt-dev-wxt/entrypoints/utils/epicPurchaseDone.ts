import { countEpicOwnedButtons } from "@/entrypoints/utils/helpers.ts";

// How a claim tab knows Epic finished the order after "Get" (read from Epic's
// purchase bundle, Dec 5 2026; issues #59, #66, #73, #74). "Get" starts a
// quick purchase: Epic either completes it at once or opens the checkout
// frame ("Add to library"). Either way it ends on one of these:
// - "confirmed": the checkout frame's confirmation text.
// - "launcher prompt": Epic's post-purchase dialog. After a free claim it
//   goes straight to "Final Step: Is Epic Games Launcher installed?", without
//   "It's all yours", and it is only rendered once Epic holds the receipt.
//   Its ids are Epic's own, not hashed classes.
// - "In Library": one more buy button says so than when "Get" was clicked
//   (an owned add-on's may have said so all along). Epic reloads what the
//   account owns after an order, including one it couldn't confirm ("We
//   couldn't confirm your purchase. Check your library").
export type EpicPurchaseDone = "confirmed" | "launcher prompt" | "In Library";

// Epic's checkout and post-purchase wordings, in English (the claim tab opens
// the store in en-US).
const CONFIRMATION_TEXT = /thanks for your order|it['’]s all yours|has been added to your library/i;
const LAUNCHER_PROMPT_SELECTOR = [
    "#launcher-onboard-install-prompt-title",
    "#launcher-onboard-rewards-intro-title",
    "#launcher-onboard-install-retry-title",
].join(", ");

// How long the checkout gets after each click on its buttons: orders have
// taken up to 16 s to confirm after "Add to library".
export const AFTER_CHECKOUT_CLICK_MS = 30_000;

// `page` is the product page; `roots` are every document the checkout can
// render in (the page and its same-origin frames); `ownedAtGet` is
// countEpicOwnedButtons(page) just before "Get" was clicked.
export function readEpicPurchaseDone(page: Document, roots: readonly Document[], ownedAtGet: number): EpicPurchaseDone | null {
    if (roots.some((root) => CONFIRMATION_TEXT.test(renderedText(root)))) return "confirmed";
    if (roots.some((root) => root.querySelector(LAUNCHER_PROMPT_SELECTOR) !== null)) return "launcher prompt";
    if (countEpicOwnedButtons(page) > ownedAtGet) return "In Library";
    return null;
}

// Never earlier than the deadline it had: a captcha's wait is longer.
export function checkoutDeadlineAfterClick(deadline: number, now: number): number {
    return Math.max(deadline, now + AFTER_CHECKOUT_CLICK_MS);
}

// innerText, not textContent: the store page embeds its translations,
// "Thanks for your order" among them, in a <script>, which innerText leaves
// out.
function renderedText(doc: Document): string {
    return doc.body?.innerText ?? "";
}
