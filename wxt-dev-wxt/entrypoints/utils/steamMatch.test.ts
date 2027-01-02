import { describe, expect, it } from "vitest";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import type { FreeGame } from "@/entrypoints/types/freeGame.ts";
import { NO_SKIP_RULES } from "@/entrypoints/utils/skipRules.ts";
import {
  fetchSteamTitleTraits, isSteamSearchPaused, matchKey, readSteamMatches, readSteamTitleTraits, type SteamMatches, steamTitleSearchUrl,
  titlesToLookUp, withSteamMatch, withSteamMatches,
} from "@/entrypoints/utils/steamMatch.ts";

const NOW = new Date("2026-12-25T12:00:00Z");
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();
const row = (appId: string, title: string, attributes = "", inner = "") =>
  `<a class="search_result_row" data-ds-appid="${appId}" ${attributes}><span class="title">${title}</span>${inner}</a>`;
const answer = (...rows: string[]) => ({ success: 1, results_html: rows.join(""), total_count: rows.length });
const game = (title: string, extra: Partial<FreeGame> = {}): FreeGame =>
  ({ title, platform: Platforms.Epic, link: `https://store.epicgames.com/p/${title}`, img: "", ...extra });
const rules = (changes: object) => ({ ...NO_SKIP_RULES, mature: true, ...changes });

describe("readSteamTitleTraits", () => {
  it("takes the row with the same title, however Steam writes its marks and dashes", () => {
    const found = answer(
      row("1", "Werewolf: The Apocalypse - Purgatory", 'data-ds-tagids="[1]"'),
      row("1342620", "Werewolf: The Apocalypse™ — Heart of the Forest", 'data-ds-tagids="[1742,3799]" data-ds-descids="[2,5]"'));
    expect(readSteamTitleTraits(found, "Werewolf: The Apocalypse - Heart of the Forest"))
      .toEqual({ steamAppId: 1342620, tagIds: [1742, 3799], contentDescriptorIds: [2, 5] });
  });

  it("matches accents, an ampersand and the extension's own platform endings", () => {
    expect(readSteamTitleTraits(answer(row("5", "Pokey &amp; Café")), "Pokey and Cafe (Android)").steamAppId).toBe(5);
  });

  it("reads the score and the count from the row's tooltip", () => {
    const summary = '<span class="search_review_summary positive" data-tooltip-html="Very Positive&lt;br&gt;87% of the 1,234 user reviews for this game are positive."></span>';
    expect(readSteamTitleTraits(answer(row("5", "Hue", "", summary)), "Hue")).toMatchObject({ positivePercent: 87, reviewCount: 1234 });
    expect(readSteamTitleTraits(answer(row("5", "Hue")), "Hue")).not.toHaveProperty("reviewCount");
  });

  it("passes over a bundle row, whose tags are several games'", () => {
    const found = answer(row("1030830,50130", "Mafia II", 'data-ds-tagids="[1]"'), row("1030830", "Mafia II", 'data-ds-tagids="[2]"'));
    expect(readSteamTitleTraits(found, "Mafia II")).toMatchObject({ steamAppId: 1030830, tagIds: [2] });
  });

  it("takes none of two games that share the title, and none of only similar ones", () => {
    expect(readSteamTitleTraits(answer(row("1", "Prey"), row("2", "PREY")), "Prey")).toEqual({ steamAppId: null });
    expect(readSteamTitleTraits(answer(row("1", "Hue 2")), "Hue")).toEqual({ steamAppId: null });
    expect(readSteamTitleTraits(answer(), "Hue")).toEqual({ steamAppId: null });
  });

  it("throws on an answer it can't read", () => {
    expect(() => readSteamTitleTraits(null, "Hue")).toThrow(/result list/);
    expect(() => readSteamTitleTraits({ results_html: "<p>new markup</p>", total_count: 3 }, "Hue")).toThrow(/readable/);
  });
});

describe("fetchSteamTitleTraits", () => {
  it("asks without cookies, in English", async () => {
    const asked: [string, RequestInit | undefined][] = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => { asked.push([url, init]); return Response.json(answer(row("5", "Hue"))); }) as typeof fetch;
    expect(await fetchSteamTitleTraits("Hue (iOS)", fetchImpl)).toMatchObject({ steamAppId: 5 });
    expect(asked).toEqual([[steamTitleSearchUrl("Hue"), { credentials: "omit" }]]);
    expect(asked[0][0]).toContain("term=Hue&");
    expect(asked[0][0]).toContain("l=english");
  });

  it.each([429, 403])("names a refusal (HTTP %i)", async (status) => {
    await expect(fetchSteamTitleTraits("Hue", async () => new Response("", { status }))).rejects.toThrow(`answered ${status}`);
  });
});

describe("titlesToLookUp", () => {
  const known = (days: number, steamAppId: number | null, extra: object = {}): SteamMatches => ({ hue: { at: ago(days), traits: { steamAppId, ...extra } } });
  const due = (matches: SteamMatches, changes = {}) => titlesToLookUp([game("Hue")], matches, rules(changes), NOW).length === 1;

  it("asks once per title, new ones first, and leaves claimed, upcoming, Steam and Fab ones", () => {
    const games = [game("Hue"), game("Zoria"), game("ZORIA", { platform: Platforms.GOG }), game("Owned", { claimed: true }), game("Later", { future: true }),
      game("On Steam", { platform: Platforms.Steam }), game("Asset", { platform: Platforms.Fab }), game("???")];
    expect(titlesToLookUp(games, known(2, null), rules({}), NOW).map(({ title }) => title)).toEqual(["Zoria", "Hue"]);
  });

  it("asks again after a day only when the answer may have changed for a rule", () => {
    expect(due(known(0.5, null))).toBe(false);
    expect(due(known(2, null))).toBe(true);
    expect(due(known(2, 5))).toBe(false);
    expect(due(known(0.5, 5), { minReviews: 50 })).toBe(false);
    expect(due(known(2, 5), { minReviews: 50 })).toBe(true);
    expect(due(known(2, 5), { minPositivePercent: 70 })).toBe(true);
  });

  it("asks again when an answer's date lies ahead", () => expect(due(known(-3, null))).toBe(true));
});

describe("stored matches", () => {
  it("drops what is old or broken", () => {
    const stored = { hue: { at: ago(1), traits: { steamAppId: 5 } }, old: { at: ago(15), traits: { steamAppId: 6 } }, bad: null, noTraits: { at: ago(1) }, noDate: { traits: {} } };
    expect(Object.keys(readSteamMatches(stored, NOW))).toEqual(["hue"]);
    for (const value of [null, "x", []]) expect(readSteamMatches(value, NOW)).toEqual({});
  });

  it("keeps the AI answer of the same Steam game when renewed", () => {
    const earlier: SteamMatches = { hue: { at: ago(2), traits: { steamAppId: 5, aiDisclosure: true } } };
    expect(withSteamMatch(earlier, "hue", { steamAppId: 5, tagIds: [1] }, NOW).hue.traits).toEqual({ steamAppId: 5, tagIds: [1], aiDisclosure: true });
    expect(withSteamMatch(earlier, "hue", { steamAppId: 6 }, NOW).hue.traits).toEqual({ steamAppId: 6 });
  });

  it("puts Steam's answer over the store's own, which fills the gaps", () => {
    const own = game("Hue", { platform: Platforms.GOG, traits: { tagIds: [9], coveredTagIds: [9], contentDescriptorIds: [3], reviewCount: 4 } });
    const withTags = withSteamMatches([own], { hue: { at: ago(0), traits: { steamAppId: 5, tagIds: [1667] } } })[0].traits;
    expect(withTags).toEqual({ tagIds: [1667], contentDescriptorIds: [3], reviewCount: 4, steamAppId: 5 });
    const notFound = withSteamMatches([own], { hue: { at: ago(0), traits: { steamAppId: null } } })[0].traits;
    expect(notFound).toEqual({ ...own.traits, steamAppId: null });
    expect(withSteamMatches([own], {})[0]).toBe(own);
  });

  it("gives Steam's own and Fab's games no key", () => {
    expect(matchKey(game("Hue", { platform: Platforms.Steam }))).toBeNull();
    expect(matchKey(game("Hue", { platform: Platforms.Fab }))).toBeNull();
    expect(matchKey(game("Hüe™!"))).toBe(matchKey(game("hue")));
  });
});

it("holds a pause for an hour at most", () => {
  expect(isSteamSearchPaused(new Date(NOW.getTime() + 60_000).toISOString(), NOW)).toBe(true);
  for (const value of [undefined, "x", ago(0), ago(-2)]) expect(isSteamSearchPaused(value, NOW)).toBe(false);
});
