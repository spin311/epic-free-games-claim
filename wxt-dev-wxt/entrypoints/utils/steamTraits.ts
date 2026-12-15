import {parse} from "node-html-parser";
import {FreeGame, GameTraits} from "@/entrypoints/types/freeGame.ts";
import {Fetcher, parseSteamAppId} from "@/entrypoints/utils/steamReviews.ts";

const STEAM_ITEMS_URL = "https://api.steampowered.com/IStoreBrowseService/GetItems/v1/";

// GetItems answers an empty response without a country.
export function steamItemsUrl(appIds: readonly number[], country: string): string {
    const input = {
        ids: appIds.map((appid) => ({appid})),
        context: {language: "english", country_code: country},
        data_request: {include_extra_details: true},
    };
    return `${STEAM_ITEMS_URL}?input_json=${encodeURIComponent(JSON.stringify(input))}`;
}

// The search page's config names the visitor's country.
export function parseSteamCountry(html: string): string | null {
    return readSteamCountry(parse(html).querySelector("#application_config")?.getAttribute("data-config"));
}

export function readSteamCountry(config: string | null | undefined): string | null {
    if (!config) return null;
    try {
        const country: unknown = (JSON.parse(config) as Record<string, unknown>)?.COUNTRY;
        return typeof country === "string" && /^[A-Z]{2}$/.test(country) ? country : null;
    } catch {
        return null;
    }
}

// content_survey_ai_notes is the developer's own text, there only when they disclosed using
// generative AI. An item without extra details tells nothing.
export function readSteamAiDisclosures(data: unknown): Map<number, boolean> {
    const items: unknown = (data as {response?: {store_items?: unknown}} | null)?.response?.store_items;
    if (!Array.isArray(items)) throw new Error("Steam's GetItems answered in an unexpected shape");
    const disclosures = new Map<number, boolean>();
    for (const item of items) {
        const details: unknown = item?.extra_details;
        if (item?.success !== 1 || typeof item.appid !== "number" || typeof details !== "object" || details === null) continue;
        const notes: unknown = (details as Record<string, unknown>).content_survey_ai_notes;
        disclosures.set(item.appid, typeof notes === "string" && notes.trim() !== "");
    }
    return disclosures;
}

export async function fetchSteamAiDisclosures(appIds: readonly number[], country: string, fetcher: Fetcher): Promise<Map<number, boolean>> {
    if (appIds.length === 0) return new Map();
    const response = await fetcher(steamItemsUrl(appIds, country));
    if (!response.ok) throw new Error(`Steam's GetItems answered HTTP ${response.status}`);
    return readSteamAiDisclosures(await response.json());
}

// Each is set only while a rule needs it.
export interface SteamTraitLookups {
    rating?: (appId: number) => Promise<number | null>;
    aiDisclosures?: (appIds: number[]) => Promise<Map<number, boolean>>;
}

export interface SteamTraitsResult {
    games: FreeGame[];
    // For the activity log: a failed lookup skips nothing, so the games it covers are claimed.
    failures: string[];
}

function withTraits(game: FreeGame, traits: GameTraits): FreeGame {
    return {...game, traits: {...game.traits, ...traits}};
}

const RATING_MAX_AGE_MS = 24 * 60 * 60_000;

function isFreshRating(traits: GameTraits, now: Date): boolean {
    const at = Date.parse(traits.ratingAt ?? "");
    return traits.positivePercent !== undefined && now.getTime() - at < RATING_MAX_AGE_MS;
}

// Each lookup costs a request, so it is kept while the game is listed: a disclosure for good,
// a rating for a day, since a new game's reviews come in during its giveaway.
function carriedOver(game: FreeGame, previous: readonly FreeGame[], now: Date): FreeGame {
    const earlier = previous.find((entry) => entry?.link === game.link)?.traits;
    if (!earlier) return game;
    const kept: GameTraits = {
        ...(isFreshRating(earlier, now) && {positivePercent: earlier.positivePercent, ratingAt: earlier.ratingAt}),
        ...(earlier.aiDisclosure !== undefined && {aiDisclosure: earlier.aiDisclosure}),
    };
    return {...game, traits: {...kept, ...game.traits}};
}

function needing(games: readonly FreeGame[], has: (traits: GameTraits) => boolean): Map<string, number> {
    const wanted = new Map<string, number>();
    for (const game of games) {
        const appId = parseSteamAppId(game.link);
        if (game.claimed !== true && appId !== null && !has(game.traits ?? {})) wanted.set(game.link, appId);
    }
    return wanted;
}

async function lookUpRatings(games: FreeGame[], rating: NonNullable<SteamTraitLookups["rating"]>, failures: string[], now: Date): Promise<FreeGame[]> {
    const wanted = needing(games, (traits) => traits.positivePercent !== undefined);
    const answers = new Map<string, number | null>();
    let failed = 0;
    await Promise.all([...wanted].map(async ([link, appId]) => {
        try {
            answers.set(link, await rating(appId));
        } catch (e) {
            failed++;
            console.warn(`Steam's rating lookup failed for app ${appId}:`, e);
        }
    }));
    if (failed > 0) failures.push(`the rating lookup failed for ${failed} ${failed === 1 ? "game" : "games"}`);
    const ratingAt = now.toISOString();
    return games.map((game) => answers.has(game.link) ? withTraits(game, {positivePercent: answers.get(game.link), ratingAt}) : game);
}

async function lookUpAiDisclosures(games: FreeGame[], aiDisclosures: NonNullable<SteamTraitLookups["aiDisclosures"]>, failures: string[]): Promise<FreeGame[]> {
    const wanted = needing(games, (traits) => traits.aiDisclosure !== undefined);
    if (wanted.size === 0) return games;
    try {
        const answers = await aiDisclosures([...wanted.values()]);
        return games.map((game) => {
            const appId = wanted.get(game.link);
            const disclosed = appId === undefined ? undefined : answers.get(appId);
            return disclosed === undefined ? game : withTraits(game, {aiDisclosure: disclosed});
        });
    } catch (e) {
        console.warn("Steam's AI disclosure lookup failed:", e);
        failures.push("the AI disclosure lookup failed");
        return games;
    }
}

// Never throws: a failed lookup leaves that trait unknown, which skips nothing.
export async function withSteamTraits(games: readonly FreeGame[], previous: readonly FreeGame[], lookups: SteamTraitLookups, now: Date = new Date()): Promise<SteamTraitsResult> {
    const failures: string[] = [];
    let result = games.map((game) => carriedOver(game, previous, now));
    if (lookups.rating) result = await lookUpRatings(result, lookups.rating, failures, now);
    if (lookups.aiDisclosures) result = await lookUpAiDisclosures(result, lookups.aiDisclosures, failures);
    return {games: result, failures};
}
