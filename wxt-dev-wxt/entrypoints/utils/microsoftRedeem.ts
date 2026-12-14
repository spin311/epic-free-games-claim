import { appendRedeemParams } from "@/entrypoints/utils/redeemCode.ts";

// Redeems a prepaid code without a captcha in a signed-in session, like GOG's redeem
// page, so it takes the same extCode/extTitle query-param handoff.
export const MICROSOFT_REDEEM_URL = "https://account.microsoft.com/billing/redeem";

export function buildMicrosoftRedeemUrl(code: string, title?: string): string {
    return appendRedeemParams(MICROSOFT_REDEEM_URL, code, title);
}

// The redeem form's frame (www.microsoft.com/store/purchase/buynowui/redeemnow,
// confirmed live). The rest of /buynowui/ is Microsoft's purchase interface,
// where a code would land in a checkout's own fields.
const REDEEM_FRAME_PATH = /\/store\/purchase\/buynowui\/redeemnow(?:\/.*)?$/i;

export function isMicrosoftRedeemFrame(pathname: string): boolean {
    return REDEEM_FRAME_PATH.test(pathname);
}

// A code the redeem page saved for its form, read within seconds. An older
// one was left by a form that never read it (a sign-in redirect, a closed
// tab), and is kept for the user rather than filled into a later visit.
export const REDEEM_STASH_MAX_AGE_MS = 5 * 60_000;

export function isFreshRedeemStash(value: unknown, now: number): boolean {
    const stash = value as { code?: unknown; stashedAt?: unknown } | null;
    if (typeof stash?.code !== "string" || typeof stash.stashedAt !== "number") return false;
    const age = now - stash.stashedAt;
    return age >= 0 && age <= REDEEM_STASH_MAX_AGE_MS;
}
