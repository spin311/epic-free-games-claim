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
    // Whether this account already has it (unset when not known): Amazon's per-user state for Prime
    // Gaming, Steam's ownership list for Steam, a claim tab's confirmation for Epic and IndieGala.
    claimed?: boolean;
    // Epic only: a claim tab found Epic's region gate on it, so this account can't claim it.
    unavailable?: boolean;
    // Prime Gaming only: the store the game goes to.
    store?: string;
    // Epic's mobile giveaways only: the platform this copy is for.
    mobilePlatform?: "android" | "ios";
}