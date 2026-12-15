import {FreeGame} from "@/entrypoints/types/freeGame.ts";

export type FreeGamesResponse = {
    freeGames: FreeGame[];
    loggedIn: boolean;
    // Steam's tab: the visitor's country, which the AI disclosure lookup needs.
    country?: string | null;
}