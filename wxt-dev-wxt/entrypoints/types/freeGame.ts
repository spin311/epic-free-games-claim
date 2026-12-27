import {Platforms} from "@/entrypoints/enums/platforms.ts";

// What a store tells about a game, for the skip rules. Missing means the store didn't say.
export type GameTraits = {
    // Steam's tag ids. Another store's own tags are stored as Steam's.
    tagIds?: number[];
    // The tags the store could have named, when its own don't cover all of the rules'.
    coveredTagIds?: number[];
    // Steam's content descriptor ids.
    contentDescriptorIds?: number[];
    // Share of positive reviews; null for a game Steam lists with no reviews.
    positivePercent?: number | null;
    // Reviews in all languages.
    reviewCount?: number;
    // When positivePercent was looked up: a day later it is asked again, as reviews come in.
    ratingAt?: string;
    // The developer wrote a generative AI disclosure for the store page.
    aiDisclosure?: boolean;
    // Not on Steam's own games: the Steam game with the same title, null when Steam has none.
    steamAppId?: number | null;
};

export type FreeGame = {
    title: string;
    platform: Platforms;
    link: string;
    img: string;
    description?: string;
    startDate?: string;
    endDate?: string;
    future?: boolean;
    // Whether this account already has it (unset when not known): the store's own record,
    // or for Epic and IndieGala a claim tab's confirmation.
    claimed?: boolean;
    // Epic only: a claim tab found Epic's region gate, or the store search's list blocks the game in
    // the visitor's country, so runs don't open it.
    unavailable?: boolean;
    // Prime Gaming only: the store the game goes to.
    store?: string;
    // Epic's mobile giveaways only: the platform this copy is for.
    mobilePlatform?: "android" | "ios";
    // Epic only: found by the store search's -100% sales, so a failed search keeps it on show.
    epicSale?: boolean;
    traits?: GameTraits;
}