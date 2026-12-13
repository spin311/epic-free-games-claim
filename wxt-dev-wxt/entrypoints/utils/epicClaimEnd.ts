// Every outcome closes the tab, an unsolved captcha too: nothing in it would finish the claim, and no
// other tab opens for a game whose tab is open. The captcha warning stays and offers "Try again".

export type EpicClaimEnd = "claimed" | "captchaUnsolved" | "unfinished";

export interface EpicClaimEndDeps {
    recordClaimed: () => Promise<void>;
    reportUnfinished: () => Promise<void>;
    closeTab: () => Promise<void>;
}

export async function finishEpicClaim(
    isClaimed: boolean,
    isCaptchaUp: boolean,
    deps: EpicClaimEndDeps
): Promise<EpicClaimEnd> {
    const end: EpicClaimEnd = isClaimed ? "claimed" : isCaptchaUp ? "captchaUnsolved" : "unfinished";
    if (end === "claimed") {
        await deps.recordClaimed();
    } else if (end === "captchaUnsolved") {
        console.warn('[claimer] The captcha is still unsolved; closing the tab ("Try again" in the popup reopens it)');
    } else {
        await deps.reportUnfinished();
    }
    await deps.closeTab();
    return end;
}
