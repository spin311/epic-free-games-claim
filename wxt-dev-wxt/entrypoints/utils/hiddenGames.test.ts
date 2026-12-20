// @vitest-environment node
import {describe, expect, it} from "vitest";
import {Platforms} from "@/entrypoints/enums/platforms";
import {FreeGame} from "@/entrypoints/types/freeGame";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {HIDDEN_GAMES_LIMIT, hideGame, isHiddenGame, readHiddenGames, shownInFreeGames, unhideGame} from "./hiddenGames";

function game(title: string, platform: Platforms = Platforms.Epic, link: string = `https://example.com/${title}`): FreeGame {
    return {title, platform, link, img: ""};
}

describe("readHiddenGames", () => {
    it("reads nothing stored as no hidden games", () => {
        expect(readHiddenGames(undefined)).toEqual([]);
        expect(readHiddenGames("x")).toEqual([]);
    });

    it("keeps only entries with a known store and a title", () => {
        const stored = [
            {platform: Platforms.Steam, link: "https://a", title: "A"},
            {platform: "Itch", link: "https://b", title: "B"},
            {platform: Platforms.Epic, link: 3, title: "C"},
            {platform: Platforms.GOG, link: "", title: "D"},
            null,
        ];
        expect(readHiddenGames(stored)).toEqual([
            {platform: Platforms.Steam, link: "https://a", title: "A"},
            {platform: Platforms.GOG, link: "", title: "D"},
        ]);
    });
});

describe("isHiddenGame", () => {
    it("matches the same store and link", () => {
        const hidden = hideGame([], game("Alpha"));
        expect(isHiddenGame(game("Alpha"), hidden)).toBe(true);
        expect(isHiddenGame(game("Beta"), hidden)).toBe(false);
        expect(isHiddenGame(game("Alpha", Platforms.Steam), hidden)).toBe(false);
    });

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

    it("keeps the newest 2000 entries", () => {
        const many = Array.from({length: 2000}, (_, i) => ({platform: Platforms.Steam, link: `l${i}`, title: `t${i}`}));
        expect(HIDDEN_GAMES_LIMIT).toBe(2000);
        expect(hideGame(many, {platform: Platforms.Epic, link: "x", title: "X"})).toHaveLength(2000);
        expect(hideGame(many, {platform: Platforms.Epic, link: "x", title: "X"})[0].link).toBe("l1");
    });

    it("stores no link as an empty string", () => {
        expect(hideGame([], {platform: Platforms.Steam, title: "Celeste"})).toEqual([{platform: Platforms.Steam, link: "", title: "Celeste"}]);
    });

    it("keeps entries for games no longer listed", () => {
        expect(readHiddenGames(hideGame([], {platform: Platforms.Fab, link: "l", title: "T"}))).toHaveLength(1);
    });
});

describe("matching without a link", () => {
    it("matches by platform and title when either side has no link", () => {
        const hidden = hideGame([], {platform: Platforms.Steam, title: "Celeste"});
        expect(isHiddenGame({platform: Platforms.Steam, link: undefined, title: "Celeste"}, hidden)).toBe(true);
        expect(isHiddenGame({platform: Platforms.Steam, link: "https://store.steampowered.com/app/1/", title: "Celeste"}, hidden)).toBe(true);
        expect(isHiddenGame({platform: Platforms.Epic, link: undefined, title: "Celeste"}, hidden)).toBe(false);
    });

    it("tells two linked games with one title apart by link", () => {
        const hidden = hideGame([], {platform: Platforms.Steam, link: "https://store.steampowered.com/app/1/", title: "Celeste"});
        expect(isHiddenGame({platform: Platforms.Steam, link: "https://store.steampowered.com/app/2/", title: "Celeste"}, hidden)).toBe(false);
    });

    it("hides one Prime Gaming offer of several sharing a link", () => {
        const shared = "https://luna.amazon.com/claims/home";
        const hidden = hideGame([], {platform: Platforms.PrimeGaming, link: shared, title: "A"});
        expect(isHiddenGame({platform: Platforms.PrimeGaming, link: shared, title: "B"}, hidden)).toBe(false);
    });
});

describe("unhideGame", () => {
    it("removes only that game", () => {
        const hidden = hideGame(hideGame([], game("Alpha")), game("Beta"));
        expect(unhideGame(hidden, game("Alpha"))).toEqual([{platform: Platforms.Epic, link: "https://example.com/Beta", title: "Beta"}]);
    });
});

// The popup's "new" count reads this too, so a hidden game is never counted as new.
describe("shownInFreeGames", () => {
    it("keeps the stores the chips show and leaves hidden games out", () => {
        const games = [game("A", Platforms.Steam), game("B", Platforms.Steam), game("C", Platforms.Epic), game("D", Platforms.GOG)];
        const hidden = [{platform: Platforms.Steam, link: "https://example.com/B", title: "B"}];

        expect(shownInFreeGames(games, [Platforms.Steam, Platforms.Epic], hidden).map((g) => g.title)).toEqual(["A", "C"]);
        expect(shownInFreeGames(games, [Platforms.Steam, Platforms.Epic, Platforms.GOG], []).map((g) => g.title)).toEqual(["A", "B", "C", "D"]);
    });
});

// Hiding is display only: a hidden game is still claimed and notified.
describe("the background", () => {
    it("never reads the hidden games list", () => {
        const source = readFileSync(fileURLToPath(new URL("../background.ts", import.meta.url)), "utf8");

        expect(source).not.toContain("HIDDEN_GAMES_KEY");
        expect(source).not.toMatch(/["'`]hiddenGames["'`]/);
    });
});
