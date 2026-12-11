// "Add to Account" calls addToCart(subid), which submits form[name="add_to_cart_<subid>"] to
// /freelicense/addfreelicense/. That navigates the tab, and a tab closed before Steam answers
// cancels the request (net::ERR_ABORTED). Sending the same form with fetch keeps the tab open
// until Steam has answered.

// "sent": Steam answered. "signed-out": Steam sent it to sign-in. "no-form": no free-license form
// for that package, nothing sent. "failed": no answer, or an error status.
export const STEAM_FREE_LICENSE_OUTCOMES = ["sent", "signed-out", "no-form", "failed"] as const;
export type SteamFreeLicenseOutcome = (typeof STEAM_FREE_LICENSE_OUTCOMES)[number];

// Runs in the page's MAIN world, so the request goes out with the page's cookies and origin like
// Steam's own submit. Serialised: must stay self-contained (no module-scope references).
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

export function parseSteamFreeLicenseOutcome(value: unknown): SteamFreeLicenseOutcome {
  return STEAM_FREE_LICENSE_OUTCOMES.find((outcome) => outcome === value) ?? "failed";
}
