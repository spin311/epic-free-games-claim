// "Add to Account" submits form[name="add_to_cart_<subid>"] and navigates, so a tab closed
// before Steam answers cancels it. Sending the form with fetch keeps the tab until Steam answers.

// "signed-out": Steam redirected to its sign-in page. "no-form": no free-license form for the
// package, so nothing was sent. "failed": no answer, or an error status.
export const STEAM_FREE_LICENSE_OUTCOMES = ["sent", "signed-out", "no-form", "failed"] as const;
export type SteamFreeLicenseOutcome = (typeof STEAM_FREE_LICENSE_OUTCOMES)[number];

// Runs in the page's MAIN world, so the request goes out as the page's own (cookies, origin).
// It is serialised, so it must stay self-contained (no references to module scope).
export async function addFreeLicenseInMainWorld(subId: number): Promise<SteamFreeLicenseOutcome> {
  const form = document.querySelector<HTMLFormElement>(`form[name="add_to_cart_${subId}"]`);
  // The form's "action" input hides form.action, so read the attribute.
  const action = form?.getAttribute("action");
  if (!form || !action) return "no-form";
  let address: URL;
  try {
    address = new URL(action, document.baseURI);
  } catch {
    return "no-form";
  }
  // Only Steam's own free-license form: a paid package's form fills the cart, and
  // the request carries the account's cookies, so it goes nowhere else.
  if (address.origin !== "https://store.steampowered.com" || !address.pathname.startsWith("/freelicense/")) return "no-form";

  const body = new URLSearchParams();
  for (const [name, value] of new FormData(form)) {
    if (typeof value === "string") body.append(name, value);
  }
  try {
    // A hung request would keep the claim tab open; its "failed" closes it.
    const response = await fetch(address.href, { method: "POST", body, credentials: "same-origin", signal: AbortSignal.timeout(30_000) });
    if (response.redirected && new URL(response.url).pathname.startsWith("/login")) return "signed-out";
    return response.ok ? "sent" : "failed";
  } catch {
    return "failed";
  }
}

export function parseSteamFreeLicenseOutcome(value: unknown): SteamFreeLicenseOutcome {
  return STEAM_FREE_LICENSE_OUTCOMES.find((outcome) => outcome === value) ?? "failed";
}
