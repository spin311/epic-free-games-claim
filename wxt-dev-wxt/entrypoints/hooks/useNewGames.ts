import {useEffect, useRef, useState} from "react";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {getStorageItem, setStorageItem} from "@/entrypoints/hooks/useStorage.ts";
import {gameKey, rememberSeen, SEEN_GAMES_KEY} from "@/entrypoints/utils/newGames.ts";

export interface NewGames {
    isNew: (game: FreeGame) => boolean;
    count: number;
}

// The listed games this popup hadn't shown before it opened, or that a check
// found while it's open. Upcoming games are never new: they're news once
// they can be claimed. Until a record exists, none is, found while open or not.
export function useNewGames(games: readonly FreeGame[]): NewGames {
    // Read once, as the popup opens; null until then.
    const [seenBefore, setSeenBefore] = useState<ReadonlySet<string> | "all" | null>(null);
    const writes = useRef<Promise<unknown>>(Promise.resolve());
    const keys = games.filter((game) => !game.future).map(gameKey);
    const keysId = keys.join("\n");

    useEffect(() => {
        let isCurrent = true;
        getStorageItem<unknown>(SEEN_GAMES_KEY).then(
            (seen) => {
                if (!isCurrent) return;
                setSeenBefore(Array.isArray(seen) ? new Set(seen.filter((key) => typeof key === "string")) : "all");
            },
            (error: unknown) => console.error("Reading the games already seen failed:", error),
        );
        return () => {
            isCurrent = false;
        };
    }, []);

    // Only after the read above, which it would otherwise change. One write at
    // a time: the lists arrive one after another as the popup opens.
    useEffect(() => {
        if (seenBefore === null) return;
        writes.current = writes.current
            .then(async () => {
                const next = rememberSeen(await getStorageItem<unknown>(SEEN_GAMES_KEY), keys);
                if (next) await setStorageItem(SEEN_GAMES_KEY, next);
            })
            .catch((error: unknown) => console.error("Saving the games seen failed:", error));
    }, [seenBefore, keysId]);

    const isNew = (game: FreeGame) => !game.future && seenBefore instanceof Set && !seenBefore.has(gameKey(game));
    return {isNew, count: games.filter(isNew).length};
}
