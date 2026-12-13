import { findButtonByText } from "@/entrypoints/utils/helpers.ts";

// The daily-spin wheel is on IndieGala's homepage, not freebies.indiegala.com, and wins galasilver
// or coupons, not games.
export const INDIEGALA_WHEEL_URL = "https://www.indiegala.com/";

// The site injects the wheel only when the signed-in user has a spin today, so the Spin button's
// presence is the availability signal. Matched by text: the widget's classes are the site's own.
export function findSpinButton(root: Document | HTMLElement): HTMLButtonElement | null {
    return findButtonByText(root, "Spin");
}

export type WheelPrize = {
    label: string;
    text: string;
};

export type StoredWheelPrize = WheelPrize & { wonAt: string };

// The server decides the prize before Spin; the page's script fills these nodes in once the
// cosmetic animation ends, so reading them avoids reimplementing the site's redeem call.
export function parseWheelPrize(root: Document | HTMLElement): WheelPrize | null {
    const results = root.querySelector(".fortune-wheel-results");
    if (!results) return null;

    const label = results.querySelector("h4 span:last-child")?.textContent?.trim() ?? "";
    if (!label) return null;

    const text = results.querySelector("p")?.textContent?.trim() ?? "";
    return { label, text };
}

// Shown once the spin animation and its 1.5 s pause end; in a background tab the animation may
// never run, so callers bound the wait.
export function isWheelResultShown(root: Document | HTMLElement): boolean {
  const results = root.querySelector(".fortune-wheel-results");
  return results !== null && !results.classList.contains("display-none");
}
