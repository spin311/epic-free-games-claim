import { appendRedeemParams } from "@/entrypoints/utils/redeemCode.ts";

// Redeems a Windows Store/Xbox prepaid code with no captcha step on a signed-in session. Same shape
// as GOG's redeem page, so it reuses the same extCode/extTitle query-param handoff.
export const MICROSOFT_REDEEM_URL = "https://account.microsoft.com/billing/redeem";

export function buildMicrosoftRedeemUrl(code: string, title?: string): string {
    return appendRedeemParams(MICROSOFT_REDEEM_URL, code, title);
}
