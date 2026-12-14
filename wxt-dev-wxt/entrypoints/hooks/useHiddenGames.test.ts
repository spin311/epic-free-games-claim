// @vitest-environment node
import {beforeEach, describe, expect, it} from "vitest";
import {fakeBrowser} from "wxt/testing";
import {getStorageItem, setStorageItem} from "@/entrypoints/hooks/useStorage.ts";
import {Platforms} from "@/entrypoints/enums/platforms";
import {FreeGame} from "@/entrypoints/types/freeGame";
import {HIDDEN_GAMES_KEY, hideGame, unhideGame} from "@/entrypoints/utils/hiddenGames";
import {changeHiddenGames} from "./useHiddenGames";

const game = (title: string): FreeGame => ({title, platform: Platforms.Steam, link: `https://store.steampowered.com/app/${title}/`, img: ""});
const entry = (title: string) => ({platform: Platforms.Steam, link: `https://store.steampowered.com/app/${title}/`, title});

beforeEach(() => {
    fakeBrowser.reset();
});

describe("changeHiddenGames", () => {
    // A click before the popup has read the list must not overwrite what is stored.
    it("starts from what is stored", async () => {
        await setStorageItem(HIDDEN_GAMES_KEY, [entry("1")]);

        await changeHiddenGames((hidden) => hideGame(hidden, game("2")));

        expect(await getStorageItem(HIDDEN_GAMES_KEY)).toEqual([entry("1"), entry("2")]);
    });

    it("keeps both of two quick clicks", async () => {
        await Promise.all([
            changeHiddenGames((hidden) => hideGame(hidden, game("1"))),
            changeHiddenGames((hidden) => hideGame(hidden, game("2"))),
        ]);

        expect(await getStorageItem(HIDDEN_GAMES_KEY)).toEqual([entry("1"), entry("2")]);
    });

    it("unhides one game and keeps the rest", async () => {
        await setStorageItem(HIDDEN_GAMES_KEY, [entry("1"), entry("2")]);

        await changeHiddenGames((hidden) => unhideGame(hidden, game("1")));

        expect(await getStorageItem(HIDDEN_GAMES_KEY)).toEqual([entry("2")]);
    });
});
