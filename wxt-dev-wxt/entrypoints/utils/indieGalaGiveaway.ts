import { parse } from 'node-html-parser';
import { assertStoreOk, NetworkError } from "@/entrypoints/utils/network.ts";
import { FreeGame } from "@/entrypoints/types/freeGame.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { isStoreListingLink } from "@/entrypoints/utils/storeLinks.ts";
import { LoginState, readIndieGalaLoginState } from "@/entrypoints/utils/loginState.ts";

export const INDIEGALA_FREEBIES_URL = "https://freebies.indiegala.com/";

const PRODUCT_ID_RE = /\/imgs\/devs\/freebies\/products\/([0-9a-f-]{36})\//i;

export type IndieGalaFreebie = {
  productId: string;
  slug: string;
  game: FreeGame;
};

// The CDN image URL embeds the product UUID on both the freebies index and a product page.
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

    if (!slug || !title || !productId || !isStoreListingLink(Platforms.IndieGala, href)) continue;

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

// "unreadable": the product page lacked what the claim needs (csrf token, product id),
// which means the page changed.
export type ClaimReport = ClaimOutcome | "unreadable";

const CLAIM_REPORTS: readonly ClaimReport[] = ["claimed", "already-claimed", "signed-out", "unauthorized", "failed", "unreadable"];

export function parseClaimReport(value: unknown): ClaimReport | null {
  return CLAIM_REPORTS.find((report) => report === value) ?? null;
}

// Only the freebies a claim tab confirmed on the account (claimed or already there) are done;
// anything else listed is claimed again, at most once a day.
export const INDIEGALA_CLAIMED_KEY = "indieGalaClaimed";
export const INDIEGALA_CLAIM_ATTEMPTS_KEY = "indieGalaClaimAttempts";

// The key of both records; null for any page but a freebie's product page.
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

// Only a mark for the popup and problem reports: the claimed record, not this flag,
// decides what's claimed.
export function withIndieGalaClaimStatus(games: FreeGame[], claimedSlugs: readonly string[]): FreeGame[] {
  if (claimedSlugs.length === 0) return games;
  const claimed = new Set(claimedSlugs);
  return games.map((game) => {
    const slug = indieGalaFreebieSlug(game.link);
    return slug !== null && claimed.has(slug) ? { ...game, claimed: true } : game;
  });
}

// A fresh claim answers {"status":"ok"}, an owned freebie "added", no session "login", all HTTP 200.
// Django's double-submit CSRF: the page's csrfmiddlewaretoken goes in both header spellings the site sends.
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

// Public, so it runs from the background; "include" also reads the user's session from the page's header. A non-ok answer throws so the caller falls back to a tab, except a NetworkError:
// a 404 here means IndieGala is down (it answers 404 during outages), not changed.
export async function fetchFreebiesPage(fetchImpl: typeof fetch = fetch, credentials: RequestCredentials = "include"): Promise<FreebiesPage> {
  const what = "IndieGala's freebies page";
  const answer = await fetchImpl(INDIEGALA_FREEBIES_URL, { credentials });
  if (answer.status === 404) throw new NetworkError(`${what} answered 404`);
  const response = assertStoreOk(answer, what);
  const html = await response.text();
  return { freebies: parseFreebiesList(html), loginState: readIndieGalaLoginState(parse(html)) };
}

export async function fetchFreebies(fetchImpl: typeof fetch = fetch): Promise<IndieGalaFreebie[]> {
  return (await fetchFreebiesPage(fetchImpl)).freebies;
}
