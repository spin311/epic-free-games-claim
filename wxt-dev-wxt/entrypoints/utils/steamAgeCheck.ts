// Steam's age check (issue #116): for some mature games Steam sends a visitor
// it doesn't know the age of to /agecheck/app/<id>/ instead of the game's
// page, so a claim tab found no "Add to Account" and closed. The tab answers
// the check, Steam reloads the game's page, and the claim goes on there.
// Not seen live from here (Steam showed no check to this machine); the form's
// ids are the ones several other claimers use: #ageDay, #ageMonth, #ageYear and
// the "View Page" button #view_product_page_btn, which calls Steam's own
// ViewProductPage(). Signed in, the check can be a content warning with that
// button alone.

const STORE_ORIGIN = "https://store.steampowered.com";
const AGE_CHECK_PATH = /^\/agecheck\/(app|sub|bundle)\/(\d+)/;
const STORE_ITEM_PATH = /^\/(?:agecheck\/)?(app|sub|bundle)\/(\d+)/;

export function isSteamAgeCheckPage(url: string | undefined): boolean {
  const page = parseStoreUrl(url);
  return page !== null && AGE_CHECK_PATH.test(page.pathname);
}

// "app/204450" for the game's page and its age check alike.
export function steamStoreItem(url: string | undefined): string | null {
  const match = parseStoreUrl(url)?.pathname.match(STORE_ITEM_PATH);
  return match ? `${match[1]}/${match[2]}` : null;
}

function parseStoreUrl(url: string | undefined): URL | null {
  try {
    const page = new URL(url ?? "");
    return page.origin === STORE_ORIGIN ? page : null;
  } catch {
    return null;
  }
}

// Steam's answer reloads the tab, which ends the content script, and the
// background sent its one claim message to the page that's gone. So the tab
// is marked first, in the page's sessionStorage (per tab, kept across
// reloads), and the reloaded page claims. Only the same game's page, and only
// for a while, so a tab taken elsewhere later never claims.
const MARK_KEY = "freeGameClaimer.steamAgeCheck";
export const AGE_CHECK_MARK_MAX_AGE_MS = 2 * 60_000;

interface AgeCheckMark {
  item: string;
  at: number;
}

export function markAgeCheckPassed(storage: Pick<Storage, "setItem">, url: string, now: number): void {
  const item = steamStoreItem(url);
  if (!item) return;
  try {
    storage.setItem(MARK_KEY, JSON.stringify({ item, at: now } satisfies AgeCheckMark));
  } catch (error: unknown) {
    console.warn("[steam] Could not mark the age check:", error);
  }
}

// Whether this page is where a claim tab's answer to the age check led: the
// game's page, or the age check once more when Steam didn't take the answer.
// The mark is used up either way.
export function takeAgeCheckMark(storage: Pick<Storage, "getItem" | "removeItem">, url: string, now: number): boolean {
  try {
    const raw = storage.getItem(MARK_KEY);
    if (raw === null) return false;
    storage.removeItem(MARK_KEY);
    const mark = JSON.parse(raw) as Partial<AgeCheckMark>;
    const item = steamStoreItem(url);
    return item !== null && mark.item === item && typeof mark.at === "number" && now - mark.at <= AGE_CHECK_MARK_MAX_AGE_MS;
  } catch {
    return false;
  }
}

// "sent": the answer went to Steam's own button. "no-form": no button to
// press. "failed": the page couldn't be reached.
export const STEAM_AGE_CHECK_OUTCOMES = ["sent", "no-form", "failed"] as const;
export type SteamAgeCheckOutcome = (typeof STEAM_AGE_CHECK_OUTCOMES)[number];

// Runs in the page's MAIN world via scripting.executeScript, so the button's
// own handler runs as the user's click would (a content script's click can't
// run a javascript: link, see steam.content.ts). Serialised: it must stay
// self-contained.
export function passAgeCheckInMainWorld(): SteamAgeCheckOutcome {
  const button = document.querySelector<HTMLElement>("#view_product_page_btn");
  if (!button) return "no-form";
  const choose = (id: string, pick: (options: HTMLOptionElement[]) => HTMLOptionElement | undefined) => {
    const select = document.getElementById(id);
    if (!(select instanceof HTMLSelectElement)) return;
    const option = pick([...select.options]);
    if (!option) return;
    select.value = option.value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  };
  choose("ageDay", (options) => options.find((option) => option.value === "1") ?? options[0]);
  choose("ageMonth", (options) => options[0]);
  // Any adult's year does; 1990, or the earliest the form offers.
  choose("ageYear", (options) => options.find((option) => option.value === "1990")
    ?? [...options].sort((a, b) => Number(a.value) - Number(b.value))[0]);
  button.click();
  return "sent";
}

// The executeScript result, checked where it comes in.
export function parseSteamAgeCheckOutcome(value: unknown): SteamAgeCheckOutcome {
  return STEAM_AGE_CHECK_OUTCOMES.find((outcome) => outcome === value) ?? "failed";
}
