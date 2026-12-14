// @vitest-environment node
import {describe, expect, it} from "vitest";
import {Platforms} from "@/entrypoints/enums/platforms";
import {FreeGame} from "@/entrypoints/types/freeGame";
import {HIDDEN_GAMES_LIMIT, hideGame, isHiddenGame, isHiddenPrimeTitle, readHiddenGames, unhideGame} from "./hiddenGames";

function game(title: string, platform: Platforms = Platforms.Epic, link: string = `https://example.com/${title}`): FreeGame {
    return {title, platform, link, img: ""};
}

describe("readHiddenGames", () => {
    it("reads nothing stored as no hidden games", () => {
        expect(readHiddenGames(undefined)).toEqual([]);
        expect(readHiddenGames("x")).toEqual([]);
    });

    it("keeps only entries with a known store, a link and a title", () => {
        const stored = [
            {platform: Platforms.Steam, link: "https://a", title: "A"},
            {platform: "Itch", link: "https://b", title: "B"},
            {platform: Platforms.Epic, link: 3, title: "C"},
            null,
        ];
        expect(readHiddenGames(stored)).toEqual([{platform: Platforms.Steam, link: "https://a", title: "A"}]);
    });
});

describe("isHiddenGame", () => {
    it("matches the same store and link", () => {
        const hidden = hideGame([], game("Alpha"));
        expect(isHiddenGame(game("Alpha"), hidden)).toBe(true);
        expect(isHiddenGame(game("Beta"), hidden)).toBe(false);
        expect(isHiddenGame(game("Alpha", Platforms.Steam), hidden)).toBe(false);
    });

    // A store renaming a game must not bring it back to the runs.
    it("keeps a game hidden when its store renames it", () => {
        const hidden = hideGame([], game("Alpha", Platforms.Epic, "https://store.epicgames.com/en-US/p/alpha"));
        expect(isHiddenGame(game("Alpha: Deluxe", Platforms.Epic, "https://store.epicgames.com/en-US/p/alpha"), hidden)).toBe(true);
    });

    // Prime Gaming's in-place offers share the claims page's link.
    it("tells apart two Prime Gaming offers with the same link", () => {
        const claimsPage = "https://luna.amazon.com/claims/home";
        const hidden = hideGame([], game("Alpha", Platforms.PrimeGaming, claimsPage));
        expect(isHiddenGame(game("Beta", Platforms.PrimeGaming, claimsPage), hidden)).toBe(false);
    });
});

describe("hideGame", () => {
    it("adds a game once, with only what identifies it", () => {
        const listed: FreeGame = {...game("Alpha"), img: "x.png", description: "d"};
        const once = hideGame([], listed);
        expect(hideGame(once, game("Alpha"))).toEqual([{platform: Platforms.Epic, link: "https://example.com/Alpha", title: "Alpha"}]);
    });

    it("keeps the newest when the list is full", () => {
        let hidden = hideGame([], game("first"));
        for (let i = 0; i < HIDDEN_GAMES_LIMIT; i++) hidden = hideGame(hidden, game(`g${i}`));
        expect(hidden).toHaveLength(HIDDEN_GAMES_LIMIT);
        expect(isHiddenGame(game("first"), hidden)).toBe(false);
        expect(isHiddenGame(game(`g${HIDDEN_GAMES_LIMIT - 1}`), hidden)).toBe(true);
    });
});

describe("unhideGame", () => {
    it("removes only that game", () => {
        const hidden = hideGame(hideGame([], game("Alpha")), game("Beta"));
        expect(unhideGame(hidden, game("Alpha"))).toEqual([{platform: Platforms.Epic, link: "https://example.com/Beta", title: "Beta"}]);
    });
});

describe("isHiddenPrimeTitle", () => {
    it("matches a hidden Prime Gaming offer by its title", () => {
        const hidden = hideGame(hideGame([], game("Alpha", Platforms.PrimeGaming)), game("Beta"));
        expect(isHiddenPrimeTitle("Alpha", hidden)).toBe(true);
        expect(isHiddenPrimeTitle("Beta", hidden)).toBe(false);
        expect(isHiddenPrimeTitle(undefined, hidden)).toBe(false);
    });

    // The page's card title and the lookup's may differ in spacing and case.
    it("ignores spacing and case", () => {
        const hidden = hideGame([], game("Zoria: Age of Shattering", Platforms.PrimeGaming));
        expect(isHiddenPrimeTitle("  zoria:  AGE of Shattering ", hidden)).toBe(true);
    });
});
