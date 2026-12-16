// What a user who has had the extension for a while keeps in storage.local, in the shapes the store version
// writes. The upgrade test stores it under that version, updates to the new build and checks every key is
// still there and unchanged. When a release starts storing a new key, add it here once that release is out.

const HOUR_MS = 60 * 60 * 1000;

export function longTimeUserState(now: Date): Record<string, unknown> {
  const hoursAgo = (hours: number) => new Date(now.getTime() - hours * HOUR_MS).toISOString();
  const inDays = (days: number) => new Date(now.getTime() + days * 24 * HOUR_MS).toISOString();
  const epicGame = {
    title: 'Release Check Game',
    platform: 'Epic Games',
    link: 'https://store.epicgames.com/en-US/p/release-check-game-1a2b3c',
    img: 'https://cdn1.epicgames.com/release-check.jpg',
    description: 'A game kept for the upgrade test.',
    startDate: hoursAgo(48),
    endDate: inDays(5),
  };
  return {
    // Settings the popup writes.
    active: true,
    claimFrequency: 'daily',
    claimHour: 18,
    steamCheck: false,
    epicCheck: true,
    epicSalesCheck: true,
    epicAndroidCheck: false,
    epicIosCheck: false,
    fabCheck: false,
    gogCheck: false,
    indieGalaCheck: false,
    indieGalaWheelCheck: false,
    primeGamingCheck: false,
    steamMinPositivePercent: 70,
    showFutureGames: false,
    visiblePlatforms: ['Epic Games', 'Steam'],
    activeTab: 'free-games',
    listOnly: false,
    // Run records. Last run today, so a daily run isn't due while the test runs.
    lastOpened: now.toISOString(),
    lastCheckAt: now.toISOString(),
    welcomePending: false,
    counter: 42,
    badgeSeenCounter: 40,
    epicGames: [epicGame],
    futureGames: [{ ...epicGame, title: 'Next Week Game', link: 'https://store.epicgames.com/en-US/p/next-week-game-4d5e6f', future: true, startDate: inDays(5), endDate: inDays(12) }],
    steamGames: [{ title: 'Owned Steam Game', platform: 'Steam', link: 'https://store.steampowered.com/app/400/', img: '', claimed: true }],
    fabGames: [],
    gogGames: [],
    indieGalaGames: [],
    primeGamingGames: [],
    epicClaimed: ['p/an-older-claim-9f8e7d'],
    epicUnavailable: [],
    epicClaimAttempts: { [epicGame.link]: hoursAgo(25) },
    steamClaimAttempts: { 'https://store.steampowered.com/app/400/': hoursAgo(25) },
    epicHealth: { lastOkAt: hoursAgo(1), lastError: null },
    steamHealth: {
      lastOkAt: hoursAgo(30),
      lastError: { problem: 'network', detail: "Steam's search page answered 503", at: hoursAgo(1), since: hoursAgo(26) },
    },
    epicLoggedIn: true,
    steamLoggedIn: false,
    pendingRedemptions: [{
      code: 'RELEASE-CHECK-CODE',
      platform: 'GOG',
      title: 'A Prime Gaming game',
      redeemUrl: 'https://www.gog.com/redeem/RELEASE-CHECK-CODE',
      addedAt: hoursAgo(72),
    }],
    seenGames: [`${epicGame.platform}|${epicGame.link}|${epicGame.title}`],
  };
}
