import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {fetchEpicFreeSales} from "@/entrypoints/utils/epicStoreSearch.ts";
import {fetchEpicVisitorCountry} from "@/entrypoints/utils/epicRegion.ts";
import {
  EpicMobilePlatform,
  epicMobileStoreName,
  fetchEpicMobileGiveaways,
} from "@/entrypoints/utils/epicMobileGiveaways.ts";
import {classifyFailure} from "@/entrypoints/utils/health.ts";
import {NetworkError} from "@/entrypoints/utils/network.ts";

// The free games Epic's check adds to its curated list: publishers' -100% sales and mobile giveaways.

// One source's limit, retries and pages included: Epic's curated list is claimed only once the
// sources are in, so none may hold it up for long.
export const EPIC_EXTRA_TIMEOUT_MS = 15_000;

export type EpicExtraSource = {
  // Names the source in a failure ("Epic's store search: Failed to fetch").
  name: string;
  // Which stored games came from it, so they stay on show while it fails.
  lists: (game: FreeGame) => boolean;
  load: (fetchImpl: typeof fetch) => Promise<FreeGame[]>;
};

export type EpicExtras = { games: FreeGame[]; failures: unknown[]; failedSources: EpicExtraSource[] };

// Each mobile platform is a source of its own, so one failing (iOS is the likelier) still
// lists the other's.
export function epicExtraSources(
    extras: { searchSales: boolean; mobilePlatforms: readonly EpicMobilePlatform[] },
    now: Date,
    readCountry: (fetchImpl: typeof fetch) => Promise<string | null> = fetchEpicVisitorCountry
): EpicExtraSource[] {
  const sales: EpicExtraSource[] = extras.searchSales
      ? [{
        name: "Epic's store search",
        lists: (game) => game.epicSale === true,
        load: (fetchImpl) => fetchEpicFreeSales(fetchImpl, readCountry(fetchImpl)),
      }]
      : [];
  const mobile: EpicExtraSource[] = extras.mobilePlatforms.map((platform) => ({
    name: epicMobileStoreName(platform),
    lists: (game: FreeGame) => game.mobilePlatform === platform,
    load: (fetchImpl: typeof fetch) => fetchEpicMobileGiveaways(fetchImpl, platform, now),
  }));
  return [...sales, ...mobile];
}

// "Failed to fetch" alone wouldn't say which of Epic's requests failed; other failures already
// name it ("Epic's iOS store answered 400").
function namedFailure(error: unknown, name: string): unknown {
  if (classifyFailure(error) !== "network") return error;
  const message = error instanceof Error ? error.message : String(error);
  return new NetworkError(`${name}: ${message}`, { cause: error });
}

// The deadline aborts the source's requests (fetchWithRetry stops retrying on an aborted signal),
// and the race gives up on it even if something in it ignores the signal.
function loadWithin(source: EpicExtraSource, fetchImpl: typeof fetch, timeoutMs: number): Promise<FreeGame[]> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const timeout = new NetworkError(`no answer within ${timeoutMs / 1000} s`);
      controller.abort(timeout);
      reject(timeout);
    }, timeoutMs);
  });
  const bounded: typeof fetch = (input, init) => fetchImpl(input, { ...init, signal: controller.signal });
  return Promise.race([source.load(bounded), deadline]).finally(() => clearTimeout(timer));
}

// Every source at once; never rejects. What failed comes back, named, for
// the caller to report once the rest is listed.
export async function loadEpicExtraGames(
    sources: readonly EpicExtraSource[],
    fetchImpl: typeof fetch,
    timeoutMs: number = EPIC_EXTRA_TIMEOUT_MS
): Promise<EpicExtras> {
  const results = await Promise.allSettled(sources.map((source) => loadWithin(source, fetchImpl, timeoutMs)));
  return {
    games: results.flatMap((result) => result.status === "fulfilled" ? result.value : []),
    failures: results.flatMap((result, index) =>
        result.status === "rejected" ? [namedFailure(result.reason, sources[index].name)] : []),
    failedSources: sources.filter((_, index) => results[index].status === "rejected"),
  };
}

// An undated game behind a source that keeps failing would stay on show for good.
function isStillOn(game: unknown, now: Date): game is FreeGame {
  if (typeof game !== "object" || game === null) return false;
  const { title, link, endDate, platform } = game as Partial<FreeGame>;
  const end = typeof endDate === "string" ? Date.parse(endDate) : NaN;
  return platform === Platforms.Epic && typeof title === "string" && typeof link === "string" && end > now.getTime();
}

export function storedGamesStillOn(stored: unknown, now: Date): FreeGame[] {
  return Array.isArray(stored) ? stored.filter((game): game is FreeGame => isStillOn(game, now)) : [];
}

export function keptFromFailedSources(stored: readonly FreeGame[], failedSources: readonly EpicExtraSource[]): FreeGame[] {
  return stored.filter((game) => failedSources.some((source) => source.lists(game)));
}
