// Every outcome closes the tab, an unsolved captcha too: nothing in it would finish the claim, and no
// other tab opens for a game whose tab is open. The captcha warning stays and offers "Try again".

// How the checkout ended: done, out of time, or stopped before its order
// because the total cost something ("notFree") or couldn't be checked
// ("refused"; see epicOrderTotal.ts).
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
