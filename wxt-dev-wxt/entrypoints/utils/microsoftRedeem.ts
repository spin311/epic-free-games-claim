import { appendRedeemParams } from "@/entrypoints/utils/redeemCode.ts";

// Redeems a prepaid code without a captcha in a signed-in session, like GOG's redeem
// page, so it takes the same extCode/extTitle query-param handoff.
export const MICROSOFT_REDEEM_URL = "https://account.microsoft.com/billing/redeem";

export function buildMicrosoftRedeemUrl(code: string, title?: string): string {
    return appendRedeemParams(MICROSOFT_REDEEM_URL, code, title);
}
