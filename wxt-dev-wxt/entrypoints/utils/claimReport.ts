import {browser} from "wxt/browser";
import {incrementCounter} from "@/entrypoints/utils/helpers.ts";
import {ClaimConfirmed} from "@/entrypoints/utils/claimHistory.ts";

// For claim tabs: the background counts the claim and lists it in Claimed. Without its answer the
// tab counts the claim itself, as before 4.3, so the count never misses one.
export async function reportClaimConfirmed(claim: ClaimConfirmed): Promise<void> {
    try {
        const answer = await browser.runtime.sendMessage({target: "background", action: "claimConfirmed", data: claim});
        if (answer === true) return;
    } catch (error: unknown) {
        console.error("Couldn't report the claim to the background:", error);
    }
    await incrementCounter();
}
