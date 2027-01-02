import type { ListedGame } from "@/android-app/listing.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import type { FreeGame, GameTraits } from "@/entrypoints/types/freeGame.ts";
import { wait } from "@/entrypoints/utils/helpers.ts";
import { StoreRefusedError } from "@/entrypoints/utils/network.ts";
import { NO_SKIP_RULES, SKIP_TAGS, skipReason, type SkipTag } from "@/entrypoints/utils/skipRules.ts";
import {
    fetchSteamTitleTraits, MAX_FAILED_SEARCHES_IN_A_ROW, matchKey, readSteamMatches, STEAM_SEARCH_TIMEOUT_MS, type SteamMatches,
    titlesToLookUp, withSteamMatch, withSteamMatches,
} from "@/entrypoints/utils/steamMatch.ts";
import { parseSteamAppId } from "@/entrypoints/utils/steamReviews.ts";
import { readSteamAiDisclosures } from "@/entrypoints/utils/steamTraits.ts";

// What the app's filters and skip rules know about a game, all of it from Steam: its own games, and the other
// stores' games it sells under the same title.

// Steam answered 429 after about 100 quick requests (Dec 2026).
const SPACING_MS = 1_500;
const TIME_LIMIT_MS = 75_000;

export interface GameDetails {
    // False when Steam has no single game with the title. A game Steam didn't answer about has no details at all.
    isOnSteam: boolean;
    tags: SkipTag[];
    mature: boolean;
    // Missing while Steam hasn't told.
    ai?: boolean;
    percent?: number;
    reviews?: number;
}

export interface DetailsInput {
    games: ListedGame[];
    matches: unknown;
    details: Record<string, GameDetails>;
}

export interface DetailsOutput {
    details: Record<string, GameDetails>;
    matches: SteamMatches;
    // Steam turned the app away: it is left alone for a while.
    refused: boolean;
}

type Known = Pick<GameDetails, "ai" | "percent" | "reviews">;

const asFreeGame = ({ title, platform, link, future, traits }: ListedGame): FreeGame => ({ title, platform, link, img: "", future, traits: traits ?? undefined });

async function searchTitles(games: readonly FreeGame[], known: SteamMatches, now: Date): Promise<Pick<DetailsOutput, "matches" | "refused">> {
    const startedAt = Date.now();
    let matches = known;
    let failedInARow = 0;
    const due = titlesToLookUp(games, known, NO_SKIP_RULES, now);
    for (const [index, { key, title }] of due.entries()) {
        if (Date.now() - startedAt > TIME_LIMIT_MS) break;
        if (index > 0) await wait(SPACING_MS);
        try {
            const traits = await fetchSteamTitleTraits(title, (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(STEAM_SEARCH_TIMEOUT_MS) }));
            matches = withSteamMatch(matches, key, traits, now);
            failedInARow = 0;
        } catch (error) {
            console.warn(`Steam's title search failed for ${title}:`, error);
            if (error instanceof StoreRefusedError) return { matches, refused: true };
            if (++failedInARow >= MAX_FAILED_SEARCHES_IN_A_ROW) break;
        }
    }
    return { matches, refused: false };
}

// Without a country Steam answers nothing. The search asks for the same one.
function itemsUrl(appIds: readonly number[]): string {
    const input = {
        ids: appIds.map((appid) => ({ appid })),
        context: { language: "english", country_code: "US" },
        data_request: { include_extra_details: true, include_reviews: true },
    };
    return `https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`;
}

function readReviews(item: unknown): Pick<GameDetails, "percent" | "reviews"> {
    const summary = (item as { reviews?: { summary_filtered?: { review_count?: unknown; percent_positive?: unknown } } } | null)?.reviews?.summary_filtered;
    const { review_count: reviews, percent_positive: percent } = summary ?? {};
    return typeof reviews === "number" && typeof percent === "number" ? { reviews, percent } : {};
}

// One request for all the games. A failed one leaves what was known before.
async function fetchItems(appIds: readonly number[]): Promise<ReadonlyMap<number, Known>> {
    if (appIds.length === 0) return new Map();
    try {
        const response = await fetch(itemsUrl(appIds), { signal: AbortSignal.timeout(STEAM_SEARCH_TIMEOUT_MS) });
        if (!response.ok) throw new Error(`Steam's GetItems answered HTTP ${response.status}`);
        const data: unknown = await response.json();
        const disclosures = readSteamAiDisclosures(data);
        const items = (data as { response: { store_items: { appid: number }[] } }).response.store_items;
        const reviews = new Map(items.map((item) => [item?.appid, readReviews(item)]));
        return new Map([...disclosures].map(([appId, ai]) => [appId, { ai, ...reviews.get(appId) }]));
    } catch (error) {
        console.warn("Steam's game details failed:", error);
        return new Map();
    }
}

function describe(game: FreeGame, traits: GameTraits, known: Known): GameDetails {
    return {
        isOnSteam: true,
        tags: SKIP_TAGS.filter(({ steamTagId }) => traits.tagIds?.includes(steamTagId)).map(({ key }) => key),
        mature: skipReason({ ...game, traits }, { ...NO_SKIP_RULES, mature: true }) !== null,
        ...known,
    };
}

const nothingOnSteam: GameDetails = { isOnSteam: false, tags: [], mature: false };

function knownBefore(details: GameDetails | undefined): Known {
    return Object.fromEntries((["ai", "percent", "reviews"] as const).flatMap((key) => details?.[key] == null ? [] : [[key, details[key]]]));
}

// Never throws: a game Steam doesn't answer about is left as it was.
export async function lookUpDetails(input: DetailsInput, now: Date = new Date()): Promise<DetailsOutput> {
    const listed = input.games.filter((game) => !game.future).map((game) => ({ id: game.id, game: asFreeGame(game) }));
    const { matches, refused } = await searchTitles(listed.map(({ game }) => game), readSteamMatches(input.matches, now), now);

    const answered = listed.flatMap(({ id, game }) => {
        const isSteam = game.platform === Platforms.Steam;
        const key = matchKey(game);
        if (!isSteam && (key === null || !matches[key])) return [];
        const [{ traits = {} }] = withSteamMatches([game], matches);
        return [{ id, game, traits, appId: isSteam ? parseSteamAppId(game.link) : traits.steamAppId ?? null }];
    });
    const items = await fetchItems([...new Set(answered.flatMap(({ appId }) => appId ?? []))]);

    const found = answered.map(({ id, game, traits, appId }) => {
        if (appId === null) return [id, nothingOnSteam] as const;
        const rowReviews = traits.reviewCount !== undefined && typeof traits.positivePercent === "number"
            ? { percent: traits.positivePercent, reviews: traits.reviewCount } : {};
        return [id, describe(game, traits, { ...rowReviews, ...knownBefore(input.details[id]), ...items.get(appId) })] as const;
    });
    const kept = listed.flatMap(({ id }) => input.details[id] ? [[id, input.details[id]] as const] : []);
    return { details: Object.fromEntries([...kept, ...found]), matches, refused };
}
