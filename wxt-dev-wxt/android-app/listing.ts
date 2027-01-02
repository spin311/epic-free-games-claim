import { type DetailsInput, lookUpDetails } from "@/android-app/gameDetails.ts";
import { APP_PLATFORMS, type AppPlatform } from "@/android-app/stores.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { FreeGame, type GameTraits } from "@/entrypoints/types/freeGame.ts";
import type { EpicSearchResponse } from "@/entrypoints/types/epicGame.ts";
import { cardImageUrl } from "@/entrypoints/utils/cardImage.ts";
import { epicExtraSources, loadEpicExtraGames } from "@/entrypoints/utils/epicExtras.ts";
import {
    EPIC_API_URL, epicProductKey, formatEpicFreeGame, mergeEpicGames, partitionEpicPromotions, withEpicEnglishLocale,
} from "@/entrypoints/utils/epicGames.ts";
import { EPIC_COUNTRY_TIMEOUT_MS, fetchEpicVisitorCountry } from "@/entrypoints/utils/epicRegion.ts";
import type { EpicMobilePlatform } from "@/entrypoints/utils/epicMobileGiveaways.ts";
import { hasEnded } from "@/entrypoints/utils/gameDates.ts";
import { fetchGiveaway } from "@/entrypoints/utils/gogGiveaway.ts";
import { classifyFailure, type HealthProblem } from "@/entrypoints/utils/health.ts";
import { fetchFreebies } from "@/entrypoints/utils/indieGalaGiveaway.ts";
import { assertStoreOk, fetchWithRetry, StoreChangedError, StoreRefusedError } from "@/entrypoints/utils/network.ts";
import { gamesToNotify, nextNotifiedRecord, noticeableGames } from "@/entrypoints/utils/newGameNotice.ts";
import { gameKey } from "@/entrypoints/utils/newGames.ts";
import { platformLabel } from "@/entrypoints/utils/popupText.ts";
import { fetchPrimeLookup, LUNA_CLAIMS_URL } from "@/entrypoints/utils/primeGamingApi.ts";
import { detectExternalPlatform } from "@/entrypoints/utils/primeGamingGiveaway.ts";
import { hasSteamResultList, parseSteamFreeGames, STEAM_GAMES_URL, steamPausedUntil } from "@/entrypoints/utils/steamGames.ts";

// The Android app's daily check: runs in QuickJS (prelude.js), with every request made by the app.

const REQUEST_TIMEOUT_MS = 60_000;

// What the app shows and keeps. `id` stays the same between checks: the app's claimed marks use it.
export interface ListedGame {
    id: string;
    title: string;
    platform: Platforms;
    storeLabel: string;
    link: string;
    claimLink: string;
    // False for a Prime Gaming offer whose store the page script doesn't know.
    canClaim: boolean;
    image: string;
    startDate?: string;
    endDate?: string;
    future: boolean;
    unavailable: boolean;
    // Which of Epic's extra sources listed it: kept only while that one is on and doesn't answer.
    source?: string;
    // What the user can leave out within a store: which of Epic's lists it is on, or the store a Prime Gaming offer is for.
    type?: string;
    // Only from Steam, whose list tells them. The other stores' games are looked up there (gameDetails.ts).
    traits?: Pick<GameTraits, "tagIds" | "contentDescriptorIds">;
}

export interface CheckInput {
    stores: readonly Platforms[];
    extras: { sales: boolean; android: boolean; ios: boolean };
    // The lists of the last check, kept for a store that doesn't answer now.
    lists: Partial<Record<Platforms, ListedGame[]>>;
    // Null before the first check, which announces nothing.
    notified: string[] | null;
    claimed: readonly string[];
    // When Steam last refused its list (a 403), in milliseconds. It is then left alone for a day.
    steamRefusedAt?: number | null;
}

export interface CheckOutput {
    lists: Partial<Record<Platforms, ListedGame[]>>;
    problems: Partial<Record<Platforms, { problem: HealthProblem; detail: string }>>;
    newGames: { id: string; title: string; storeLabel: string }[];
    notified: string[];
    steamRefusedAt: number | null;
    // Where Epic's store sees the phone. Null when it didn't say.
    country: string | null;
}

type StoreCheck = {
    games: FreeGame[];
    failure?: unknown;
    sourceOf?: ReadonlyMap<string, string>;
    failedSources?: ReadonlySet<string>;
    typeOf?: (game: FreeGame) => string;
    country?: string | null;
};

function storeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    return fetchWithRetry(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
}

// Its store refuses some addresses (a VPN's, seen Jan 1 2027), and its sign-in site names the country there too.
const EPIC_LOCATION_URL = "https://www.epicgames.com/id/api/location";

async function fetchEpicCountry(): Promise<string | null> {
    const country = await fetchEpicVisitorCountry(storeFetch);
    if (country !== null) return country;
    try {
        const response = await fetch(EPIC_LOCATION_URL, { signal: AbortSignal.timeout(EPIC_COUNTRY_TIMEOUT_MS) });
        const answer = (await response.json()) as { country?: unknown } | null;
        return typeof answer?.country === "string" && /^[A-Z]{2}$/.test(answer.country) ? answer.country : null;
    } catch (error) {
        console.warn("Epic's sign-in site didn't name the country either:", error);
        return null;
    }
}

async function checkEpic(extras: CheckInput["extras"], now: Date): Promise<StoreCheck> {
    const mobilePlatforms: EpicMobilePlatform[] = [
        ...(extras.android ? ["android" as const] : []),
        ...(extras.ios ? ["ios" as const] : []),
    ];
    const country = fetchEpicCountry();
    // Only the store search says where a game isn't sold, the weekly ones too, so it is asked with the sales off as well.
    const sources = epicExtraSources({ searchSales: true, mobilePlatforms }, now, () => country);
    const isWanted = (game: FreeGame) => extras.sales || game.epicSale !== true;
    const extrasLoading = Promise.all(sources.map(async (source) =>
        ({ name: source.name, isSearch: source === sources[0], ...await loadEpicExtraGames([source], storeFetch) })));
    const response = assertStoreOk(await storeFetch(EPIC_API_URL), "Epic's free-games API");
    const elements = ((await response.json()) as EpicSearchResponse)?.data?.Catalog?.searchStore?.elements;
    if (!Array.isArray(elements)) throw new StoreChangedError("Epic's free-games API answered without a game list");

    const { current, future } = partitionEpicPromotions(elements);
    const loaded = await extrasLoading;
    const curated = current.map((game) => formatEpicFreeGame(game, false));
    const curatedIds = new Set(curated.map(gameId));
    const failed = loaded.filter(({ failures, isSearch }) => failures.length > 0 && (extras.sales || !isSearch));
    return {
        games: [
            ...mergeEpicGames(curated, loaded.flatMap(({ games }) => games)).filter(isWanted),
            ...future.map((game) => formatEpicFreeGame(game, true)),
        ],
        failure: failed[0]?.failures[0],
        sourceOf: new Map(loaded.flatMap(({ name, games }) => games.map((game) => [gameId(game), name] as const))
            .filter(([id]) => !curatedIds.has(id))),
        failedSources: new Set(failed.map(({ name }) => name)),
        typeOf: (game) => curatedIds.has(gameId(game)) ? "weekly" : game.mobilePlatform ?? (game.epicSale ? "sales" : "weekly"),
        country: await country,
    };
}

function isSteamPaused(refusedAt: number | null, now: Date): boolean {
    return refusedAt !== null && steamPausedUntil(new Date(refusedAt).toISOString(), now) !== null;
}

async function checkSteam(refusedAt: number | null, now: Date): Promise<StoreCheck> {
    if (isSteamPaused(refusedAt, now)) throw new StoreRefusedError("Steam refused a check before, so it is not asked now");
    const html = await assertStoreOk(await storeFetch(STEAM_GAMES_URL), "Steam's search page").text();
    if (!hasSteamResultList(html)) throw new StoreChangedError("Steam's search page has no result list");
    return { games: parseSteamFreeGames(html) ?? [] };
}

async function checkGog(): Promise<StoreCheck> {
    const { game } = await fetchGiveaway(storeFetch);
    return { games: game ? [game] : [] };
}

// Without the user's cookies the lookup always reads signed out, and still carries the offers.
async function checkPrime(): Promise<StoreCheck> {
    const lookup = await fetchPrimeLookup(storeFetch);
    return { games: "offers" in lookup ? lookup.offers.map((offer) => offer.game) : [] };
}

function checkStore(platform: AppPlatform, input: CheckInput, now: Date): Promise<StoreCheck> {
    switch (platform) {
        case Platforms.Epic:
            return checkEpic(input.extras, now);
        case Platforms.Steam:
            return checkSteam(input.steamRefusedAt ?? null, now);
        case Platforms.GOG:
            return checkGog();
        case Platforms.IndieGala:
            return fetchFreebies(storeFetch).then((freebies) => ({ games: freebies.map((freebie) => freebie.game) }));
        case Platforms.PrimeGaming:
            return checkPrime();
    }
}

function canClaim(game: FreeGame): boolean {
    if (game.platform !== Platforms.PrimeGaming || game.link === LUNA_CLAIMS_URL) return true;
    return detectExternalPlatform(game.link) !== null;
}

function gameId(game: FreeGame): string {
    const epicKey = game.platform === Platforms.Epic ? epicProductKey(game.link) : null;
    if (epicKey) return `${game.platform}|${epicKey}`;
    // Epic's unrevealed games share one address, and often one title.
    return game.future && game.startDate ? `${gameKey(game)}|${game.startDate}` : gameKey(game);
}

// The app's list needs each id once. The first stays: Epic's current games come before its upcoming ones, and a game
// its store search already lists as free can still be upcoming in the other list.
export function uniqueById(games: readonly ListedGame[]): ListedGame[] {
    return games.filter((game, i) => games.findIndex(({ id }) => id === game.id) === i);
}

export function toListedGame(game: FreeGame): ListedGame {
    const image = cardImageUrl(game.img);
    return {
        id: gameId(game),
        title: game.title,
        platform: game.platform,
        storeLabel: platformLabel(game),
        link: game.link,
        claimLink: withEpicEnglishLocale(game.link),
        canClaim: canClaim(game),
        // The extension's own icon stands for "no image"; the app draws its own.
        image: image.startsWith("https://") ? image : "",
        ...(game.startDate ? { startDate: game.startDate } : {}),
        ...(game.endDate ? { endDate: game.endDate } : {}),
        future: game.future === true,
        unavailable: game.unavailable === true,
        ...(game.store ? { type: game.store } : {}),
        ...(game.traits ? { traits: game.traits } : {}),
    };
}

function describeFailure(error: unknown): { problem: HealthProblem; detail: string } {
    return { problem: classifyFailure(error) ?? "changed", detail: error instanceof Error ? error.message : String(error) };
}

// Epic's extra sources fail on their own: the games a failed one listed before stay until they end.
function keptFromLastCheck(
    previous: readonly ListedGame[], listed: readonly ListedGame[], failedSources: ReadonlySet<string>, now: Date,
): ListedGame[] {
    // A game the failed source listed as free stays free, though another source still has it as upcoming.
    const ids = new Set(listed.filter((game) => !game.future).map((game) => game.id));
    return previous.filter((game) => game.source !== undefined && failedSources.has(game.source)
        && !ids.has(game.id) && !hasEnded(game as unknown as FreeGame, now));
}

export async function check(input: CheckInput, now: Date = new Date()): Promise<CheckOutput> {
    const platforms = APP_PLATFORMS.filter((platform) => input.stores.includes(platform));
    const results = await Promise.allSettled(platforms.map((platform) => checkStore(platform, input, now)));

    const lists: CheckOutput["lists"] = {};
    const problems: CheckOutput["problems"] = {};
    const found: FreeGame[] = [];
    let steamRefusedAt: number | null = null;
    let country: string | null = null;
    results.forEach((result, index) => {
        const platform = platforms[index];
        const previous = input.lists[platform] ?? [];
        if (result.status === "rejected") {
            lists[platform] = previous;
            problems[platform] = describeFailure(result.reason);
            if (platform === Platforms.Steam && result.reason instanceof StoreRefusedError) {
                const earlier = input.steamRefusedAt ?? null;
                steamRefusedAt = isSteamPaused(earlier, now) ? earlier : now.getTime();
            }
            return;
        }
        const { games, failure, sourceOf, failedSources = new Set(), typeOf } = result.value;
        found.push(...games);
        country ??= result.value.country ?? null;
        const listed = uniqueById(games.map((game) => {
            const listedGame = toListedGame(game);
            const source = sourceOf?.get(listedGame.id);
            return { ...listedGame, ...(source ? { source } : {}), ...(typeOf ? { type: typeOf(game) } : {}) };
        }));
        lists[platform] = uniqueById([
            ...listed.filter((game) => !game.future), ...keptFromLastCheck(previous, listed, failedSources, now), ...listed.filter((game) => game.future),
        ]);
        if (failure !== undefined) problems[platform] = describeFailure(failure);
    });

    const claimed = new Set(input.claimed);
    const noticeable = noticeableGames(found, (game) => claimed.has(gameId(game)), now);
    return {
        lists,
        problems,
        newGames: gamesToNotify(noticeable, input.notified).map(toListedGame)
            .map(({ id, title, storeLabel }) => ({ id, title, storeLabel })),
        notified: nextNotifiedRecord(input.notified, noticeable),
        steamRefusedAt,
        country,
    };
}

// Text in, text out: the engine passes no objects between Kotlin and the script.
export async function runCheck(inputJson: string): Promise<string> {
    return JSON.stringify(await check(JSON.parse(inputJson) as CheckInput));
}

export async function runDetails(inputJson: string): Promise<string> {
    return JSON.stringify(await lookUpDetails(JSON.parse(inputJson) as DetailsInput));
}
