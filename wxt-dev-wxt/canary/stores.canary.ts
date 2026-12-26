// Live, signed-out checks of the store APIs and markup the extension relies on, with its own
// parsers: a failure means a store changed. Kept out of `npm test`: it needs network and a browser.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { Window } from 'happy-dom';
import { EpicSearchResponse } from '@/entrypoints/types/epicGame';
import {
  EPIC_API_URL,
  EPIC_GAMES_URL,
  epicProductKey,
  formatEpicFreeGame,
  partitionEpicPromotions,
  withEpicEnglishLocale,
} from '@/entrypoints/utils/epicGames';
import { fetchEpicFreeSales } from '@/entrypoints/utils/epicStoreSearch';
import { fetchEpicVisitorCountry } from '@/entrypoints/utils/epicRegion';
import {
  EPIC_MOBILE_PLATFORMS,
  epicMobileDiscoverUrl,
  isEpicMobileSlug,
  parseEpicMobileGiveaways,
} from '@/entrypoints/utils/epicMobileGiveaways';
import { findEpicGetButton, isEpicGameOwned } from '@/entrypoints/utils/helpers';
import { BUILT_IN_EPIC_LABELS } from '@/entrypoints/utils/epicLabels';
import { describeEpicPage, readEpicPageContent } from '@/entrypoints/utils/epicPageState';
import { readEpicLoginState } from '@/entrypoints/utils/loginState';
import {
  hasSteamResultList,
  parseSteamFreeGames,
  parseSteamLoginState,
  searchRowPrice,
  STEAM_GAMES_URL,
} from '@/entrypoints/utils/steamGames';
import { fetchSteamAiDisclosures, parseSteamCountry } from '@/entrypoints/utils/steamTraits';
import { GOG_HOMEPAGE_URL, GOG_STATUS_URL, parseGiveawayFromHomepage } from '@/entrypoints/utils/gogGiveaway';
import { fetchFreebies, INDIEGALA_FREEBIES_URL } from '@/entrypoints/utils/indieGalaGiveaway';
import { fetchPrimeLookup, LUNA_CLAIMS_URL } from '@/entrypoints/utils/primeGamingApi';
import { FAB_BLADE_URL, fabListingUid, parseFabFreeContent } from '@/entrypoints/utils/fabGiveaway';
import { pickFreeOffer, readsAsFabListing } from '@/entrypoints/utils/fabLicense';
import { fetchWithRetry } from '@/entrypoints/utils/network';

const PAGE_HYDRATION_TIMEOUT_MS = 45_000;
// Same result-row markup as STEAM_GAMES_URL, but always with results (free
// to play rather than free to keep), so the row parser is actually exercised.
const STEAM_FREE_TO_PLAY_URL = "https://store.steampowered.com/search/?maxprice=free&category1=998&ndl=1";
// ARC Raiders: its developer disclosed using AI-based tools (checked Dec 13 2026).
const STEAM_AI_DISCLOSED_APP = 1808500;

function storeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return fetchWithRetry(input, init);
}

// Lets the content scripts' own DOM helpers run on fetched HTML.
const domWindow = new Window();

function parseHtml(html: string): Document {
  return new domWindow.DOMParser().parseFromString(html, 'text/html') as unknown as Document;
}

// A store refusing the canary's browser (bot protection on a data centre IP) says nothing
// about whether the extension works for a user, so that's a skip, not a failure.
function isBlockedPage(status: number | undefined, title: string): boolean {
  return status === 403 || status === 429 || /just a moment|access denied|attention required/i.test(title);
}

// Shown as a warning on the GitHub Actions run, so a check that keeps being
// skipped doesn't go unnoticed.
function warnSkipped(message: string): void {
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${message}` : message);
}

// Headed: Epic's store answers any headless Chromium (old or new mode) with 403, even from a
// home connection. CI provides a virtual display (xvfb-run).
let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch({ headless: false });
});

afterAll(async () => {
  await browser?.close();
  await domWindow.happyDOM.close();
});

// Some stores answer only requests from their own pages (418 or a bot-protection 403
// otherwise), so the extension's code sends its requests from such a page.
function fetchFromPage(page: Page) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const { signal: _signal, ...plainInit } = init ?? {};
    const result = await page.evaluate(async ([url, requestInit]) => {
      const response = await fetch(url, requestInit as RequestInit);
      return { status: response.status, headers: Array.from(response.headers.entries()), body: await response.text() };
    }, [String(input), plainInit] as const);
    return new Response(result.body || null, { status: result.status, headers: result.headers });
  };
}

// A store answering 403/429 to a plain request is refusing the CI machine, not saying it changed.
function skipIfBlocked(response: Response, store: string, skip: () => void): void {
  if (response.status !== 403 && response.status !== 429) return;
  warnSkipped(`${store} refused the canary (${response.status}); its check was skipped`);
  skip();
}

// Epic can let the canary's browser load its page and still refuse a request made from it (Dec 20 2026).
// The extension's readers turn that refusal into null or an error, so the check reads it here.
function refusalRecorder(fetchImpl: typeof fetch): { fetch: typeof fetch; refused: () => Response | undefined } {
  let refused: Response | undefined;
  return {
    fetch: async (input, init) => {
      const response = await fetchImpl(input, init);
      if (response.status === 403 || response.status === 429) refused = response;
      return response;
    },
    refused: () => refused,
  };
}

let epicFreeGameLinks: Promise<string[]> | null = null;

function loadEpicFreeGameLinks(): Promise<string[]> {
  epicFreeGameLinks ??= (async () => {
    const response = await storeFetch(EPIC_API_URL);
    expect(response.status, "Epic's free-games API status").toBe(200);
    const data = (await response.json()) as EpicSearchResponse;
    const elements = data?.data?.Catalog?.searchStore?.elements;
    expect(Array.isArray(elements), "Epic's free-games API has a game list").toBe(true);
    return partitionEpicPromotions(elements!).current.map((game) => formatEpicFreeGame(game, false).link);
  })();
  return epicFreeGameLinks;
}

describe('Epic', () => {
  it("free-games API lists this week's games with product links", async () => {
    const links = await loadEpicFreeGameLinks();

    expect(links.length, 'free games listed right now').toBeGreaterThan(0);
    for (const link of links) expect(epicProductKey(link), `product key of ${link}`).not.toBeNull();
  });

  it('a free game\'s page has the "Get" button and login marker the claim script reads', async (ctx) => {
    const [link] = await loadEpicFreeGameLinks();
    if (!link) ctx.skip();
    const page = await browser.newPage();
    try {
      const response = await page.goto(withEpicEnglishLocale(link), { waitUntil: 'domcontentloaded' });
      let doc = parseHtml(await page.content());
      const deadline = Date.now() + PAGE_HYDRATION_TIMEOUT_MS;
      // The nav's login marker hydrates separately from the buy button.
      const isSettled = () => (findEpicGetButton(doc, BUILT_IN_EPIC_LABELS) || isEpicGameOwned(doc, BUILT_IN_EPIC_LABELS)) && readEpicLoginState(doc) !== null;
      while (!isSettled() && Date.now() < deadline) {
        if (isBlockedPage(response?.status(), await page.title())) {
          warnSkipped(`Epic blocked the canary's browser (${response?.status()}, "${await page.title()}"); its page check was skipped`);
          ctx.skip();
        }
        await page.waitForTimeout(1_000);
        doc = parseHtml(await page.content());
      }

      // Signed out, a free game always offers "Get", under an age-rated one's date-of-birth gate too.
      expect(findEpicGetButton(doc, BUILT_IN_EPIC_LABELS), `"Get" button on ${link}; the page showed: ${describeEpicPage(readEpicPageContent(doc, BUILT_IN_EPIC_LABELS), doc)}`)
          .not.toBeNull();
      expect(readEpicLoginState(doc), 'egs-navigation isloggedin marker').toBe(false);
    } finally {
      await page.close();
    }
  });
});

// Epic's GraphQL and mobile store answer anything but a browser with 403 (Cloudflare);
// from the store's own page they answer as they do the extension.
async function onEpicStorePage(skip: () => void, check: (page: Page) => Promise<void>): Promise<void> {
  const page = await browser.newPage();
  try {
    const response = await page.goto(EPIC_GAMES_URL, { waitUntil: 'domcontentloaded' });
    if (isBlockedPage(response?.status(), await page.title())) {
      warnSkipped(`Epic blocked the canary's browser (${response?.status()}); its store check was skipped`);
      skip();
    }
    await check(page);
  } finally {
    await page.close();
  }
}

describe('Epic store search and mobile store', () => {
  // Passes with or without a -100% sale running; fails once Epic rejects
  // the query or answers without a game list.
  it('store search answers the free-sales query', async (ctx) => {
    await onEpicStorePage(ctx.skip, async (page) => {
      const recorder = refusalRecorder(fetchFromPage(page));
      const games = await fetchEpicFreeSales(recorder.fetch).catch((error: unknown) => {
        const refused = recorder.refused();
        if (refused) skipIfBlocked(refused, 'Epic', ctx.skip);
        throw error;
      });

      for (const game of games) expect(epicProductKey(game.link), `product key of ${game.link}`).not.toBeNull();
    });
  });

  // Without it a sale blocked in the user's country is claimed anyway and meets Epic's region gate (#153).
  it("store's front page names the visitor's country", async (ctx) => {
    await onEpicStorePage(ctx.skip, async (page) => {
      const recorder = refusalRecorder(fetchFromPage(page));
      const country = await fetchEpicVisitorCountry(recorder.fetch);
      const refused = recorder.refused();
      if (country === null && refused) skipIfBlocked(refused, 'Epic', ctx.skip);

      expect(country, 'x-egs-edge-ip-country').toMatch(/^[A-Z]{2}$/);
    });
  });

  // Every week so far has had one, with a free-to-play game in it besides
  // the giveaway; a missing shelf means the page changed.
  it("mobile store's discover page has the free-games shelf the parser reads", async (ctx) => {
    await onEpicStorePage(ctx.skip, async (page) => {
      for (const platform of EPIC_MOBILE_PLATFORMS) {
        const response = await fetchFromPage(page)(epicMobileDiscoverUrl(platform));
        skipIfBlocked(response, 'Epic', ctx.skip);
        expect(response.status, `${platform} discover page status`).toBe(200);
        const data = (await response.json()) as { data?: { type?: string }[] };
        expect(data.data?.some((module) => module?.type === 'freeGame'), `${platform} free-games shelf`).toBe(true);

        const games = parseEpicMobileGiveaways(data, platform, new Date());

        expect(games.length, `${platform} giveaways listed`).toBeGreaterThan(0);
        for (const game of games) expect(epicProductKey(game.link), `product key of ${game.link}`).not.toBeNull();
        // The store search drops mobile games by this slug shape alone.
        for (const game of games) {
          expect(isEpicMobileSlug(new URL(game.link).pathname.split('/').pop() ?? ''), `mobile slug shape of ${game.link}`).toBe(true);
        }
      }
    });
  });
});

describe('Steam', () => {
  it('search page has its result list and the header the login check reads', async (ctx) => {
    const response = await storeFetch(STEAM_GAMES_URL);
    skipIfBlocked(response, 'Steam', ctx.skip);
    expect(response.status).toBe(200);
    const html = await response.text();

    expect(hasSteamResultList(html), 'result list').toBe(true);
    expect(parseSteamLoginState(html), 'signed-out header').toBe(false);
    expect(parseSteamCountry(html), "the visitor's country, which the AI disclosure lookup needs").toMatch(/^[A-Z]{2}$/);
  });

  it('result rows still parse into games', async (ctx) => {
    const response = await storeFetch(STEAM_FREE_TO_PLAY_URL);
    skipIfBlocked(response, 'Steam', ctx.skip);
    expect(response.status).toBe(200);

    const html = await response.text();
    const games = parseSteamFreeGames(html) ?? [];
    const rows = [...parseHtml(html).querySelectorAll('#search_result_container a.search_result_row')];

    expect(games.length, 'parsed rows').toBeGreaterThan(0);
    expect(rows.some((row) => searchRowPrice(row) !== null), "a row's own price, which leaves out a game sold on another app's page (#350)").toBe(true);
    expect(games.every((game) => game.title && game.link.startsWith('https://store.steampowered.com/')), 'title and link per row').toBe(true);
    expect(games.every((game) => Array.isArray(game.traits?.tagIds)), "tag ids per row, which the skip rules read").toBe(true);
  });

  it("GetItems still gives a game's AI disclosure", async () => {
    const disclosures = await fetchSteamAiDisclosures([STEAM_AI_DISCLOSED_APP], 'US', storeFetch);

    expect(disclosures.get(STEAM_AI_DISCLOSED_APP), 'content_survey_ai_notes for ARC Raiders').toBe(true);
  });
});

describe('GOG', () => {
  // Exactly 401: the extension reads any other answer as "signed in", and a 403 here would
  // be the CI machine being refused.
  it('giveaway status answers a signed-out request with 401', async (ctx) => {
    const response = await storeFetch(GOG_STATUS_URL, { headers: { Accept: 'application/json' } });
    skipIfBlocked(response, 'GOG', ctx.skip);

    expect(response.status).toBe(401);
  });

  // The giveaway's game comes from here (the status only says whether it's claimed).
  // Passes with or without a giveaway running.
  it('homepage embeds the section data the giveaway parser reads', async (ctx) => {
    const response = await storeFetch(GOG_HOMEPAGE_URL);
    skipIfBlocked(response, 'GOG', ctx.skip);
    const html = await response.text();

    expect(() => parseGiveawayFromHomepage(html)).not.toThrow();
  });
});

describe('IndieGala', () => {
  // Can false-alarm on a week with no freebies at all, which hasn't been seen.
  it('freebies page lists freebies the parser recognises', async (ctx) => {
    const response = await storeFetch(INDIEGALA_FREEBIES_URL);
    skipIfBlocked(response, 'IndieGala', ctx.skip);

    const freebies = await fetchFreebies(async () => response);

    expect(freebies.length).toBeGreaterThan(0);
  });
});

const FAB_LISTINGS_URL = 'https://www.fab.com/i/listings/';
const FAB_STATES_URL = 'https://www.fab.com/i/users/me/listings-states?listing_ids=';
// Frostscape: a listing that exists, for the sign-in check in a period with nothing free.
const FAB_FIXTURE_UID = 'd998e898-995e-4287-a765-7f60df233438';
const FAB_MAX_LISTING_READS = 3;

type FabBlade = { response: Response; uids: string[] };

// One blade read for the three checks, so a run asks Fab once.
let fabBlade: Promise<FabBlade> | null = null;

// A 5xx or an HTML page fails with its status, not with a JSON SyntaxError.
async function readFabJson(response: Response, what: string): Promise<unknown> {
  const type = response.headers.get('content-type') ?? '';
  if (response.status !== 200 || !type.includes('json')) {
    throw new Error(`${what} answered ${response.status} (${type || 'no content type'})`);
  }
  return response.json();
}

function readFabBlade(): Promise<FabBlade> {
  fabBlade ??= (async () => {
    const response = await storeFetch(FAB_BLADE_URL, { headers: { Accept: 'application/json' } });
    if (response.status === 403 || response.status === 429) return { response, uids: [] };
    const games = parseFabFreeContent(await readFabJson(response, "Fab's free content list"));
    return { response, uids: games.flatMap((game) => fabListingUid(game.link) ?? []) };
  })();
  return fabBlade;
}

describe('Fab', () => {
  // An empty period parses to [], which is normal, so the licence check below proves the shape.
  it('lists the period with the parser the extension uses', async (ctx) => {
    const { response } = await readFabBlade();
    skipIfBlocked(response, 'Fab', ctx.skip);

    expect(response.status).toBe(200);
  });

  // Exactly 401, the only answer a claim reads as signed out. Only a 200 counts as signed in.
  it('answers listings-states signed out with 401', async (ctx) => {
    const { response: blade, uids } = await readFabBlade();
    skipIfBlocked(blade, 'Fab', ctx.skip);

    const response = await storeFetch(`${FAB_STATES_URL}${uids[0] ?? FAB_FIXTURE_UID}`, {
      headers: { Accept: 'application/json' },
    });
    skipIfBlocked(response, 'Fab', ctx.skip);

    expect(response.status).toBe(401);
  });

  // Only what a claim needs, read with the extension's own checks.
  it('gives each listed asset a readable price and a free licence with an offer id', async (ctx) => {
    const { response: blade, uids } = await readFabBlade();
    skipIfBlocked(blade, 'Fab', ctx.skip);
    if (uids.length === 0) {
      warnSkipped('Fab lists nothing free right now; its licence check was skipped');
      ctx.skip();
    }

    for (const uid of uids.slice(0, FAB_MAX_LISTING_READS)) {
      const response = await storeFetch(`${FAB_LISTINGS_URL}${uid}`, { headers: { Accept: 'application/json' } });
      skipIfBlocked(response, 'Fab', ctx.skip);
      const listing = await readFabJson(response, `Fab's listing ${uid}`);

      expect(readsAsFabListing(listing, uid), `a licence of ${uid} with a readable price`).toBe(true);
      expect(pickFreeOffer(listing, 'professional'), `a licence of ${uid} at discountedPrice 0 with an offer id`).not.toBeNull();
    }
  });
});

describe('Prime Gaming', () => {
  // Amazon answers a non-browser client with 418, so the lookup runs from a luna.amazon.com page.
  it('claims lookup answers a signed-out request', async (ctx) => {
    const page = await browser.newPage();
    try {
      const response = await page.goto(LUNA_CLAIMS_URL, { waitUntil: 'domcontentloaded' });
      if (isBlockedPage(response?.status(), await page.title())) {
        warnSkipped(`Amazon blocked the canary's browser (${response?.status()}); the Prime Gaming check was skipped`);
        ctx.skip();
      }

      const lookup = await fetchPrimeLookup(fetchFromPage(page));

      expect(lookup.status).toBe('signed-out');
      // List-only mode lists these for a signed-out user.
      expect(lookup.status === 'signed-out' && lookup.offers.length).toBeGreaterThan(0);
    } finally {
      await page.close();
    }
  });
});
