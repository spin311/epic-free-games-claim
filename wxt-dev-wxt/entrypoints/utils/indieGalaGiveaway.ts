import { parse } from 'node-html-parser';
import { assertStoreOk, NetworkError } from "@/entrypoints/utils/network.ts";
import { FreeGame } from "@/entrypoints/types/freeGame.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { LoginState, readIndieGalaLoginState } from "@/entrypoints/utils/loginState.ts";

export const INDIEGALA_FREEBIES_URL = "https://freebies.indiegala.com/";

const PRODUCT_ID_RE = /\/imgs\/devs\/freebies\/products\/([0-9a-f-]{36})\//i;

export type IndieGalaFreebie = {
  productId: string;
  slug: string;
  game: FreeGame;
};

// The CDN image URL always embeds the product UUID at this path segment,
// whether we're looking at the freebies index page (per-card thumbnail) or an
// individual product page (hero image, og:image meta tag, etc.) — one regex
// covers both call sites.
export function extractProductId(source: string): string | null {
  const match = PRODUCT_ID_RE.exec(source);
  return match ? match[1] : null;
}

function slugFromHref(href: string): string {
  try {
    const url = new URL(href);
    return url.pathname.replace(/^\/+|\/+$/g, '');
  } catch {
    return '';
  }
}

export function parseFreebiesList(html: string): IndieGalaFreebie[] {
  const root = parse(html);
  const cards = root.querySelectorAll('.products-col-inner');
  const results: IndieGalaFreebie[] = [];

  for (const card of cards) {
    const href = card.querySelector('a.fit-click')?.getAttribute('href') ?? '';
    const slug = slugFromHref(href);
    const title = card.querySelector('.product-title')?.text?.trim() ?? '';
    const img = card.querySelector('img')?.getAttribute('data-img-src') ?? '';
    const productId = img ? extractProductId(img) : null;

    if (!slug || !title || !productId) continue;

    results.push({
      productId,
      slug,
      game: {
        title,
        platform: Platforms.IndieGala,
        link: href,
        img,
      },
    });
  }

  return results;
}

export type ClaimOutcome = "claimed" | "already-claimed" | "signed-out" | "unauthorized" | "failed";

// What a claim tab reports to the background (indieGalaClaimResult): the
// claim's outcome, or "unreadable" when the product page lacked what the
// claim needs (csrf token, product id), which means the page changed.
export type ClaimReport = ClaimOutcome | "unreadable";

const CLAIM_REPORTS: readonly ClaimReport[] = ["claimed", "already-claimed", "signed-out", "unauthorized", "failed", "unreadable"];

export function parseClaimReport(value: unknown): ClaimReport | null {
  return CLAIM_REPORTS.find((report) => report === value) ?? null;
}

// The freebies a claim tab confirmed on the account, claimed or already
// there, by slug. Only these are done: anything else listed is claimed
// again (at most once a day, see INDIEGALA_CLAIM_ATTEMPTS_KEY). The list of
// freebies shown in the popup (indieGalaGames) used to decide this too, and
// it was written before the claim, so a freebie listed while signed out, or
// whose claim failed, was never claimed.
export const INDIEGALA_CLAIMED_KEY = "indieGalaClaimed";
export const INDIEGALA_CLAIM_ATTEMPTS_KEY = "indieGalaClaimAttempts";

// The slug of a freebie's product page (freebies.indiegala.com/<slug>), the
// key of both records; null for any other page.
export function indieGalaFreebieSlug(url: string | undefined): string | null {
  try {
    const parsed = new URL(url ?? "");
    if (parsed.origin !== new URL(INDIEGALA_FREEBIES_URL).origin) return null;
    const slug = parsed.pathname.replace(/^\/+|\/+$/g, "");
    return slug && !slug.includes("/") ? slug : null;
  } catch {
    return null;
  }
}

// The listed freebies with the ones in the claimed record marked `claimed`,
// which the popup shows as "In Library" and problem reports as "claimed".
// Only a mark: the record, not this flag, decides what's claimed.
export function withIndieGalaClaimStatus(games: FreeGame[], claimedSlugs: readonly string[]): FreeGame[] {
  if (claimedSlugs.length === 0) return games;
  const claimed = new Set(claimedSlugs);
  return games.map((game) => {
    const slug = indieGalaFreebieSlug(game.link);
    return slug !== null && claimed.has(slug) ? { ...game, claimed: true } : game;
  });
}

// Confirmed live against the real endpoint: a fresh claim returns
// {"status":"ok","code":""}; an already-owned freebie returns
// {"status":"added","code":"e300"}; a request without a session returns
// {"status":"login","code":"e100"}, also with HTTP 200 (Dec 2026, the same
// three answers the site's own button handles). The endpoint is a Django AJAX view protected by
// the standard double-submit CSRF cookie — the caller reads the csrftoken from the
// page's own csrfmiddlewaretoken hidden input and echoes it back in both header
// spellings the site's own frontend JS sends.
export async function claimFreebie(
    productId: string,
    slug: string,
    csrfToken: string,
    fetchImpl: typeof fetch = fetch
): Promise<ClaimOutcome> {
  const url = `https://freebies.indiegala.com/developers/ajax/add-to-library/${productId}/${slug}/freebies`;

  try {
    const response = await fetchImpl(url, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "X-CSRFToken": csrfToken,
        "X-CSRF-Token": csrfToken,
        "X-Requested-With": "XMLHttpRequest",
      },
    });

    if (response.status === 401 || response.status === 403) return "unauthorized";
    if (!response.ok) return "failed";

    const body = (await response.json().catch(() => null)) as { status?: string } | null;
    if (body?.status === "ok") return "claimed";
    if (body?.status === "added") return "already-claimed";
    if (body?.status === "login") return "signed-out";

    console.warn(`[indiegala] unexpected claim response: ${JSON.stringify(body)}`);
    return "failed";
  } catch (error: unknown) {
    console.error("[indiegala] claim request failed:", error);
    return "failed";
  }
}

export type FreebiesPage = {
  freebies: IndieGalaFreebie[];
  loginState: LoginState;
};

// The freebies listing is public — no session required to see what's currently
// free — so this can run from the background service worker directly, unlike
// GOG's status check. Credentialed anyway: the page's header also shows the
// user's session, and an anonymous request could never show one. Throws on a
// non-ok HTTP response so getFreeGamesList's existing per-platform catch block
// falls back to a real tab, unless the site is unreachable (NetworkError).
// A 404 here is IndieGala being down, not a change: on Dec 9 2026 the page
// answered 404 for about 8 hours and came back with the same markup (#89-#96).
export async function fetchFreebiesPage(fetchImpl: typeof fetch = fetch): Promise<FreebiesPage> {
  const what = "IndieGala's freebies page";
  const answer = await fetchImpl(INDIEGALA_FREEBIES_URL, { credentials: "include" });
  if (answer.status === 404) throw new NetworkError(`${what} answered 404`);
  const response = assertStoreOk(answer, what);
  const html = await response.text();
  return { freebies: parseFreebiesList(html), loginState: readIndieGalaLoginState(parse(html)) };
}

export async function fetchFreebies(fetchImpl: typeof fetch = fetch): Promise<IndieGalaFreebie[]> {
  return (await fetchFreebiesPage(fetchImpl)).freebies;
}
