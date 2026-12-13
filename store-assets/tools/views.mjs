// The popup states the store images show, shared by capture.mjs (Chrome) and
// capture_firefox.py (Firefox, which reads them as JSON: node views.mjs).
import fs from "node:fs";
import * as showcase from "./showcaseGames.mjs";

// The release whose What's new card counts as seen, so no view shows the card.
const WHATS_NEW_SOURCE = new URL("../../wxt-dev-wxt/entrypoints/utils/whatsNew.ts", import.meta.url);
const WHATS_NEW_VERSION = fs.readFileSync(WHATS_NEW_SOURCE, "utf8").match(/WHATS_NEW_VERSION = "([^"]+)"/)?.[1];
if (!WHATS_NEW_VERSION) throw new Error("WHATS_NEW_VERSION not found in entrypoints/utils/whatsNew.ts");

const GAMES = {
    epicGames: showcase.epicGames,
    futureGames: showcase.futureGames,
    primeGamingGames: showcase.primeGamingGames,
    steamGames: showcase.steamGames,
    indieGalaGames: showcase.indieGalaGames,
    gogGames: [],
};

// A long-time user: every store on and signed in, the prompts already answered.
export const BASE = {
    ...GAMES,
    active: true,
    counter: 128,
    claimFrequency: "daily",
    claimHour: 18,
    steamCheck: true, epicCheck: true, gogCheck: true,
    indieGalaCheck: true, indieGalaWheelCheck: true,
    primeGamingCheck: true, primeGamingClaimAmazonGames: true, primeGamingClaimEpic: true, primeGamingClaimGog: true,
    steamLoggedIn: true, epicLoggedIn: true, gogLoggedIn: true, indieGalaLoggedIn: true, primeGamingLoggedIn: true,
    primeGamingHasPrime: true,
    steamMinPositivePercent: 70,
    showFutureGames: true,
    reviewPrompt: "rated", reviewPromptAnsweredAt: 1, sponsorPrompt: "dismissed",
    whatsNewSeen: WHATS_NEW_VERSION,
};

// How much of the popup a view's scrollTo fills, in popup px: all of it (Chrome and
// Firefox cap a popup at 600 px), since source/layout.js shows the whole popup.
export const SHOWN_POPUP_HEIGHT = 600;

// name -> storage on top of BASE, the elements a screenshot can focus on (data-focus),
// and (scrollTo) an element to scroll to the bottom of the popup, as a user would.
export const VIEWS = {
    "popup-games": {
        data: { activeTab: "free-games" },
        targets: { filter: ".filter-bar", store: ".game-card:nth-child(3) .game-meta" },
    },
    "popup-library": {
        data: { activeTab: "free-games", visiblePlatforms: ["Epic Games"], epicClaimed: ["p/death-stranding"] },
        targets: { until: ".game-meta", upcoming: ".game-card.future", library: ".game-claimed" },
    },
    "popup-settings": {
        data: { activeTab: "main", primeGamingCheck: false, epicLoggedIn: false },
        targets: {
            switch: ".switch", schedule: ".schedule-row", rating: "#steam-review-threshold",
            // The notice above the tabs: a store's own "Log in" falls below the image in longer languages.
            login: ".sign-in-notice",
        },
    },
    "popup-prime": {
        // Prime Gaming's section is last, below the 600 px in every language.
        data: { activeTab: "main", steamCheck: false, epicCheck: false, indieGalaCheck: false },
        targets: { grid: ".option-grid", prime: ".platform-group:last-child .login-status" },
        scrollTo: ".platform-group:last-child",
    },
    "popup-pending": {
        data: {
            activeTab: "free-games",
            pendingRedemptions: [showcase.pendingRedemption],
        },
        targets: { actions: ".pending-redemption-actions" },
    },
};

// Fill the popup's storage with BASE plus the view's own values.
export function viewStorage(view) {
    return { ...BASE, ...view.data };
}

if (process.argv[1] === import.meta.filename) {
    console.log(JSON.stringify(Object.fromEntries(Object.entries(VIEWS).map(([name, view]) => [
        name, { storage: viewStorage(view), targets: view.targets, scrollTo: view.scrollTo ?? null, shownHeight: SHOWN_POPUP_HEIGHT },
    ]))));
}
