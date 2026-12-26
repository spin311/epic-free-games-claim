import {useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import {HIDDEN_GAMES_KEY, HiddenGame, HideIdentity, hideGame, readHiddenGames, unhideGame} from "@/entrypoints/utils/hiddenGames.ts";
import {updateStorageItem} from "@/entrypoints/utils/storageQueue.ts";

// Each change starts from what is stored, one after another: a click before the popup has read the
// list, or two quick clicks, lose no hidden game. The popup is the only writer, so its own queue holds.
export function changeHiddenGames(change: (hidden: readonly HiddenGame[]) => HiddenGame[]): Promise<void> {
    return updateStorageItem<unknown>(HIDDEN_GAMES_KEY, (stored) => change(readHiddenGames(stored))).then(
        () => undefined,
        (error: unknown) => console.error("Saving hidden games failed:", error),
    );
}

export function useHiddenGames() {
    const hidden = readHiddenGames(useStorageValue<unknown>(HIDDEN_GAMES_KEY));
    return {
        hidden,
        hide: (game: HideIdentity) => changeHiddenGames((current) => hideGame(current, game)),
        unhide: (game: HideIdentity) => changeHiddenGames((current) => unhideGame(current, game)),
    };
}
