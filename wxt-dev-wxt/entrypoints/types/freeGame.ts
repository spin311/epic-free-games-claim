import {Platforms} from "@/entrypoints/enums/platforms.ts";

export type FreeGame = {
    title: string;
    platform: Platforms;
    link: string;
    img: string;
    description?: string;
    startDate?: string;
    endDate?: string;
    future?: boolean;
    // Whether this account already has it (unset when not known): Amazon's
    // own per-user state for Prime Gaming, Steam's ownership list for Steam,
    // and a claim tab's confirmation for Epic and IndieGala (see
    // withEpicClaimStatus, withIndieGalaClaimStatus).
    claimed?: boolean;
    // Epic only: a claim tab found Epic's region gate on it, so this account
    // can't claim it (see EPIC_UNAVAILABLE_KEY).
    unavailable?: boolean;
    // Prime Gaming only: the store the game goes to.
    store?: string;
    // Epic's mobile giveaways only: the platform this copy is for.
    mobilePlatform?: "android" | "ios";
}