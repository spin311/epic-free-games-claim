import {describe, expect, it, vi} from "vitest";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {FreeGame, GameTraits} from "@/entrypoints/types/freeGame.ts";
import {
    fetchSteamAiDisclosures,
    parseSteamCountry,
    readSteamAiDisclosures,
    steamItemsUrl,
    withSteamTraits,
} from "@/entrypoints/utils/steamTraits.ts";

function game(appId: number, traits?: GameTraits, extra: Partial<FreeGame> = {}): FreeGame {
    return {title: `App ${appId}`, platform: Platforms.Steam, link: `https://store.steampowered.com/app/${appId}/X/`, img: "", traits, ...extra};
}

const json = (body: unknown, status = 200) => ({ok: status < 400, status, json: async () => body} as unknown as Response);

describe("withSteamTraits", () => {
    const NOW = new Date("2026-12-13T12:00:00Z");
    const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 60 * 60_000).toISOString();

    it("keeps what an earlier listing looked up, under the fresh row's ids", async () => {
        const previous = [game(1, {tagIds: [9], positivePercent: 80, ratingAt: hoursAgo(2), aiDisclosure: true})];
        const result = await withSteamTraits([game(1, {tagIds: [19], contentDescriptorIds: []})], previous, {}, NOW);
        expect(result.games[0].traits).toEqual({tagIds: [19], contentDescriptorIds: [], positivePercent: 80, ratingAt: hoursAgo(2), aiDisclosure: true});
    });

    // As the rating gate did when it looked the score up at each day's claim.
    it("asks again for a rating a day old, no reviews included", async () => {
        const rating = vi.fn(async (_appId: number) => 75);
        const previous = [game(1, {positivePercent: 40, ratingAt: hoursAgo(25)}), game(2, {positivePercent: null, ratingAt: hoursAgo(24)}), game(3, {positivePercent: 50})];
        const result = await withSteamTraits([game(1, {}), game(2, {}), game(3, {})], previous, {rating}, NOW);
        expect(rating.mock.calls.map(([appId]) => appId)).toEqual([1, 2, 3]);
        expect(result.games.map((entry) => entry.traits?.positivePercent)).toEqual([75, 75, 75]);
        expect(result.games[0].traits?.ratingAt).toBe(NOW.toISOString());
    });

    it("looks up the rating of each game not on the account that lacks one", async () => {
        const rating = vi.fn(async (appId: number) => (appId === 2 ? null : 65));
        const games = [game(1, {}), game(2, {}), game(3, {positivePercent: 90}), game(4, {}, {claimed: true})];
        const result = await withSteamTraits(games, [], {rating});
        expect(result.games.map((entry) => entry.traits?.positivePercent)).toEqual([65, null, 90, undefined]);
        expect(rating.mock.calls.map(([appId]) => appId)).toEqual([1, 2]);
        expect(result.failures).toEqual([]);
    });

    it("leaves a rating unknown when its lookup fails, and says so", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const rating = vi.fn(async (appId: number) => {
            if (appId === 1) throw new Error("page down");
            return 70;
        });
        const result = await withSteamTraits([game(1, {}), game(2, {})], [], {rating});
        expect(result.games.map((entry) => entry.traits?.positivePercent)).toEqual([undefined, 70]);
        expect(result.failures).toEqual(["the rating lookup failed for 1 game"]);
    });

    it("asks for every missing AI disclosure in one request", async () => {
        const aiDisclosures = vi.fn(async () => new Map([[1, true], [2, false]]));
        const games = [game(1, {}), game(2, {}), game(3, {}), game(4, {aiDisclosure: false}), game(5, {}, {claimed: true})];
        const result = await withSteamTraits(games, [], {aiDisclosures});
        expect(aiDisclosures).toHaveBeenCalledTimes(1);
        expect(aiDisclosures).toHaveBeenCalledWith([1, 2, 3]);
        expect(result.games.map((entry) => entry.traits?.aiDisclosure)).toEqual([true, false, undefined, false, undefined]);
    });

    it("leaves the AI disclosures unknown when Steam doesn't answer", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const aiDisclosures = vi.fn(async (): Promise<Map<number, boolean>> => {
            throw new Error("HTTP 500");
        });
        const result = await withSteamTraits([game(1, {})], [], {aiDisclosures});
        expect(result.games[0].traits?.aiDisclosure).toBeUndefined();
        expect(result.failures).toEqual(["the AI disclosure lookup failed"]);
    });

    it("looks nothing up when no rule needs it", async () => {
        const result = await withSteamTraits([game(1, {tagIds: [1]})], [], {});
        expect(result.games[0].traits).toEqual({tagIds: [1]});
    });

    it("never asks about a link without an app id", async () => {
        const rating = vi.fn(async () => 50);
        const odd = {...game(1, {}), link: "https://store.steampowered.com/sub/123/"};
        await withSteamTraits([odd], [], {rating});
        expect(rating).not.toHaveBeenCalled();
    });

    it("changes none of the games it was given", async () => {
        const games = [game(1, {tagIds: [1]})];
        const copy = structuredClone(games);
        await withSteamTraits(games, [], {rating: async () => 10});
        expect(games).toEqual(copy);
    });
});

describe("readSteamAiDisclosures", () => {
    // The shape Steam's GetItems answered with on Dec 13 2026, cut down.
    it("is true for a game with the developer's AI notes and false for one without", () => {
        const answer = {response: {store_items: [
            {appid: 1808500, success: 1, extra_details: {content_survey_ai_notes: "During the development process, we may use AI-based tools."}},
            {appid: 1300710, success: 1, extra_details: {vetted: true}},
            {appid: 7, success: 1, extra_details: {content_survey_ai_notes: "  "}},
        ]}};
        expect(readSteamAiDisclosures(answer)).toEqual(new Map([[1808500, true], [1300710, false], [7, false]]));
    });

    it("leaves out items Steam couldn't give details for", () => {
        const answer = {response: {store_items: [{id: 1, success: 15}, {appid: 2, success: 1}]}};
        expect(readSteamAiDisclosures(answer)).toEqual(new Map());
    });

    it("throws on an answer of another shape", () => {
        expect(() => readSteamAiDisclosures({response: {}})).toThrow();
        expect(() => readSteamAiDisclosures(null)).toThrow();
    });
});

describe("fetchSteamAiDisclosures", () => {
    it("throws when Steam answers with an error", async () => {
        await expect(fetchSteamAiDisclosures([1], "US", async () => json({}, 503))).rejects.toThrow(/503/);
    });

    it("asks for the extra details in the visitor's country", async () => {
        const fetcher = vi.fn(async (_url: string) => json({response: {store_items: []}}));
        await fetchSteamAiDisclosures([10, 20], "SI", fetcher);
        const input = JSON.parse(new URL(fetcher.mock.calls[0][0]).searchParams.get("input_json") ?? "");
        expect(input).toEqual({
            ids: [{appid: 10}, {appid: 20}],
            context: {language: "english", country_code: "SI"},
            data_request: {include_extra_details: true},
        });
    });

    it("sends no request without games", async () => {
        const fetcher = vi.fn();
        expect(await fetchSteamAiDisclosures([], "US", fetcher)).toEqual(new Map());
        expect(fetcher).not.toHaveBeenCalled();
    });
});

describe("steamItemsUrl", () => {
    it("is Steam's GetItems on api.steampowered.com", () => {
        expect(steamItemsUrl([1], "US").startsWith("https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=")).toBe(true);
    });
});

describe("parseSteamCountry", () => {
    it("reads the country from the page's config", () => {
        const html = `<div id="application_config" style="display: none;" data-config="{&quot;EUNIVERSE&quot;:1,&quot;LANGUAGE&quot;:&quot;english&quot;,&quot;COUNTRY&quot;:&quot;SI&quot;}"></div>`;
        expect(parseSteamCountry(html)).toBe("SI");
    });

    it("is null without one", () => {
        expect(parseSteamCountry("<div></div>")).toBeNull();
        expect(parseSteamCountry(`<div id="application_config" data-config="not json"></div>`)).toBeNull();
        expect(parseSteamCountry(`<div id="application_config" data-config="{&quot;COUNTRY&quot;:&quot;&lt;b&gt;&quot;}"></div>`)).toBeNull();
    });
});
