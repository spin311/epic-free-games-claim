import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {fetchEpicFreeSales} from "@/entrypoints/utils/epicStoreSearch.ts";
import {
  EPIC_MOBILE_PLATFORMS,
  epicMobileStoreName,
  fetchEpicMobileGiveaways,
} from "@/entrypoints/utils/epicMobileGiveaways.ts";
import {classifyFailure} from "@/entrypoints/utils/health.ts";
import {NetworkError} from "@/entrypoints/utils/network.ts";

// The free games Epic's check adds to its curated list (see background's
// getEpicGamesList): publishers' -100% sales and Epic's mobile giveaways.

// How long one source may take, retries and every page included. Epic's
// curated list is claimed only once the sources are in, so none may hold it
// up for long, and a request that never answers must not hold it up at all.
export const EPIC_EXTRA_TIMEOUT_MS = 15_000;

export type EpicExtraSource = {
  // Names the source in a failure ("Epic's store search: Failed to fetch").
  name: string;
  load: (fetchImpl: typeof fetch) => Promise<FreeGame[]>;
};

export type EpicExtras = { games: FreeGame[]; failures: unknown[] };

// What resolveEpicExtras switched on. Each mobile platform is a source of
// its own, so one failing (iOS is the likelier) still lists the other's.
export function epicExtraSources(
    extras: { searchSales: boolean; checkMobile: boolean },
    now: Date
): EpicExtraSource[] {
  const sales: EpicExtraSource[] = extras.searchSales
      ? [{ name: "Epic's store search", load: (fetchImpl) => fetchEpicFreeSales(fetchImpl) }]
      : [];
  const mobile: EpicExtraSource[] = extras.checkMobile
      ? EPIC_MOBILE_PLATFORMS.map((platform) => ({
        name: epicMobileStoreName(platform),
        load: (fetchImpl: typeof fetch) => fetchEpicMobileGiveaways(fetchImpl, platform, now),
      }))
      : [];
  return [...sales, ...mobile];
}

// A failure to reach a source, named after it: "Failed to fetch" alone
// wouldn't say which of Epic's requests it was. Other failures already
// name it ("Epic's iOS store answered 400").
function namedFailure(error: unknown, name: string): unknown {
  if (classifyFailure(error) !== "network") return error;
  const message = error instanceof Error ? error.message : String(error);
  return new NetworkError(`${name}: ${message}`, { cause: error });
}

// Runs one source with its own deadline: its requests are cancelled then
// (fetchWithRetry stops retrying on an aborted signal), and the race gives it
// up even if something in it ignores the signal.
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
  };
}
