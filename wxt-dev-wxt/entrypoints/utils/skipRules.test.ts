import {describe, expect, it} from "vitest";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {FreeGame, GameTraits} from "@/entrypoints/types/freeGame.ts";
import {
    describeSkipReason,
    hasSkipRules,
    NO_SKIP_RULES,
    readSkipRules,
    SKIP_TAGS,
    skipReason,
    SkipRules,
} from "@/entrypoints/utils/skipRules.ts";

function steamGame(traits?: GameTraits, extra: Partial<FreeGame> = {}): FreeGame {
    return {title: "Game", platform: Platforms.Steam, link: "https://store.steampowered.com/app/1/", img: "", traits, ...extra};
}

const rules = (changes: Partial<SkipRules>): SkipRules => ({...NO_SKIP_RULES, ...changes});
const HORROR_ID = SKIP_TAGS.find((tag) => tag.key === "horror")!.steamTagId;

describe("skipReason", () => {
    it("skips nothing without rules", () => {
        expect(skipReason(steamGame({aiDisclosure: true, contentDescriptorIds: [2], tagIds: [HORROR_ID], positivePercent: 10}), NO_SKIP_RULES)).toBeNull();
    });

    it("skips a game with an AI disclosure when that rule is on", () => {
        expect(skipReason(steamGame({aiDisclosure: true}), rules({aiDisclosed: true}))).toEqual({rule: "ai"});
        expect(skipReason(steamGame({aiDisclosure: false}), rules({aiDisclosed: true}))).toBeNull();
    });

    it("skips a game with any of Steam's mature content descriptors", () => {
        for (const id of [1, 2, 3, 4, 5]) {
            expect(skipReason(steamGame({contentDescriptorIds: [id]}), rules({mature: true}))).toEqual({rule: "mature"});
        }
        expect(skipReason(steamGame({contentDescriptorIds: []}), rules({mature: true}))).toBeNull();
    });

    it("ignores descriptor ids that aren't mature content", () => {
        expect(skipReason(steamGame({contentDescriptorIds: [99]}), rules({mature: true}))).toBeNull();
    });

    it("skips a game rated below the minimum, and one Steam confirms has no reviews", () => {
        expect(skipReason(steamGame({positivePercent: 69}), rules({minPositivePercent: 70}))).toEqual({rule: "rating"});
        expect(skipReason(steamGame({positivePercent: null}), rules({minPositivePercent: 70}))).toEqual({rule: "rating"});
        expect(skipReason(steamGame({positivePercent: 70}), rules({minPositivePercent: 70}))).toBeNull();
    });

    it("skips a game carrying a chosen tag", () => {
        expect(skipReason(steamGame({tagIds: [19, HORROR_ID]}), rules({tags: ["horror"]}))).toEqual({rule: "tag", tag: "horror"});
        expect(skipReason(steamGame({tagIds: [19]}), rules({tags: ["horror"]}))).toBeNull();
    });

    it("never skips for what the store didn't tell", () => {
        const all = rules({aiDisclosed: true, mature: true, minPositivePercent: 90, tags: ["horror"]});
        expect(skipReason(steamGame(undefined), all)).toBeNull();
        expect(skipReason(steamGame({}), all)).toBeNull();
    });

    it("reads Steam's tag ids only for Steam games", () => {
        const epicGame = steamGame({tagIds: [HORROR_ID]}, {platform: Platforms.Epic});
        expect(skipReason(epicGame, rules({tags: ["horror"]}))).toBeNull();
    });

    it("gives no reason for a game already on the account", () => {
        expect(skipReason(steamGame({aiDisclosure: true}, {claimed: true}), rules({aiDisclosed: true}))).toBeNull();
    });

    // Hidden on the Free Games tab: never claimed, from any store, whatever the store told.
    it("skips a hidden game from any store, before any rule", () => {
        const epic: FreeGame = {title: "Alpha", platform: Platforms.Epic, link: "https://example.com/alpha", img: ""};
        const hidden = [{platform: Platforms.Epic, link: epic.link, title: "Alpha"}];
        expect(skipReason(epic, rules({hidden}))).toEqual({rule: "hidden"});
        expect(skipReason({...epic, link: "https://example.com/beta"}, rules({hidden}))).toBeNull();
        const steam = steamGame({aiDisclosure: true});
        expect(skipReason(steam, rules({aiDisclosed: true, hidden: [{platform: Platforms.Steam, link: steam.link, title: steam.title}]}))).toEqual({rule: "hidden"});
    });

    it("names the first rule that matches, in the order the settings show them", () => {
        const game = steamGame({aiDisclosure: true, contentDescriptorIds: [5], positivePercent: 10, tagIds: [HORROR_ID]});
        expect(skipReason(game, rules({mature: true, aiDisclosed: true, tags: ["horror"]}))).toEqual({rule: "ai"});
        expect(skipReason(game, rules({mature: true, tags: ["horror"]}))).toEqual({rule: "mature"});
    });
});

describe("readSkipRules", () => {
    it("reads nothing stored as no rules", () => {
        expect(readSkipRules({}, true)).toEqual(NO_SKIP_RULES);
    });

    it("reads the stored choices", () => {
        const stored = {skipAiDisclosed: true, skipMature: true, skipTags: ["horror", "anime"], steamMinPositivePercent: 70};
        expect(readSkipRules(stored, true)).toEqual({aiDisclosed: true, mature: true, tags: ["horror", "anime"], minPositivePercent: 70, hidden: []});
    });

    it("reads the games hidden on the Free Games tab", () => {
        const hidden = [{platform: Platforms.Epic, link: "https://example.com/alpha", title: "Alpha"}];
        expect(readSkipRules({hiddenGames: [...hidden, {title: "no link"}]}, true).hidden).toEqual(hidden);
    });

    it("leaves the AI rule off without access to Steam's API", () => {
        expect(readSkipRules({skipAiDisclosed: true}, false).aiDisclosed).toBe(false);
    });

    it("drops values it doesn't know", () => {
        const stored = {skipAiDisclosed: "yes", skipMature: 1, skipTags: ["horror", "nope", 3], steamMinPositivePercent: "70"};
        expect(readSkipRules(stored, true)).toEqual({...NO_SKIP_RULES, tags: ["horror"]});
    });
});

describe("hasSkipRules", () => {
    it("is false only when every rule is off", () => {
        expect(hasSkipRules(NO_SKIP_RULES)).toBe(false);
        expect(hasSkipRules(rules({tags: ["anime"]}))).toBe(true);
        expect(hasSkipRules(rules({minPositivePercent: 0}))).toBe(true);
    });

    // The Settings group is about rules; a hidden game is the card's choice.
    it("doesn't count hidden games as a rule", () => {
        expect(hasSkipRules(rules({hidden: [{platform: Platforms.Epic, link: "https://a", title: "A"}]}))).toBe(false);
    });
});

describe("describeSkipReason", () => {
    it("words each reason for the activity log and problem reports", () => {
        expect(describeSkipReason({rule: "ai"})).toBe("AI disclosure");
        expect(describeSkipReason({rule: "mature"})).toBe("mature content");
        expect(describeSkipReason({rule: "rating"})).toBe("rating");
        expect(describeSkipReason({rule: "tag", tag: "visualNovel"})).toBe("tag visualNovel");
        expect(describeSkipReason({rule: "hidden"})).toBe("hidden in the popup");
    });
});

describe("SKIP_TAGS", () => {
    it("has unique keys and Steam ids", () => {
        expect(new Set(SKIP_TAGS.map((tag) => tag.key)).size).toBe(SKIP_TAGS.length);
        expect(new Set(SKIP_TAGS.map((tag) => tag.steamTagId)).size).toBe(SKIP_TAGS.length);
    });
});
