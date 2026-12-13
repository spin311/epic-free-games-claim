import {EPIC_GAMES_URL} from "@/entrypoints/utils/epicGames.ts";

// Epic's edge names the visitor's country, from the IP address, on its store pages' answers
// (not on /graphql's). Checked live Dec 13 2026.
export const EPIC_COUNTRY_HEADER = "x-egs-edge-ip-country";
// The search's games are listed without it, so it may not hold them up.
export const EPIC_COUNTRY_TIMEOUT_MS = 5_000;
const COUNTRY_CODE = /^[A-Z]{2}$/;

// Never rejects: without a country, games are claimed as before and a claim tab finds the region gate.
export async function fetchEpicVisitorCountry(
    fetchImpl: typeof fetch,
    timeoutMs: number = EPIC_COUNTRY_TIMEOUT_MS
): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      console.warn(`Epic's store didn't name the visitor's country within ${timeoutMs / 1000} s`);
      resolve(null);
    }, timeoutMs);
  });
  try {
    return await Promise.race([readVisitorCountry(fetchImpl), deadline]);
  } catch (error) {
    console.warn("Could not read the country Epic's store sees:", error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function readVisitorCountry(fetchImpl: typeof fetch): Promise<string | null> {
  const response = await fetchImpl(EPIC_GAMES_URL, { method: "HEAD" });
  const country = (response.headers.get(EPIC_COUNTRY_HEADER) ?? "").trim().toUpperCase();
  if (COUNTRY_CODE.test(country)) return country;
  console.warn(`Epic's store answered ${response.status} without the visitor's country`);
  return null;
}

// `blacklist` is an offer's countriesBlacklist from Epic's store search.
export function isBlockedInCountry(blacklist: unknown, country: string | null): boolean {
  return country !== null && Array.isArray(blacklist)
      && blacklist.some((code) => typeof code === "string" && code.toUpperCase() === country);
}
