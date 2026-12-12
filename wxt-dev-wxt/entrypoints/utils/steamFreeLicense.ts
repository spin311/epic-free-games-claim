// How a Steam claim tab adds a free-to-keep game to the account.
//
// The game's page has a form for it: "Add to Account" calls Steam's
// addToCart(subid), which submits form[name="add_to_cart_<subid>"] to
// /freelicense/addfreelicense/ (confirmed live, Dec 10 2026). Submitting
// navigates the tab, and a tab that closes before Steam answers cancels the
// request (seen live: net::ERR_ABORTED), so nothing is added. Sending the same
// form with fetch keeps the tab on the page until Steam has answered.

// "sent": Steam answered the request. "signed-out": Steam sent it to its
// sign-in page. "no-form": the page has no free-license form for that package,
// so nothing was sent. "failed": no answer, or an error status.
export const STEAM_FREE_LICENSE_OUTCOMES = ["sent", "signed-out", "no-form", "failed"] as const;
export type SteamFreeLicenseOutcome = (typeof STEAM_FREE_LICENSE_OUTCOMES)[number];

// Runs in the page's MAIN world via scripting.executeScript: the request then
// goes out as the page's own, with its cookies and origin, like Steam's own
// submit. It is serialised, so it must stay self-contained (no references to
// module scope).
export async function addFreeLicenseInMainWorld(subId: number): Promise<SteamFreeLicenseOutcome> {
  const form = document.querySelector<HTMLFormElement>(`form[name="add_to_cart_${subId}"]`);
  // The form's "action" input hides form.action, so read the attribute.
  const address = form?.getAttribute("action") ?? "";
  // Only the free-license form: a paid package's form fills the cart.
  if (!form || !address.includes("/freelicense/")) return "no-form";

  const body = new URLSearchParams();
  for (const [name, value] of new FormData(form)) {
    if (typeof value === "string") body.append(name, value);
  }
  try {
    // A hung request would keep the claim tab open; its "failed" closes it.
    const response = await fetch(address, { method: "POST", body, credentials: "same-origin", signal: AbortSignal.timeout(30_000) });
    if (response.redirected && new URL(response.url).pathname.startsWith("/login")) return "signed-out";
    return response.ok ? "sent" : "failed";
  } catch {
    return "failed";
  }
}

// The executeScript result, checked where it comes in.
export function parseSteamFreeLicenseOutcome(value: unknown): SteamFreeLicenseOutcome {
  return STEAM_FREE_LICENSE_OUTCOMES.find((outcome) => outcome === value) ?? "failed";
}
