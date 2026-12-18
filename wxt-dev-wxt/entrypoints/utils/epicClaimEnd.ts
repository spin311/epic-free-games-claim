import { EpicLabels } from "@/entrypoints/utils/epicLabels.ts";
import { hasPaidOrderButton, OrderReading } from "@/entrypoints/utils/epicOrderTotal.ts";

// Every outcome closes the tab, an unsolved captcha too: nothing in it would finish the claim, and no
// other tab opens for a game whose tab is open. The captcha warning stays and offers "Try again".

// How the checkout ended: done, out of time, or nothing ordered: a Total row still costing something at the
// deadline ("notFree"), or a checkout that drew buttons but never read free, or showed a paid order's button
// after the free one was clicked ("refused"; see epicOrderTotal.ts).
export type EpicPurchaseEnd =
    | { kind: "done" }
    | { kind: "timeout" }
    | { kind: "notFree"; total: string }
    | { kind: "refused" };

export type EpicClaimEnd = "claimed" | "captchaUnsolved" | "unfinished" | "notFree" | "refused";

export interface EpicClaimEndDeps {
    recordClaimed: () => Promise<void>;
    reportUnfinished: () => Promise<void>;
    reportNotFree: (total: string) => Promise<void>;
    reportRefused: () => Promise<void>;
    closeTab: () => Promise<void>;
}

export interface CheckoutPending {
    orderClicked: boolean;
    captchaPending: boolean;
}

// An order already clicked, a captcha still up, or a checkout that never drew a button ran out of time: "Try
// again" or the captcha's own wait can finish it. Otherwise Epic shows "Pay Now" until its pricing call answers,
// so only the last reading counts.
export function purchaseEndAtDeadline(last: OrderReading | null, isCheckoutDrawn: boolean, pending: CheckoutPending): EpicPurchaseEnd {
    if (pending.orderClicked || pending.captchaPending) return { kind: "timeout" };
    if (last?.kind === "notYet" && last.paidTotal !== null) return { kind: "notFree", total: last.paidTotal };
    return isCheckoutDrawn ? { kind: "refused" } : { kind: "timeout" };
}

// After the free order's button was clicked, a paid order's button showing up means the order changed.
export function orderAfterClick(checkout: readonly Document[], labels: EpicLabels): "go on" | "stop" {
    return hasPaidOrderButton(checkout, labels) ? "stop" : "go on";
}

export async function finishEpicClaim(
    purchase: EpicPurchaseEnd,
    isCaptchaUp: boolean,
    deps: EpicClaimEndDeps
): Promise<EpicClaimEnd> {
    const end = claimEnd(purchase, isCaptchaUp);
    if (purchase.kind === "notFree") {
        await deps.reportNotFree(purchase.total);
    } else if (end === "refused") {
        await deps.reportRefused();
    } else if (end === "claimed") {
        await deps.recordClaimed();
    } else if (end === "captchaUnsolved") {
        console.warn('[claimer] The captcha is still unsolved; closing the tab ("Try again" in the popup reopens it)');
    } else {
        await deps.reportUnfinished();
    }
    await deps.closeTab();
    return end;
}

function claimEnd(purchase: EpicPurchaseEnd, isCaptchaUp: boolean): EpicClaimEnd {
    if (purchase.kind === "done") return "claimed";
    if (purchase.kind === "notFree" || purchase.kind === "refused") return purchase.kind;
    return isCaptchaUp ? "captchaUnsolved" : "unfinished";
}
