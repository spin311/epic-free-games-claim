// Store images show only titles that really were given away through the store each card
// names (sources below). The dates are illustrative; art is each game's Steam header image.

const steamHeader = (appId) => `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`;

// Epic's offers run from 2 days before the capture, so the popup shows them as current
// on any capture day (it hides an offer that has ended).
const DAY_MS = 24 * 60 * 60 * 1000;
const today = new Date();
const captureDay = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate(), 16);
const epicDay = (offset) => new Date(captureDay + offset * DAY_MS).toISOString();

// Free on Epic: GTA V, then Civilization VI the week after (so it's the "upcoming" one),
// in May 2020; Death Stranding in Dec 2022.
export const epicGames = [
    {
        title: "Grand Theft Auto V",
        platform: "Epic Games",
        link: "https://store.epicgames.com/en-US/p/grand-theft-auto-v",
        img: steamHeader(271590),
        description: "Three very different criminals, one city. Pull off heists across Los Santos and Blaine County, then take it online.",
        startDate: epicDay(-2),
        endDate: epicDay(5),
    },
    {
        title: "Death Stranding",
        platform: "Epic Games",
        link: "https://store.epicgames.com/en-US/p/death-stranding",
        img: steamHeader(1190460),
        description: "Hideo Kojima's journey across a broken America: reconnect its last cities, one delivery at a time.",
        startDate: epicDay(-2),
        endDate: epicDay(5),
    },
];

export const futureGames = [
    {
        title: "Sid Meier's Civilization VI",
        platform: "Epic Games",
        link: "https://store.epicgames.com/en-US/p/sid-meiers-civilization-vi",
        img: steamHeader(289070),
        description: "Build an empire to stand the test of time, from the first city to the space race.",
        startDate: epicDay(5),
        endDate: epicDay(12),
        future: true,
    },
];

// Prime Gaming gave these and Fallout: New Vegas as GOG codes in October 2025.
export const primeGamingGames = [
    {
        title: "Fallout 3: Game of the Year Edition",
        platform: "Prime Gaming",
        store: "GOG",
        link: "https://luna.amazon.com/claims/home",
        img: steamHeader(22370),
    },
    {
        title: "XCOM 2",
        platform: "Prime Gaming",
        store: "GOG",
        link: "https://luna.amazon.com/claims/home",
        img: steamHeader(268500),
    },
];

// Free to keep on Steam in Sega's #StayHomeSaveLives giveaway, April 2020.
export const steamGames = [
    {
        title: "Total War: SHOGUN 2",
        platform: "Steam",
        link: "https://store.steampowered.com/app/34330/",
        img: steamHeader(34330),
    },
];

// Real IndieGala freebies, read with the extension's own parser.
export const indieGalaGames = [
    {
        title: "My Darkest Witch",
        platform: "IndieGala",
        link: "https://freebies.indiegala.com/my-darkest-witch",
        img: "https://www.indiegalacdn.com/imgs/devs/freebies/products/9303ce41-bad2-40e2-8b3f-728d85fcb2dc/prodmain/1761983673.png",
    },
    {
        title: "Last Room",
        platform: "IndieGala",
        link: "https://freebies.indiegala.com/last-room",
        img: "https://www.indiegalacdn.com/imgs/devs/freebies/products/f48e776f-acb0-4e07-b6f7-a3a43cc6c8a8/prodmain/1761152904.png",
    },
];

// For the pending-redemption screenshot; the code is made up.
export const pendingRedemption = {
    title: "Fallout: New Vegas Ultimate Edition",
    platform: "GOG",
    code: "7K2Q-MX4D-PN8R-W3ZT",
    redeemUrl: "https://www.gog.com/redeem/7K2QMX4DPN8RW3ZT",
};
