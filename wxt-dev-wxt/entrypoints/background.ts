import { INSTALL_STORE_ORIGINS, isSafari } from "@/entrypoints/utils/safari.ts";
import {MessageRequest} from "@/entrypoints/types/messageRequest.ts";
import {getStorageItem, getStorageItems, setStorageItem, setStorageItems} from "@/entrypoints/hooks/useStorage.ts";
import {CLAIMED_VISIBLE_PLATFORMS_KEY, VISIBLE_PLATFORMS_KEY, withStoreShown} from "@/entrypoints/utils/platformFilter.ts";
import {updateStorageItem} from "@/entrypoints/utils/storageQueue.ts";
import {addListedClaims, readListedGames, recordConfirmedClaim, startClaimHistory} from "@/entrypoints/utils/confirmedClaims.ts";
import {CLAIM_HISTORY_KEY, parseClaimConfirmed} from "@/entrypoints/utils/claimHistory.ts";
import {stashMicrosoftCode, takeMicrosoftCode} from "@/entrypoints/utils/microsoftRedeemStash.ts";
import {dropPendingRedemption, PENDING_REDEMPTIONS_STORAGE_KEY, readPendingRedemption, savePendingRedemption} from "@/entrypoints/utils/pendingRedemptions.ts";
import {isStoreListingLink} from "@/entrypoints/utils/storeLinks.ts";
import {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {readCounter, withTimeout} from "@/entrypoints/utils/helpers.ts";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import {ClaimFrequency, ClaimFrequencyMinutes} from "@/entrypoints/enums/claimFrequency.ts";
import {
  hasSteamResultList,
  parseSteamFreeGames,
  parseSteamLoginState,
  STEAM_CLAIM_ATTEMPTS_KEY,
  STEAM_REFUSED_AT_KEY,
  steamPausedUntil,
  STEAM_GAMES_URL,
} from "@/entrypoints/utils/steamGames.ts";
import {
  addFreeLicenseInMainWorld,
  parseSteamFreeLicenseOutcome,
  SteamFreeLicenseOutcome,
} from "@/entrypoints/utils/steamFreeLicense.ts";
import {isSteamAgeCheckPage, parseSteamAgeCheckOutcome, passAgeCheckInMainWorld, SteamAgeCheckOutcome} from "@/entrypoints/utils/steamAgeCheck.ts";
import {META_GAMES_KEY, META_LAST_CHECK_KEY, META_URL} from "@/entrypoints/utils/metaGames.ts";
import {GOG_HOME_URL, fetchGiveaway, storeGogGiveaway} from "@/entrypoints/utils/gogGiveaway.ts";
import {
  EPIC_ACCOUNT_SELECT_KEY,
  EPIC_CHOSEN_ACCOUNT_KEY,
  EPIC_SELECT_FAILED_AT_KEY,
  EPIC_USER_SIGNED_OUT_KEY,
  type EpicSelectOutcome,
  parseEpicSelectOutcome,
} from "@/entrypoints/utils/epicAccountSelect.ts";
import {EPIC_SIGN_OUTS_KEY, withSignOut} from "@/entrypoints/utils/epicSignOuts.ts";

type GogClaimAttempt = { title: string; at: string };
import {markSteamOwned, parseSteamOwnedApps, STEAM_OWNERSHIP_RECHECK_MS, STEAM_USERDATA_URL, steamAppId, withLastSteamMarks, withShownSteamMarks} from "@/entrypoints/utils/steamOwnership.ts";
import {
  ClaimReport,
  fetchFreebiesPage,
  INDIEGALA_CLAIM_ATTEMPTS_KEY,
  INDIEGALA_CLAIMED_KEY,
  INDIEGALA_FREEBIES_URL,
  indieGalaFreebieSlug,
  parseClaimReport,
  withIndieGalaClaimStatus,
} from "@/entrypoints/utils/indieGalaGiveaway.ts";
import {INDIEGALA_WHEEL_URL} from "@/entrypoints/utils/indieGalaWheel.ts";
import {
  FAB_CLAIM_ATTEMPTS_KEY,
  FAB_CLAIMED_KEY,
  FAB_FREE_PAGE_URL,
  FAB_ACCOUNT_URL,
  FAB_GAMES_KEY,
  fabListingLink,
  fabListingsStatesUrl,
  fabListingUid,
  fetchFabFreeContent,
  parseFabFreeContent,
  withFabClaimStatus,
} from "@/entrypoints/utils/fabGiveaway.ts";
import {
  claimFabAssets,
  FabAsset,
  FabAssetResult,
  fabChangedResult,
  FabCheckoutAnswer,
  fabCheckoutResult,
  FabClaimRun,
  fabClaimStage,
} from "@/entrypoints/utils/fabClaim.ts";
import {FabPageRequest, FabPageResponse, fabRequestInMainWorld, parseFabPageResponse} from "@/entrypoints/utils/fabPageRequest.ts";
import {FAB_LICENSE_KEY, FabOffer, readFabLicense} from "@/entrypoints/utils/fabLicense.ts";
import {FAB_CHECKOUT_FLAG, FabCheckoutEnd, FabCheckoutTask, parseFabCheckoutEnd} from "@/entrypoints/utils/fabCheckout.ts";
import {registerKeyInMainWorld, STEAM_ACTIVATION_PAGE} from "@/entrypoints/utils/steamKeyActivation.ts";
import {
  collectWonSteamKeys,
  handleGiftKeys,
  isIndieGalaGiftUrl,
  KeyFlowDeps,
  parseGiftKeys,
  parseSteamKeyReport,
  recordSteamKeyResult,
  snapshotGifts,
} from "@/entrypoints/utils/steamKeyFlow.ts";
import {EMPTY_PRIME_HOLD, holdPrimeOffers, isLinkWarningDue, isTryUnreported, PRIME_REPORTED_KEY, PrimeHold, PrimeReports, pruneToListed, withPrimeReport} from "@/entrypoints/utils/primeClaimChecks.ts";
import {
  EXTERNAL_PLATFORM_STORAGE_KEYS,
  PRIME_GAMING_HOME_URL,
  primeGameAccessToggle,
  readAllowedExternalPlatforms,
} from "@/entrypoints/utils/primeGamingGiveaway.ts";
import {
  ClaimAttempts,
  ensureLunaOriginRule,
  excludeRecentlyAttempted,
  fetchPrimeLookup,
  isLunaRedirecting,
  LUNA_CLAIMS_URL,
  LUNA_HOST,
  LUNA_ORIGIN,
  onLunaSiteOffers,
  LUNA_REGION_CHECK_INTERVAL_MS,
  LUNA_REGION_CHECKED_AT_KEY,
  lunaRegionalHostOf,
  PRIME_REGIONAL_HOST_KEY,
  PrimeLookup,
  PrimeOffer,
  selectClaimableOffers,
  updateClaimAttempts,
} from "@/entrypoints/utils/primeGamingApi.ts";
import {
  EPIC_SIGN_IN_RECHECK_KEY,
  isSignInRecheckDue,
  LOGIN_LINK_OPENED_KEY,
  LOGIN_STATE_KEYS,
  LoginState,
  PRIME_MEMBERSHIP_KEY,
  recentLoginLinkStore,
  recordLoginState,
  recordPrimeMembership,
} from "@/entrypoints/utils/loginState.ts";
import {
  setBadgeBackgroundColor as setActionBadgeBackgroundColor,
  setBadgeText as setActionBadgeText,
} from "@/entrypoints/utils/badge.ts";
import {resolvePositivePercent} from "@/entrypoints/utils/steamReviews.ts";
import {fetchSteamAiDisclosures, parseSteamCountry, SteamTraitLookups, withSteamTraits} from "@/entrypoints/utils/steamTraits.ts";
import {describeSkipReason, readSkipRules, SKIP_AI_KEY, SKIP_RULE_KEYS, skipReason, SkipRules} from "@/entrypoints/utils/skipRules.ts";
import {browser, type Browser} from "wxt/browser";
import {EpicElement, EpicSearchResponse} from "@/entrypoints/types/epicGame.ts";
import {
  EPIC_API_URL,
  EPIC_CLAIMED_KEY,
  EPIC_UNAVAILABLE_KEY,
  epicProductKey,
  epicRetryIntervalMs,
  forgetEpicClaimAttempt,
  newestClaimAttempt,
  formatEpicFreeGame,
  mergeEpicGames,
  partitionEpicPromotions,
  pruneProductKeys,
  readProductKeys,
  shouldRecheckEpicClaims,
  shouldResetEpicUnavailable,
  withEpicEnglishLocale,
} from "@/entrypoints/utils/epicGames.ts";
import {
  EPIC_EXTRA_TIMEOUT_MS,
  epicExtraSources,
  EpicExtras,
  keptFromFailedSources,
  loadEpicExtraGames,
  storedGamesStillOn,
} from "@/entrypoints/utils/epicExtras.ts";
import {
  ALARM_NAME,
  areDatesDifferent,
  isCheckDue,
  firstClaimTime,
  EPIC_UNLOCK_ALARM,
  FIRST_CLAIM_ALARM,
  FIRST_CLAIM_AT_KEY,
  isActive,
  isFirstClaimWaiting,
  isEpicUnlockWindowOpen,
  nextUnlockCheckAt,
  nextHourStart,
  OFFLINE_RETRY_ALARM,
  readClaimHour,
  shouldCheckPrimeGamingToday,
} from "@/entrypoints/utils/scheduling.ts";
import {
  enabledStores,
  PLATFORM_ACCESS_TOGGLES,
  PLATFORM_BY_FLAG_KEY,
  PLATFORM_FLAG_KEYS,
  togglesEnabledWith,
  resolveEpicExtras,
  resolvePlatformToggles,
} from "@/entrypoints/utils/platformToggles.ts";
import { CLAIM_PROGRESS_KEY, EPIC_NEXT_CLAIM_AT_KEY } from "@/entrypoints/utils/claimProgress.ts";
import { LAST_CHECK_AT_KEY } from "@/entrypoints/utils/newGames.ts";
import {
  BADGE_SEEN_COUNTER_KEY,
  claimedSince,
  hasPendingRedemptions,
  lacksRegionalAccess,
  PROBLEM_BADGE_COLOR,
  RunResult,
  runResultBadge,
  storeNeedsYou,
  waitingGames,
} from "@/entrypoints/utils/runResult.ts";
import {
  ACCESS_GROUP_ORIGINS,
  AccessGroup,
  hasAccessFor,
  PENDING_ACCESS_REQUEST_KEY,
  isLunaRegionalHost,
  LUNA_REGIONAL_HOSTS,
  LunaRegionalHost,
  readGrantedAccessGroups,
  toggleToCompleteAfterGrant,
} from "@/entrypoints/utils/optionalAccess.ts";
import {RUNTIME_CONTENT_SCRIPTS, runtimeScriptForUrl, syncRuntimeContentScripts} from "@/entrypoints/utils/runtimeContentScripts.ts";
import {
  assertStoreOk,
  fetchWithRetry,
  NetworkError,
  SignedOutError,
  StoreChangedError,
  StoreNeedsUserError,
  StoreRefusedError,
} from "@/entrypoints/utils/network.ts";
import {
  activeProblem,
  classifyFailure,
  HealthDetailKey,
  HealthError,
  healthKey,
  logStoreFailure,
  HealthProblem,
  MAX_HEALTH_NOTE_LENGTH,
  parseHealthDetailKey,
  parseHealthNote,
  parseHealthProblem,
  PlatformHealth,
  recordHealthError,
  recordHealthOk,
  recordWaitingWarningAgain,
  setAsideHealth,
  unresolvedProblem,
} from "@/entrypoints/utils/health.ts";
import {epicListedKeys, epicListingKeys, isClaimWarningStale} from "@/entrypoints/utils/staleWarnings.ts";
import {logActivity, logActivityUnlessRecent, logError, pageAddress} from "@/entrypoints/utils/activityLog.ts";
import {claimGameKey} from "@/entrypoints/utils/claimGameKey.ts";
import {scrubText} from "@/entrypoints/utils/diagnosticText.ts";
import {t, tPlural} from "@/entrypoints/utils/i18n.ts";
import {
  gamesToNotify,
  nextNotifiedRecord,
  noticeableGames,
  noticeMessage,
  NOTIFICATIONS_PERMISSION,
  notificationsRequestToComplete,
  NOTIFIED_GAMES_KEY,
  NOTIFY_NEW_GAMES_KEY,
  PENDING_NOTIFICATIONS_REQUEST_KEY,
} from "@/entrypoints/utils/newGameNotice.ts";
import {markWhatsNewSeen} from "@/entrypoints/utils/whatsNew.ts";
import {WELCOME_PENDING_KEY, WELCOME_URL} from "@/entrypoints/utils/welcome.ts";
import {withSiteLanguage} from "@/entrypoints/utils/siteLanguage.ts";
import {INSTALLED_ON_KEY, setUninstallPage} from "@/entrypoints/utils/uninstallPage.ts";
import {todayUtc} from "@/entrypoints/utils/lifecycleUrls.ts";
import {EPIC_LOGIN_URL, isEpicSignInPage} from "@/entrypoints/utils/loginUrls.ts";
import {
  CLAIM_TAB_SPACING_MS,
  describeEpicClaimWait,
  epicGapSinceCheckout,
  EPIC_CLAIM_TAB_MAX_WAIT_MS,
  GateTurnWait,
  gateTurnWaitAt,
  EPIC_RECENT_ORDERS_KEY,
  epicClaimWait,
  KEEP_ALIVE_INTERVAL_MS,
  pauseWithKeepAlive,
  readRecentOrders,
  TabWaitOutcome,
  waitForTabToClose,
  withWaitNote,
} from "@/entrypoints/utils/claimPacing.ts";
import {
  CARD_CLAIM_AT_KEY,
  isListOnly,
  isSignOutShown,
  LIST_ONLY_KEY,
  GamePick,
  parseGamePick,
  PICKABLE_GAME_LISTS,
  PickablePlatform,
  pickablePlatforms,
} from "@/entrypoints/utils/listOnly.ts";

// A run that reached no store (offline, e.g. right after browser start) is
// tried again this soon instead of at the next due check.
const OFFLINE_RETRY_MINUTES = 15;
// So one claim tab whose page never loads can't stall the rest of the run.
const TAB_LOAD_TIMEOUT_MS = 60_000;
const TAB_LOAD_POLL_MS = 100;
// Luna can move a loaded page to a country site; polling every second also keeps the MV3 worker alive.
const LUNA_LANDING_SETTLE_MS = 5000;
const LUNA_LANDING_POLL_MS = 1000;
// A claim tab whose page was left: Epic's redirect to its sign-in page takes a second or two.
const PAGE_LEFT_SETTLE_MS = 10_000;
const PAGE_LEFT_POLL_MS = 500;
// A whole store request, retries included, when its caller sets no limit:
// a request that never answers would hold the run open for good.
const STORE_REQUEST_TIMEOUT_MS = 60_000;
// A tab call that never answers would hold up every later change to the Epic tab in front.
const TAB_CALL_TIMEOUT_MS = 5000;
// Cloudflare's check in a fab.com tab is given this long to pass by itself.
const FAB_CHALLENGE_WAIT_MS = 60_000;
// Above the script's own limits (fabCheckout.ts: 30 s for the page, 120 s and more after clicks, 10 minutes for each
// captcha), for two captchas; past it the tab is blanked, so no checkout goes on without its slot.
const FAB_CHECKOUT_MAX_WAIT_MS = 25 * 60_000;
// The script asks for its task as it starts.
const FAB_CHECKOUT_START_MS = 20_000;
const FAB_CHECKOUT_SCRIPT = "/fabCheckoutTab.js";
const CLOUDFLARE_CHECK_TITLE = /^just a moment/i;
const HOURLY_CHECK_MINUTES = 60;
const SKIP_LOG_REPEAT_MS = 24 * 60 * 60_000;
let isChecking = false;

const FIRST_CLAIM_BUSY_RETRY_MINUTES = 5;
// A first-claim alarm re-created after its time passed fires this soon.
const FIRST_CLAIM_MIN_DELAY_MS = 60_000;

// Every popup opening asks for a login recheck, hence the throttle.
export const LOGIN_RECHECK_AT_KEY = "loginRecheckAt";
export const LOGIN_RECHECK_MIN_GAP_MS = 120_000;

// Distinct from the run result's green so "still working" never reads as "done".
const CLAIMING_BADGE_COLOR = "#f0ad4e";
// main() and a permissions event can start a sync at the same moment (a grant
// wakes the worker); two overlapping syncs would register the same script id.
let contentScriptSync: Promise<void> = Promise.resolve();

const EPIC_SIGN_IN_POLL_MS = 500;
const EPIC_SIGN_IN_MAX_POLLS = 120;
// 10 s: epic.content.ts reads the header within a few.
const EPIC_BACK_AT_STORE_POLLS = 20;
// The store looks for no sign-in for 30 s after one of its pages found none (its EPIC_AUTH_SKIP cookie, read live
// Dec 30 2026), and the claim tab has just been that page.
const EPIC_SIGN_IN_SKIP_POLLS = 32_000 / EPIC_SIGN_IN_POLL_MS;
type EpicSignInEnd = Exclude<EpicSelectOutcome, "selected"> | "signedIn" | "backAtStore" | "tabClosed" | "timedOut";
// `tabId` is a promise: the tab's script can ask before its id is known.
type EpicSignIn = { tabId: Promise<number | undefined>; end: EpicSignInEnd | null; done: Promise<boolean> };
const EPIC_SIGN_IN_NOTES: Record<EpicSignInEnd, string> = {
  signedIn: "signed in again with the remembered account",
  backAtStore: "selected the remembered account; the store page did not show the sign-in, so the claim tab checks it",
  severalAccounts: "Epic remembers several accounts and the user has not picked one yet, so not signed in",
  noAccount: "Epic's sign-in page showed no remembered account, so not signed in",
  needsUser: "Epic asked for more than the account, so the sign-in is left to the user",
  tabClosed: "the sign-in tab was closed before Epic signed in",
  timedOut: "Epic did not sign in within a minute",
};

const RUN_REQUEST_ACTIONS: ReadonlySet<string> = new Set(["claim", "retryEpicClaim", "claimListedGame"]);

export function isRunRequest(request: MessageRequest): boolean {
  return request?.target === "background" && RUN_REQUEST_ACTIONS.has(String(request.action));
}

// Sent by the popup only: a store page's script never asks for these.
const POPUP_ACTIONS: ReadonlySet<string> = new Set([
  "claim", "retryEpicClaim", "dismissHealthWarning", "claimListedGame", "updateFrequency", "updateActive", "recheckLogins",
]);

// By address, not by tab: Firefox for Android opens the popup as a tab.
function isFromWebPage(sender?: Browser.runtime.MessageSender): boolean {
  return sender?.url !== undefined && !sender.url.startsWith(browser.runtime.getURL("/"));
}

type ClaimStop = "signed out" | "free game limit" | "list only";
const CLAIM_STOP_NOTES: Record<ClaimStop, string> = {
  "signed out": "stopped after a claim tab found the account signed out",
  "free game limit": "stopped after Epic refused the account more free games for now",
  "list only": "stopped because list-only mode was switched on",
};

interface RunOutcome {
  platform: Platforms;
  outcome: string;
}

// The run's log line lists stores in this order, whichever track finished first. A Record, so a new store
// can't be left without a place.
const RUN_STORE_RANK: Record<Platforms, number> = {
  [Platforms.Epic]: 0,
  [Platforms.Steam]: 1,
  [Platforms.Fab]: 2,
  [Platforms.GOG]: 3,
  [Platforms.IndieGala]: 4,
  [Platforms.PrimeGaming]: 5,
  [Platforms.Meta]: 6,
};

// What a run does at each store on the track beside Epic's.
interface OtherStoreChecks {
  claimSteam: boolean;
  claimFab: boolean;
  claimGog: boolean;
  spinWheel: boolean;
  canReachIndieGala: boolean;
  claimIndieGala: boolean;
  claimPrimeGaming: boolean;
  checkMeta: boolean;
}

function fabAssetsOf(games: readonly FreeGame[]): FabAsset[] {
  return games.flatMap((game) => {
    const uid = fabListingUid(game.link);
    return uid === null ? [] : [{ uid, title: game.title, link: game.link }];
  });
}

// Lower-cased, as the listed uids are, whatever case a record was stored in.
function readFabUids(stored: unknown): Set<string> {
  const uids = Array.isArray(stored) ? stored.filter((uid): uid is string => typeof uid === "string") : [];
  return new Set(uids.map((uid) => uid.toLowerCase()));
}

// The first entry (a listed game or a claim record) that links a Fab listing.
function firstFabListingUid(stored: unknown): string | null {
  const entries: unknown[] = Array.isArray(stored) ? stored : [];
  return entries.map((entry) => fabListingUid((entry as { link?: string } | null)?.link)).find((uid) => uid !== null) ?? null;
}

// "listing 404", "checkout: no buy button": where a claim stopped, never what Fab answered.
function fabFailureDetail(result: FabAssetResult | undefined): string {
  const place = [result?.step, result?.status].filter((part) => part !== undefined).join(" ");
  return result?.note ? `${place}: ${result.note}` : place;
}

function describeFabResult(result: FabAssetResult): string {
  if (result.outcome === "terms") {
    return result.step ? `licence agreement not accepted (${fabFailureDetail(result)})` : "licence agreement not accepted";
  }
  const hasDetail = result.outcome === "failed" || result.note !== undefined;
  return hasDetail ? `${result.outcome} (${fabFailureDetail(result)})` : result.outcome;
}

function hostOf(url: string | undefined): string | null {
  try {
    return new URL(url ?? "").host || null;
  } catch {
    return null;
  }
}

export const background = {
  // A second run would open a second claim tab for every game the first is
  // still claiming. Not the stored isClaiming: a worker stopped mid-run leaves it set.
  isRunInProgress: false,

  // Epic refused the account more free games (#523): this run's other Epic claims would be refused too.
  isEpicLimitReached: false,
  storeChecksThisRun: 0,
  runOutcomes: [] as RunOutcome[],
  claimTabsThisRun: 0,
  unreachableStoresThisRun: 0,
  listOnlyThisRun: false,
  pickQueue: Promise.resolve() as Promise<void>,
  // The store whose claims the popup's "Claiming 2 of 5" counts, while both tracks claim.
  claimProgressHolder: null as Platforms | null,
  // Epic tabs that clicked "Get": the 15 s before the next Epic claim run from their close.
  epicCheckoutTabs: new Set<number>(),
  // The tab opened to select the remembered Epic account.
  epicSignIn: null as EpicSignIn | null,
  // Fab claim tabs checking out a -100% sale: the task their script asks for, and the call that ends the wait for it.
  fabCheckouts: new Map<number, { task: FabCheckoutTask; settle: (end: FabCheckoutEnd) => void; isAsked: boolean }>(),
  // The one Epic claim tab that may check out ("opening" while it opens), so two checkouts never run at once.
  epicCheckoutHolder: null as number | "opening" | null,
  lastEpicCheckoutEndedAt: null as number | null,
  // What each Epic claim tab waited for before it opened, put first in its reports.
  epicClaimWaitNotes: new Map<number, string>(),
  // Each Epic order-window wait's end, so the popup's countdown stays while any of them goes on. Keyed by the
  // waiting claim, or by a gate tab's id while it waits for its turn.
  epicWindowWaitEnds: new Map<object | number, number>(),
  // Epic claim tabs that met a gate: no claim waits for them, and they ask for their turn before "Get".
  epicGateTabs: new Set<number>(),
  // Those still at their gate: reported one, and have not asked for their turn since.
  tabsAtGate: new Set<number>(),
  // Epic claim tabs that asked to be shown for a captcha or Cloudflare's check → the page they asked from (host and
  // path), until they close or the user takes them elsewhere: no script is left there to say so.
  tabsAtCheck: new Map<number, string | null>(),
  // One Epic tab that needs the user in front at a time (an account's age controls gate every mature game, and a
  // PIN being typed must not lose its tab to a captcha); the rest wait their turn.
  tabInFront: null as number | null,
  tabsToShow: [] as { tabId: number; windowId?: number }[],
  // Changes to the tab in front and the queue, one at a time: each decides across awaits.
  frontChanges: Promise.resolve() as Promise<unknown>,
  // Gate tabs whose warning the user set aside (Dismiss, the switch going off): a later error drops the record's mark,
  // not this one.
  gateWarningsSetAside: new Set<number>(),
  // Gate tabs → their first report's time (`since`), for Dismiss to tell which of them the warning it showed covered.
  gateWarningSince: new Map<number, number>(),
  // Set only while some tab's state above waits for its close (syncTabRemovalListener).
  tabRemovalListener: null as ((tabId: number) => void) | null,
  // The watch over each gate tab's checkout, one per turn: a second gate ends it, and the next turn starts its own.
  gateCheckoutWatches: new Map<number, object>(),
  // Each gate tab's wait for its turn so far, by reason, for its note once the turn comes.
  gateTurnWaits: new Map<number, GateTurnWait>(),
  // A claim tab selected for its stalled checkout → the tab the user was on, selected again when it closes.
  stalledCheckoutReturnTabs: new Map<number, number>(),
  // "Claim now" or "Try again", not the schedule.
  isUserStartedRun: false,
  // Epic claim tabs of a run or a card's pick the user started, while open.
  userStartedClaimTabs: new Set<number>(),

  // Synchronous, as WXT asks: it warns at every worker start otherwise, and Chrome lists that on its Errors page.
  main() {
    // First, so nothing below can fail unseen.
    this.watchErrors();

    browser.runtime.onStartup.addListener(() => this.handleStartup());

    browser.runtime.onMessage.addListener((request: MessageRequest, sender: Browser.runtime.MessageSender) =>
        this.answerMessage(request, sender)
    );

    browser.runtime.onInstalled.addListener((r: Browser.runtime.InstalledDetails) => this.handleInstall(r));

    // Every confirmed claim raises the counter, from whichever tab made it.
    browser.storage.onChanged.addListener((changes, areaName) => void this.handleStorageChange(changes, areaName));

    browser.alarms.onAlarm.addListener((alarm: Browser.alarms.Alarm) => {
      if (alarm.name === ALARM_NAME || alarm.name === OFFLINE_RETRY_ALARM) {
        void this.checkIfActiveAndDue();
      } else if (alarm.name === FIRST_CLAIM_ALARM) {
        void this.handleFirstClaimAlarm();
      } else if (alarm.name === EPIC_UNLOCK_ALARM) {
        void this.handleUnlockAlarm();
      }
    });

    // A grant from the popup, or a revoke from the browser's own extension
    // settings, changes which runtime content scripts may run.
    browser.permissions.onAdded.addListener((added) => {
      void this.syncContentScripts();
      void this.completePendingAccessRequest();
      void this.completePendingNotificationsRequest();
      void this.handleLunaSiteGranted(added);
      if (isSafari()) void this.handleEpicSiteGranted(added);
    });
    browser.permissions.onRemoved.addListener(() => void this.syncContentScripts());

    // Chrome can keep an event's registration after the worker that listened stops, waking every later worker on each
    // tab close: adding and removing a listener ends it. syncTabRemovalListener listens only while it must.
    const noListener = () => {};
    browser.tabs.onRemoved.addListener(noListener);
    browser.tabs.onRemoved.removeListener(noListener);

    void this.clearUnfinishedRun();
    void this.clearStoredEpicWait();

    // Runtime registrations don't outlive the browser session, so every start
    // re-syncs, before the alarm setup so a claim run can't get ahead of it.
    void this.syncContentScripts();
    this.initializeAlarms().catch(async (e: unknown) => {
      console.error("initializeAlarms failed:", e);
      await logError("initializeAlarms", e);
    });
  },

  // A browser or worker stopped mid-run leaves isClaiming set, which keeps the
  // popup's buttons disabled until the next run ends.
  async clearUnfinishedRun() {
    try {
      if ((await getStorageItem("isClaiming")) !== true || this.isRunInProgress) return;
      // Both issued before anything awaits, so a run starting meanwhile writes after them.
      await Promise.all([setStorageItem("isClaiming", false), setStorageItem(CLAIM_PROGRESS_KEY, null)]);
      await this.forgetCutShortEpicAttempt();
      await logActivity("the last run stopped before it ended");
      if (!this.isRunInProgress) await this.showRunResult();
    } catch (e) {
      console.error("clearUnfinishedRun failed:", e);
      await logError("clearUnfinishedRun", e);
    }
  },

  // A game free for one day can end before the retry a day or 3 hours later. A tab still open finishes its claim.
  async forgetCutShortEpicAttempt() {
    const openKeys = await this.openEpicProductKeys();
    await updateStorageItem<ClaimAttempts>("epicClaimAttempts", (attempts) => {
      const link = attempts && newestClaimAttempt(attempts);
      return link && !openKeys.has(epicProductKey(link) ?? "") ? forgetEpicClaimAttempt(attempts, link) : attempts;
    });
  },

  // Uncaught errors go to the activity log so a problem report shows them. A
  // service worker and a background page both fire these on their global scope.
  watchErrors() {
    const scope = globalThis as Partial<Pick<EventTarget, "addEventListener">>;
    scope.addEventListener?.("error", (event) => {
      const { error, message } = event as ErrorEvent;
      void logError("background", error ?? message);
    });
    scope.addEventListener?.("unhandledrejection", (event) => {
      void logError("background", (event as PromiseRejectionEvent).reason);
    });
  },

  // Separate so tests can stand in for the permissions API.
  readGrantedAccess(): Promise<ReadonlySet<AccessGroup>> {
    return readGrantedAccessGroups(browser.permissions);
  },

  // Never rejects: a failed sync is logged and the next start or permission
  // change retries it, rather than breaking background start-up.
  syncContentScripts(): Promise<void> {
    contentScriptSync = contentScriptSync
        .then(async () => syncRuntimeContentScripts(browser.scripting, await this.readGrantedAccess()))
        .catch((e) => {
          console.error("syncContentScripts failed:", e);
          void logError("syncContentScripts", e);
        });
    return contentScriptSync;
  },

  // The popup may have closed while the permission prompt was open (Firefox
  // closes it), leaving nobody to turn the toggle on.
  async completePendingAccessRequest() {
    try {
      const pending = await getStorageItem(PENDING_ACCESS_REQUEST_KEY);
      const granted = await this.readGrantedAccess();
      const toggle = toggleToCompleteAfterGrant(pending, granted, new Date());
      if (!toggle) return;
      const flags = await getStorageItems([...PLATFORM_FLAG_KEYS]);
      for (const enabled of [toggle, ...togglesEnabledWith(toggle, flags, granted)]) {
        await setStorageItem(enabled, true);
      }
      await setStorageItem(PENDING_ACCESS_REQUEST_KEY, null);
    } catch (e) {
      console.error("completePendingAccessRequest failed:", e);
      await logError("completePendingAccessRequest", e);
    }
  },

  async checkIfActiveAndDue() {
    const result = await getStorageItems(["active", "claimFrequency", "claimHour"]);
    if (!isActive(result?.active)) return;

    const frequency = result.claimFrequency || ClaimFrequency.DAILY;
    await this.checkAndClaimIfDue(frequency, readClaimHour(result.claimHour));
  },

  async checkAndClaimIfDue(frequency: ClaimFrequency, claimHour: number | null = null) {
    if (isChecking || this.isRunInProgress) return;
    isChecking = true;
    try {
      const today = new Date().toISOString();
      const stored = await getStorageItems(["lastOpened", FIRST_CLAIM_AT_KEY, "futureGames", "epicCheck"]);
      const lastOpened = stored?.lastOpened;
      if (isFirstClaimWaiting(lastOpened, stored?.[FIRST_CLAIM_AT_KEY], new Date())) return;
      const futureGames = this.upcomingEpicGames(stored?.futureGames, stored?.epicCheck);
      const isDue = !lastOpened || isCheckDue({ frequency, claimHour }, lastOpened, new Date(), futureGames);
      // Claim now may have started while storage was read.
      if (isDue && !this.isRunInProgress) await this.getFreeGamesAndSetOpenedFlag(today);
    } finally {
      isChecking = false;
    }
  },

  // An unlock only matters while Epic is claimed: Epic is listed even when its switch is off.
  upcomingEpicGames(stored: unknown, epicCheck: boolean | null | undefined): FreeGame[] {
    if (!resolvePlatformToggles({ epicCheck }).claimEpic) return [];
    return Array.isArray(stored) ? stored : [];
  },

  async getFreeGamesAndSetOpenedFlag(opened: string) {
    await this.getFreeGamesList();
    // Not stamped when no store could be reached: on the daily or
    // browser-start setting that would skip the rest of the day.
    if (this.storeChecksThisRun > 0 && this.unreachableStoresThisRun === this.storeChecksThisRun) {
      await browser.alarms.create(OFFLINE_RETRY_ALARM, { delayInMinutes: OFFLINE_RETRY_MINUTES });
      return;
    }
    await setStorageItem("lastOpened", opened);
  },

  async handleFirstClaimAlarm() {
    if (this.isRunInProgress || isChecking) {
      await browser.alarms.create(FIRST_CLAIM_ALARM, { delayInMinutes: FIRST_CLAIM_BUSY_RETRY_MINUTES });
      return;
    }
    // Ends the wait without comparing times: the alarm firing is the signal.
    await setStorageItem(FIRST_CLAIM_AT_KEY, null);
    await this.checkIfActiveAndDue();
  },

  async handleUnlockAlarm() {
    if (this.isRunInProgress || isChecking) {
      await browser.alarms.create(EPIC_UNLOCK_ALARM, { delayInMinutes: FIRST_CLAIM_BUSY_RETRY_MINUTES });
      return;
    }
    isChecking = true;
    try {
      const result = await getStorageItems(["active", "lastOpened", FIRST_CLAIM_AT_KEY, "futureGames", "epicCheck"]);
      if (!isActive(result?.active) || isFirstClaimWaiting(result?.lastOpened, result?.[FIRST_CLAIM_AT_KEY], new Date())) return;
      if (this.isRunInProgress) {
        await browser.alarms.create(EPIC_UNLOCK_ALARM, { delayInMinutes: FIRST_CLAIM_BUSY_RETRY_MINUTES });
        return;
      }
      // A run since the alarm was set may have listed the game already, or Epic may be off now.
      const futureGames = this.upcomingEpicGames(result?.futureGames, result?.epicCheck);
      if (!isEpicUnlockWindowOpen(futureGames, new Date())) {
        await this.scheduleUnlockCheck();
        return;
      }
      await this.getFreeGamesAndSetOpenedFlag(new Date().toISOString());
    } finally {
      isChecking = false;
    }
  },

  // Sets or clears the one-shot alarm for the next upcoming Epic game. It never throws: a failure only
  // costs the early check, and the next run sets it again.
  async scheduleUnlockCheck() {
    try {
      const result = await getStorageItems(["active", "claimFrequency", "futureGames", "epicCheck"]);
      const futureGames = this.upcomingEpicGames(result?.futureGames, result?.epicCheck);
      const when = !isActive(result?.active) || result?.claimFrequency === ClaimFrequency.BROWSER_START
        ? null
        : nextUnlockCheckAt(futureGames, new Date());
      if (when === null) {
        await browser.alarms.clear(EPIC_UNLOCK_ALARM);
        return;
      }
      // A worker start or a run's end must not push back an alarm that is already set.
      const pending = await browser.alarms.get(EPIC_UNLOCK_ALARM);
      if (pending && pending.scheduledTime > Date.now() && pending.scheduledTime <= when) return;
      await browser.alarms.create(EPIC_UNLOCK_ALARM, { when });
    } catch (e: unknown) {
      await logError("scheduleUnlockCheck", e);
    }
  },

  async initializeAlarms() {
    await this.scheduleUnlockCheck();
    // Firefox keeps no alarms across a restart: re-create the first-claim alarm
    // while no run has happened, a minute from now if its time already passed.
    const waiting = await getStorageItems(["lastOpened", FIRST_CLAIM_AT_KEY]);
    const storedTime = waiting?.[FIRST_CLAIM_AT_KEY];
    const dueAt = typeof storedTime === "string" ? Date.parse(storedTime) : NaN;
    if (!waiting?.lastOpened && !Number.isNaN(dueAt) && !(await browser.alarms.get(FIRST_CLAIM_ALARM))) {
      await browser.alarms.create(FIRST_CLAIM_ALARM, { when: Math.max(dueAt, Date.now() + FIRST_CLAIM_MIN_DELAY_MS) });
    }

    const result = await getStorageItems(["active", "claimFrequency", "claimHour"]);
    if (!isActive(result?.active)) {
      try {
        await browser.alarms.clear(ALARM_NAME);
      } catch (e) {
        // Alarm might not exist, ignore error
      }
      return;
    }

    const frequency = result.claimFrequency || ClaimFrequency.DAILY;
    
    if (frequency === ClaimFrequency.BROWSER_START) {
      try {
        await browser.alarms.clear(ALARM_NAME);
      } catch (e) {
        // Alarm might not exist, ignore error
      }
      return;
    }

    // Once Daily at a chosen hour checks on every hour, on the hour, so the
    // hour is caught on time (isDailyClaimDue claims once that day).
    const hasClaimHour = frequency === ClaimFrequency.DAILY && readClaimHour(result.claimHour) !== null;
    const minutes = hasClaimHour ? HOURLY_CHECK_MINUTES : ClaimFrequencyMinutes[frequency as ClaimFrequency];
    if (minutes > 0) {
      try {
        const existingAlarm = await browser.alarms.get(ALARM_NAME);
        const isOnTheHour = !hasClaimHour || (existingAlarm && new Date(existingAlarm.scheduledTime).getMinutes() === 0);
        if (existingAlarm && existingAlarm.periodInMinutes === minutes && isOnTheHour) {
          return;
        }
      } catch (e) {
        // Alarm doesn't exist, will create it
      }

      await browser.alarms.create(ALARM_NAME, hasClaimHour
          ? { when: nextHourStart(new Date()).getTime(), periodInMinutes: minutes }
          : { periodInMinutes: minutes });
    }
  },

  // `force` (only the popup's "Claim now") skips Prime Gaming's automatic
  // throttles: the fallback's day gate and the per-offer retry cooldown.
  async getFreeGamesList(
      force: boolean = false,
      checks: () => Promise<void> = () => this.runFreeGamesChecks(force),
      trigger: string = "scheduled"
  ) {
    this.isRunInProgress = true;
    this.storeChecksThisRun = 0;
    this.unreachableStoresThisRun = 0;
    this.runOutcomes = [];
    this.claimTabsThisRun = 0;
    this.listOnlyThisRun = false;
    this.isUserStartedRun = trigger !== "scheduled";
    // One left behind by a worker stopped mid-run would show until a claim tab.
    await setStorageItem(CLAIM_PROGRESS_KEY, null);
    await setStorageItem("isClaiming", true);
    await this.setBadgeText("…");
    await setActionBadgeBackgroundColor(CLAIMING_BADGE_COLOR);
    try {
      await checks();
      // A run that reached a store is the first claim, whoever started it.
      if (this.storeChecksThisRun > 0 && this.unreachableStoresThisRun < this.storeChecksThisRun) {
        await setStorageItem(LAST_CHECK_AT_KEY, new Date().toISOString());
        await this.endFirstClaimWait();
      }
    } finally {
      this.isUserStartedRun = false;
      // The run still holds its lock here: a run started meanwhile would reset the outcomes this log line describes.
      try {
        await addListedClaims().catch((e: unknown) => logError("addListedClaims", e));
        await this.scheduleUnlockCheck();
        await this.showRunResult();
        await this.notifyNewGames();
        await logActivity(`run (${trigger}${this.listOnlyThisRun ? ", list only" : ""}): ${this.describeRun()}`);
      } finally {
        this.isRunInProgress = false;
        await setStorageItem("isClaiming", false);
      }
    }
  },

  // Only while a wait is on: an existing user's run changes nothing. Never
  // throws: a failed write must not break the run's bookkeeping.
  async endFirstClaimWait() {
    try {
      const { firstClaimAt, welcomePending } = await getStorageItems([FIRST_CLAIM_AT_KEY, WELCOME_PENDING_KEY]);
      if (firstClaimAt == null && welcomePending !== true) return;
      await setStorageItem(FIRST_CLAIM_AT_KEY, null);
      await setStorageItem(WELCOME_PENDING_KEY, false);
      await browser.alarms.clear(FIRST_CLAIM_ALARM);
      if (!(await getStorageItem("lastOpened"))) {
        await setStorageItem("lastOpened", new Date().toISOString());
      }
    } catch (e) {
      console.error("endFirstClaimWait failed:", e);
      await logError("endFirstClaimWait", e);
    }
  },

  // "Epic Games OK, Steam network; 2 claim tabs"
  describeRun(): string {
    const outcomes = [...this.runOutcomes]
        .sort((a, b) => RUN_STORE_RANK[a.platform] - RUN_STORE_RANK[b.platform])
        .map(({ platform, outcome }) => `${platform} ${outcome}`);
    const stores = outcomes.length > 0 ? outcomes.join(", ") : "no store checked";
    const tabs = this.claimTabsThisRun;
    return tabs > 0 ? `${stores}; ${tabs} claim ${tabs === 1 ? "tab" : "tabs"}` : stores;
  },

  // In list-only mode no store claims (no claim tab, wheel spin or Prime Gaming
  // code); login state, health and the log are as on any run.
  async runFreeGamesChecks(force: boolean = false) {
    const { steamCheck, epicCheck, fabCheck, gogCheck, indieGalaCheck, primeGamingCheck, metaCheck, indieGalaWheelCheck, [LIST_ONLY_KEY]: listOnly } =
        await getStorageItems([
          "steamCheck", "epicCheck", "fabCheck", "gogCheck", "indieGalaCheck", "primeGamingCheck", "metaCheck", "indieGalaWheelCheck", LIST_ONLY_KEY,
        ]);
    const toggles = resolvePlatformToggles({ steamCheck, epicCheck, fabCheck, gogCheck, indieGalaCheck, primeGamingCheck, metaCheck });
    this.listOnlyThisRun = isListOnly(listOnly);
    // Asked by both tracks before each store: switched on during the run (Epic's
    // claims can take minutes), list-only mode stops the claims still to come.
    const shouldClaim = async () => !this.listOnlyThisRun && !(await this.readListOnly());
    // A flag left on while its hosts aren't granted (revoked, or set before an
    // update) counts as off.
    const granted = await this.readGrantedAccess();
    const { claimSteam, claimEpic } = toggles;
    const claimFab = toggles.claimFab && hasAccessFor("fabCheck", granted);
    const claimGog = toggles.claimGog && hasAccessFor("gogCheck", granted);
    const canReachIndieGala = hasAccessFor("indieGalaCheck", granted);
    const claimIndieGala = toggles.claimIndieGala && canReachIndieGala;
    const spinWheel = claimIndieGala && indieGalaWheelCheck === true && hasAccessFor("indieGalaWheelCheck", granted);
    const claimPrimeGaming = toggles.claimPrimeGaming && hasAccessFor("primeGamingCheck", granted);
    const checkMeta = toggles.claimMeta && hasAccessFor("metaCheck", granted);
    // A claim tab opened before its content script is registered would just
    // sit there unclaimed.
    await contentScriptSync;
    // Each store's own failure is recorded where it happens; this is a throw past that, which must not stop the other track.
    const logTrackError = (track: string) => async (e: unknown) => {
      console.error(`${track} failed:`, e);
      await logError(track, e);
    };
    // Epic's claims can take many minutes (one checkout at a time, a captcha), so the other stores don't wait for them.
    // No fallback tab for Epic: its store page lacks the selectors a scrape needs,
    // and the API rarely fails for long. Extras are listed whenever Epic is on.
    await Promise.all([
      this.runStoreCheck(Platforms.Epic, claimEpic, async () => this.getEpicGamesList(claimEpic && await shouldClaim(), force, claimEpic))
          .catch(logTrackError("Epic track")),
      this.runOtherStores({ claimSteam, claimFab, claimGog, spinWheel, canReachIndieGala, claimIndieGala, claimPrimeGaming, checkMeta }, force, shouldClaim)
          .catch(logTrackError("other stores track")),
    ]);
  },

  async runOtherStores(checks: OtherStoreChecks, force: boolean, shouldClaim: () => Promise<boolean>) {
    const { claimSteam, claimFab, claimGog, spinWheel, canReachIndieGala, claimIndieGala, claimPrimeGaming, checkMeta } = checks;
    if (claimSteam) await this.checkSteam(force, shouldClaim);
    if (claimFab) await this.runStoreCheck(Platforms.Fab, true, async () => this.getFabGamesList(await shouldClaim(), force));
    // Skipped entirely when off: unlike the other stores' public APIs, GOG's
    // needs the user's session and can fail (signed out, transport errors).
    if (claimGog) {
      try {
        await this.checkGog(force, await shouldClaim());
      } catch (e) {
        console.error("checkGog failed:", e);
        await logError("checkGog", e);
      }
    }
    // The wheel and the freebie claim are independent: their order is only a preference.
    try {
      await this.checkIndieGalaWheel(spinWheel && await shouldClaim());
    } catch (e) {
      console.error("checkIndieGalaWheel failed:", e);
      await logError("checkIndieGalaWheel", e);
    }
    // Listing only (no claim) still needs the host: without it the browser
    // blocks the cross-origin fetch, which would just fail every run.
    if (canReachIndieGala) {
      await this.runStoreCheck(
          Platforms.IndieGala, claimIndieGala, async () => this.getIndieGalaGamesList(claimIndieGala && await shouldClaim(), force), INDIEGALA_FREEBIES_URL
      );
    }
    try {
      await this.checkPrimeGaming(claimPrimeGaming, force, await shouldClaim());
    } catch (e) {
      if (claimPrimeGaming) await this.recordStoreFailure(Platforms.PrimeGaming, e);
      else console.error("checkPrimeGaming failed:", e);
    }
    if (checkMeta) {
      try {
        await this.checkMeta(force);
      } catch (e) {
        await this.recordStoreFailure(Platforms.Meta, e);
      }
    }
  },

  // The store renders in the page only, so listing takes a tab: once a day, or on "Claim now". The tab's
  // answer ("metaListing") records the health and claims.
  async checkMeta(force: boolean = false) {
    const now = new Date().toISOString();
    const lastCheck = await getStorageItem<string>(META_LAST_CHECK_KEY);
    if (!force && lastCheck && !areDatesDifferent(lastCheck, now)) return;
    await setStorageItem(META_LAST_CHECK_KEY, now);
    await this.openTabAndSendActionToContent(META_URL, "getFreeGames");
  },

  // `games` null: the page shows no cards. `catalogues` comes from the Horizon+ page only: each is listed in a tab
  // of its own, whose answer adds the unredeemed games not listed yet.
  async handleMetaListing(data: { games?: unknown; catalogues?: unknown } | undefined) {
    const { games, catalogues } = data ?? {};
    if (!Array.isArray(games)) {
      await this.recordStoreFailure(Platforms.Meta, new StoreChangedError("Meta Horizon+ page shows no games"));
      return;
    }
    const listed = (games as FreeGame[]).filter((game) => game?.platform === Platforms.Meta && isStoreListingLink(game.platform, game.link));
    let unredeemed = listed.filter((game) => game.claimed === false);
    if (Array.isArray(catalogues)) {
      await setStorageItem(META_GAMES_KEY, listed);
      await this.recordStoreOk(Platforms.Meta);
      // Signed out and no subscription look alike, so neither is recorded.
      if (listed.length === 0) {
        await logActivity(`${Platforms.Meta}: nothing marked Redeem, so signed out or no Horizon+ subscription`);
        return;
      }
      await recordLoginState(Platforms.Meta, true);
    } else {
      await updateStorageItem<FreeGame[]>(META_GAMES_KEY, (stored) => {
        const known = Array.isArray(stored) ? stored : [];
        unredeemed = unredeemed.filter((game) => !known.some((other) => other.link === game.link));
        return [...known, ...unredeemed];
      });
    }
    if (!(await this.readListOnly())) await this.claimGames(unredeemed);
    for (const link of Array.isArray(catalogues) ? catalogues : []) {
      if (!isStoreListingLink(Platforms.Meta, link)) continue;
      await this.openTabAndSendActionToContent(link, "getFreeGames").catch((e: unknown) => this.recordStoreFailure(Platforms.Meta, e));
    }
  },

  // `force` ("Claim now") asks Steam even during the pause a refusal starts.
  async checkSteam(force: boolean, shouldClaim: () => Promise<boolean>) {
    const refusedAt = await getStorageItem<unknown>(STEAM_REFUSED_AT_KEY);
    const pausedUntil = force ? null : steamPausedUntil(refusedAt, new Date());
    if (pausedUntil) {
      await logActivityUnlessRecent(`${Platforms.Steam}: refused a check, so not asked again before ${pausedUntil.toISOString()}`, SKIP_LOG_REPEAT_MS);
      return;
    }
    await this.runStoreCheck(Platforms.Steam, true, async () => {
      try {
        await this.getSteamGamesList(await shouldClaim(), force);
      } catch (e) {
        if (e instanceof StoreRefusedError) await setStorageItem(STEAM_REFUSED_AT_KEY, new Date().toISOString());
        throw e;
      }
      if (refusedAt != null) await setStorageItem(STEAM_REFUSED_AT_KEY, null);
    }, STEAM_GAMES_URL);
  },

  // Health is recorded only while the store is on: the popup shows nothing for
  // one that's off. A failed fallback tab must not abort the other stores' checks.
  async runStoreCheck(platform: Platforms, isEnabled: boolean, check: () => Promise<void>, fallbackUrl?: string) {
    try {
      await check();
      if (isEnabled) await this.recordStoreOk(platform);
    } catch (e) {
      if (!isEnabled) {
        logStoreFailure(`${platform} check`, e);
        return;
      }
      await this.recordStoreFailure(platform, e);
      // A page that can't load offline would only add a dead tab; one that refused the worker may still load.
      // Not Steam's: its refusal is likely a block on the user's address, which one more request may prolong.
      const mayLoadInTab = e instanceof StoreRefusedError && platform !== Platforms.Steam;
      if (!fallbackUrl || (classifyFailure(e) === "network" && !mayLoadInTab)) return;
      try {
        await this.openTabAndSendActionToContent(fallbackUrl, "getFreeGames");
      } catch (fallbackError) {
        console.error(`${platform} fallback tab failed:`, fallbackError);
        await logError(`${platform} fallback tab`, fallbackError);
      }
    }
  },

  // The flag is taken before anything awaits, so two requests a moment apart
  // (a double click) can't both start a run.
  async unlessRunning(run: () => Promise<void>) {
    if (this.isRunInProgress) return;
    this.isRunInProgress = true;
    try {
      await run();
    } finally {
      this.isRunInProgress = false;
    }
  },

  async recordStoreOk(platform: Platforms, outcome: string = "OK") {
    this.storeChecksThisRun++;
    this.runOutcomes = [...this.runOutcomes, { platform, outcome }];
    await recordHealthOk(platform);
  },

  async recordStoreFailure(platform: Platforms, error: unknown) {
    logStoreFailure(`${platform} check`, error);
    const problem = classifyFailure(error);
    // Signed out: the store answered, which is all health tracks.
    if (!problem) return this.recordStoreOk(platform, "signed out");
    this.storeChecksThisRun++;
    this.runOutcomes = [...this.runOutcomes, { platform, outcome: problem }];
    if (problem === "network") this.unreachableStoresThisRun++;
    const message = error instanceof Error ? error.message : String(error);
    await recordHealthError(platform, problem, error instanceof StoreNeedsUserError ? { key: error.detailKey } : message);
    // At once, as for a claim tab's: only the user can pass the check.
    if (problem === "action") await this.showProblemBadge();
  },

  // A store can refuse the worker's request (403) on every check while its page lists the games in a tab, so
  // the store is reachable (#495). A "changed" check stays: the extension still misreads that answer.
  async settleRefusedCheck(platform: Platforms) {
    const health = await getStorageItem<PlatformHealth>(healthKey(platform, "check"));
    if (unresolvedProblem(health)?.problem !== "network") return;
    await recordHealthOk(platform);
    await logActivity(`${platform}: refused the background's check, but listed its games in a tab`);
    if (!this.isRunInProgress) await this.showRunResult();
  },

  async showProblemBadge() {
    await setActionBadgeBackgroundColor(PROBLEM_BADGE_COLOR);
    await this.setBadgeText("!");
  },

  // Never throws: the run's log line comes after it.
  async showRunResult() {
    try {
      const badge = runResultBadge(await this.readRunResult());
      await setActionBadgeBackgroundColor(badge.color);
      await this.setBadgeText(badge.text);
    } catch (e) {
      console.error("showRunResult failed:", e);
      await logError("showRunResult", e);
    }
  },

  // From storage, as the popup reads it, so the badge and the popup agree.
  async readRunResult(): Promise<RunResult> {
    const granted = await this.readGrantedAccess();
    const enabled = enabledStores(await getStorageItems([...PLATFORM_FLAG_KEYS]), granted);
    const stored = await getStorageItems([
      ...enabled.flatMap((platform) => [healthKey(platform, "check"), healthKey(platform, "claim"), LOGIN_STATE_KEYS[platform]]),
      "counter", BADGE_SEEN_COUNTER_KEY, LIST_ONLY_KEY, PRIME_REGIONAL_HOST_KEY,
      PENDING_REDEMPTIONS_STORAGE_KEY, CARD_CLAIM_AT_KEY,
    ]);
    const listOnly = isListOnly(stored[LIST_ONLY_KEY]);
    const now = new Date();
    const needsYou = enabled.some((platform) => storeNeedsYou(
        stored[healthKey(platform, "check")] ?? null,
        stored[healthKey(platform, "claim")] ?? null,
        stored[LOGIN_STATE_KEYS[platform]] ?? null,
        isSignOutShown(listOnly, stored[CARD_CLAIM_AT_KEY], platform, now),
    )) || (enabled.includes(Platforms.PrimeGaming) && lacksRegionalAccess(stored[PRIME_REGIONAL_HOST_KEY], granted))
        || hasPendingRedemptions(stored[PENDING_REDEMPTIONS_STORAGE_KEY]);
    return {
      needsYou,
      claimedSinceSeen: claimedSince(stored.counter, stored[BADGE_SEEN_COUNTER_KEY]),
      listOnly,
      waitingCount: listOnly ? await this.countWaitingGames(enabled) : 0,
    };
  },

  // A game the rules skip isn't one the user waits to claim.
  async countWaitingGames(enabled: readonly Platforms[]): Promise<number> {
    const rules = await this.readSkipRules();
    return waitingGames(await readListedGames(enabled)).filter((game) => skipReason(game, rules) === null).length;
  },

  // Never throws: a notice is extra, and the run's log line comes after it.
  async notifyNewGames() {
    try {
      const stored = await getStorageItems([NOTIFY_NEW_GAMES_KEY, NOTIFIED_GAMES_KEY]);
      if (stored[NOTIFY_NEW_GAMES_KEY] !== true) return;
      const games = await this.readNoticeableGames();
      const fresh = gamesToNotify(games, stored[NOTIFIED_GAMES_KEY]);
      // Without the permission the record still follows the lists, so a later grant names only
      // what is new by then.
      if (fresh.length > 0 && await this.mayNotify()) {
        await browser.notifications.create({
          type: "basic",
          iconUrl: browser.runtime.getURL("/icon/128.png"),
          title: tPlural("newGamesNoticeTitle", fresh.length),
          message: noticeMessage(fresh),
        });
      }
      // After the notice, so one the browser refused is tried again on the next check.
      await setStorageItem(NOTIFIED_GAMES_KEY, nextNotifiedRecord(stored[NOTIFIED_GAMES_KEY], games));
    } catch (e) {
      console.error("notifyNewGames failed:", e);
      await logError("notifyNewGames", e);
    }
  },

  // The switch alone isn't enough: the permission can be taken back in the browser's settings.
  async mayNotify(): Promise<boolean> {
    if (isSafari()) return false;
    return browser.permissions.contains({ permissions: [NOTIFICATIONS_PERMISSION] });
  },

  async readNoticeableGames(): Promise<FreeGame[]> {
    const enabled = enabledStores(await getStorageItems([...PLATFORM_FLAG_KEYS]), await this.readGrantedAccess());
    const rules = await this.readSkipRules();
    return noticeableGames(await readListedGames(enabled), (game) => skipReason(game, rules) !== null);
  },

  // Off drops the record, so switching on never names games listed meanwhile; during a run, whose lists
  // change store by store, the run's end starts it.
  async handleNotifySwitch(isOn: boolean) {
    try {
      const record = isOn && !this.isRunInProgress ? nextNotifiedRecord(null, await this.readNoticeableGames()) : null;
      await setStorageItem(NOTIFIED_GAMES_KEY, record);
    } catch (e) {
      console.error("handleNotifySwitch failed:", e);
      await logError("handleNotifySwitch", e);
    }
  },

  // Firefox may close the popup on its permission prompt, leaving nobody to turn the switch on.
  async completePendingNotificationsRequest() {
    try {
      const pending = await getStorageItem(PENDING_NOTIFICATIONS_REQUEST_KEY);
      if (!notificationsRequestToComplete(pending, await this.mayNotify(), new Date())) return;
      await setStorageItem(NOTIFY_NEW_GAMES_KEY, true);
      await setStorageItem(PENDING_NOTIFICATIONS_REQUEST_KEY, null);
    } catch (e) {
      console.error("completePendingNotificationsRequest failed:", e);
      await logError("completePendingNotificationsRequest", e);
    }
  },

  // During a run the badge waits for its end, which counts the claims confirmed meanwhile.
  async handleCounterChange() {
    if (this.isRunInProgress) return;
    await this.showRunResult();
  },

  // Separate so tests can skip the retry delays.
  fetchStore(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const signal = init?.signal ?? AbortSignal.timeout(this.storeRequestTimeoutMs);
    return fetchWithRetry(input, { ...init, signal });
  },

  // Separate so tests can shorten it.
  storeRequestTimeoutMs: STORE_REQUEST_TIMEOUT_MS,

  async claimGames(
      games: FreeGame[],
      shouldContinue: () => Promise<boolean> = async () => true,
      { pickedByUser = false, beforeOpen }: { pickedByUser?: boolean; beforeOpen?: (game: FreeGame) => Promise<void> } = {}
  ) {
    if (games.length === 0) return;
    const isEpicBatch = games.some((game) => game.platform === Platforms.Epic);
    // A card's pick taken before the run may still have its Epic tab open: two checkouts never run at once.
    // The other stores' tabs don't check out with Epic, so they don't wait for it.
    if (!pickedByUser && isEpicBatch) await this.pickQueue;
    if (!pickedByUser && isEpicBatch) this.isEpicLimitReached = false;
    const progressOwner = isEpicBatch ? Platforms.Epic : games[0].platform;

    // Prime Gaming's offers share one claims page, whose script claims them all in
    // one visit. Epic's slug-less fallback link can't claim anyway: one visit is enough.
    const uniqueByLink = Array.from(new Map(games.map((g) => [g.link, g])).values());
    // The popup's "Claiming 2 of 5": one game has no count to show, so it never takes the line. Epic's claims take it
    // from any store: they take minutes, while the others' tabs open 3 s apart.
    const showsProgress = !pickedByUser && uniqueByLink.length >= 2;

    // A game the user picked is claimed in list-only mode; a run's claims stop
    // once it is on.
    const listOnlyStop = async (): Promise<ClaimStop | null> => (!pickedByUser && await this.readListOnly() ? "list only" : null);
    const stopBeforeNext = async () => (await listOnlyStop()) ?? (isEpicBatch && this.isEpicLimitReached ? "free game limit" : null)
        ?? ((await shouldContinue()) ? null : "signed out");
    try {
      for (let i = 0; i < uniqueByLink.length; i++) {
        const game = uniqueByLink[i];
        const stop = i === 0 ? await listOnlyStop() : await this.readyForNextClaim(stopBeforeNext);
        // The first game asks list-only mode only: "Claim now" opens it though Epic was recorded signed out.
        const turn = !stop && game.platform === Platforms.Epic
            ? await this.waitForEpicTurn(i === 0 ? listOnlyStop : stopBeforeNext)
            : null;
        const stopped = stop ?? turn?.stop ?? null;
        if (stopped) {
          await logActivity(`${game.platform}: ${CLAIM_STOP_NOTES[stopped]}; ${uniqueByLink.length - i} not opened`);
          break;
        }
        let tabId: number | undefined;
        try {
          if (!pickedByUser) {
            this.claimTabsThisRun++;
            if (showsProgress && this.takeClaimProgress(progressOwner, isEpicBatch)) {
              await setStorageItem(CLAIM_PROGRESS_KEY, { current: i + 1, total: uniqueByLink.length });
            }
          }
          await beforeOpen?.(game);
          tabId = await this.openClaimTab(game);
        } finally {
          // The turn took the slot as "opening": a tab that didn't open frees it.
          if (turn) this.epicCheckoutHolder = tabId ?? null;
        }
        // A tab that never got its message was closed already: nothing to wait for.
        if (turn && tabId !== undefined) {
          await this.waitForEpicCheckout(tabId, game.link, turn.note, pickedByUser || this.isUserStartedRun);
        }
      }
    } finally {
      if (showsProgress && this.claimProgressHolder === progressOwner) {
        this.claimProgressHolder = null;
        await setStorageItem(CLAIM_PROGRESS_KEY, null);
      }
    }
  },

  takeClaimProgress(owner: Platforms, takesOver: boolean): boolean {
    if (takesOver || this.claimProgressHolder === null) this.claimProgressHolder = owner;
    return this.claimProgressHolder === owner;
  },

  // One unreachable tab (404 product page, content script never injected,
  // navigation error) must not cancel the remaining claims.
  async openClaimTab(game: FreeGame): Promise<number | undefined> {
    try {
      return await this.openTabAndSendActionToContent(withEpicEnglishLocale(game.link), "claimGames");
    } catch (e) {
      console.error(`claimGames: failed to claim "${game.title}" (${game.link})`, e);
      return undefined;
    }
  },

  // The stop reason is asked before the spacing (an Epic tab reports a signed-out
  // store before it closes, so no pause is spent on a stop) and after it.
  async readyForNextClaim(stopReason: () => Promise<ClaimStop | null>): Promise<ClaimStop | null> {
    const stop = await stopReason();
    if (stop) return stop;
    await this.wait(CLAIM_TAB_SPACING_MS);
    return stopReason();
  },

  // Before every Epic claim tab, a run's or a card's pick: the slot free, 15 s after the last checkout and
  // fewer than 3 orders in 5 minutes. Every 3 s step asks the stop reason again, so no wait is spent on a stop.
  async waitForEpicTurn(stopReason: () => Promise<ClaimStop | null>): Promise<{ stop: ClaimStop | null; note: string }> {
    const waited = { slot: 0, window: 0, spacing: 0 };
    const windowWait = {};
    try {
      for (;;) {
        const stop = await stopReason();
        if (stop) return { stop, note: "" };
        await this.freeEpicSlotOfClosedTab();
        const orders = await this.readEpicOrders();
        const now = this.now();
        // No await from this check to taking the slot, so two claims can't both take it.
        const wait = this.epicCheckoutHolder === null
            ? this.epicPacingWait(orders, now)
            : { waitMs: KEEP_ALIVE_INTERVAL_MS, reason: "slot" as const };
        if (wait.waitMs <= 0 || wait.reason === null) {
          this.epicCheckoutHolder = "opening";
          const sinceCheckoutMs = epicGapSinceCheckout(this.lastEpicCheckoutEndedAt, now);
          return {
            stop: null,
            note: describeEpicClaimWait({ slotWaitedMs: waited.slot, windowWaitedMs: waited.window, sinceCheckoutMs, ordersInWindow: orders.length }),
          };
        }
        // An end already past would hide another wait's countdown.
        if (wait.reason === "window") await this.showEpicWindowWait(windowWait, now + wait.waitMs);
        else await this.endEpicWindowWait(windowWait);
        const stepMs = Math.min(wait.waitMs, KEEP_ALIVE_INTERVAL_MS);
        await pauseWithKeepAlive(stepMs, () => this.keepWorkerAlive(), (ms) => this.wait(ms));
        waited[wait.reason] += stepMs;
      }
    } finally {
      await this.endEpicWindowWait(windowWait);
    }
  },

  // A clock set back after a checkout left its end ahead: counted from now, the spacing stays 15 s at most.
  epicPacingWait(orders: readonly number[], now: number): ReturnType<typeof epicClaimWait> {
    if (this.lastEpicCheckoutEndedAt !== null && this.lastEpicCheckoutEndedAt > now) this.lastEpicCheckoutEndedAt = now;
    return epicClaimWait({ orders, lastCheckoutEndedAt: this.lastEpicCheckoutEndedAt, now });
  },

  async showEpicWindowWait(waiter: object | number, until: number): Promise<void> {
    if (this.epicWindowWaitEnds.get(waiter) === until) return;
    this.epicWindowWaitEnds.set(waiter, until);
    await this.storeEpicNextClaimAt();
  },

  async endEpicWindowWait(waiter: object | number): Promise<void> {
    if (this.epicWindowWaitEnds.delete(waiter)) await this.storeEpicNextClaimAt();
  },

  // No wait outlives the worker that waited. Written only when one is stored: the worker starts often.
  async clearStoredEpicWait(): Promise<void> {
    try {
      if ((await getStorageItem(EPIC_NEXT_CLAIM_AT_KEY)) === null) return;
    } catch (e: unknown) {
      await logError("clearStoredEpicWait", e);
    }
    await this.storeEpicNextClaimAt();
  },

  // The earliest end still to come of the window waits going on, or none: an end already past would hide a later
  // one. Never rejects: a failed write must not end the claims.
  async storeEpicNextClaimAt(): Promise<void> {
    const now = this.now();
    const ends = [...this.epicWindowWaitEnds.values()].filter((end) => end > now);
    await setStorageItem(EPIC_NEXT_CLAIM_AT_KEY, ends.length === 0 ? null : Math.min(...ends))
        .catch((e: unknown) => logError("storeEpicNextClaimAt", e));
  },

  // The claim waiting for the holding tab may not have seen it close yet: whoever sees it first ends its checkout.
  async freeEpicSlotOfClosedTab(): Promise<void> {
    const holder = this.epicCheckoutHolder;
    if (typeof holder === "number" && !(await this.isTabOpen(holder))) this.endEpicCheckout(holder, "closed");
  },

  // The slot is this tab's until the claim's wait for it ends. A gate tab gave it back at the gate and may have its
  // turn again by now: that turn's watch (watchGateCheckout) or the tab's removal ends its checkout. It reports
  // after the run moved on, so its removal drops its note.
  async waitForEpicCheckout(tabId: number, link: string, waitNote: string, isUserStarted: boolean): Promise<void> {
    this.epicClaimWaitNotes.set(tabId, waitNote);
    this.syncTabRemovalListener();
    let outcome: TabWaitOutcome | null = null;
    try {
      outcome = await this.waitForEpicClaimTab(tabId, link, isUserStarted);
    } finally {
      if (outcome !== "released") {
        this.epicClaimWaitNotes.delete(tabId);
        this.endEpicCheckout(tabId, outcome);
        this.syncTabRemovalListener();
      }
    }
  },

  // A tab still open after the cap hasn't ended its checkout, so only a close starts the 15 s.
  endEpicCheckout(tabId: number, outcome: Exclude<TabWaitOutcome, "released"> | null): void {
    if (this.epicCheckoutHolder === tabId) this.epicCheckoutHolder = null;
    if (this.epicCheckoutTabs.delete(tabId) && outcome === "closed") this.lastEpicCheckoutEndedAt = this.now();
  },

  async waitForEpicClaimTab(tabId: number, link: string, isUserStarted: boolean): Promise<TabWaitOutcome> {
    if (isUserStarted) this.userStartedClaimTabs.add(tabId);
    try {
      return await this.waitForClaimTabToClose(tabId, link);
    } finally {
      this.userStartedClaimTabs.delete(tabId);
    }
  },

  // Every Epic claim tab closes itself at the end; one still open after the cap
  // is left to the user, and the run goes on. So is one waiting for the user at a gate.
  async waitForClaimTabToClose(tabId: number, link: string): Promise<TabWaitOutcome> {
    const isGateTab = () => this.epicGateTabs.has(tabId);
    const outcome = await waitForTabToClose(async () => !isGateTab() && await this.isTabOpen(tabId), (ms) => this.wait(ms));
    if (outcome === "closed" && isGateTab()) {
      await logActivity(`${Platforms.Epic} claim ${pageAddress(link)}: waits for the user at a gate, so the next game goes on`);
      return "released";
    }
    if (outcome === "timed out") await this.logClaimTabStillOpen(link);
    return outcome;
  },

  async logClaimTabStillOpen(link: string | undefined): Promise<void> {
    const minutes = EPIC_CLAIM_TAB_MAX_WAIT_MS / 60_000;
    await logActivity(`${Platforms.Epic} claim ${pageAddress(link)}: tab still open after ${minutes} minutes, so the next claim goes on`);
  },

  // An extension API call, so polling it also keeps Chrome's worker awake.
  // Chrome and Firefox reject for a closed tab.
  async isTabOpen(tabId: number): Promise<boolean> {
    try {
      return (await browser.tabs.get(tabId)) != null;
    } catch {
      return false;
    }
  },

  // The cheapest extension API call: each one resets Chrome's 30 s idle timer
  // for an MV3 worker, which a pending timer doesn't.
  async keepWorkerAlive(): Promise<void> {
    try {
      await browser.runtime.getPlatformInfo();
    } catch {
      // Only the call matters, not its answer.
    }
  },

  async readSkipRules(): Promise<SkipRules> {
    const [stored, granted] = await Promise.all([getStorageItems([...SKIP_RULE_KEYS]), this.readGrantedAccess()]);
    return readSkipRules(stored, hasAccessFor(SKIP_AI_KEY, granted));
  },

  // Through fetchStore, so a lookup that never answers can't hold the run open.
  steamTraitLookups(rules: SkipRules, country: string): SteamTraitLookups {
    const fetcher = (url: string) => this.fetchStore(url);
    return {
      ...(rules.minPositivePercent !== null && { rating: (appId: number) => resolvePositivePercent(appId, fetcher) }),
      ...(rules.aiDisclosed && { aiDisclosures: (appIds: number[]) => fetchSteamAiDisclosures(appIds, country, fetcher) }),
    };
  },

  // Logs the skipped ones once a day while they stay the same: every run would repeat the
  // line, and the log keeps only 30 entries.
  async withoutSkipped(platform: Platforms, games: readonly FreeGame[], rules: SkipRules): Promise<FreeGame[]> {
    const reasons = games.map((game) => skipReason(game, rules)).filter((reason) => reason !== null);
    if (reasons.length > 0) {
      const named = [...new Set(reasons.map(describeSkipReason))].join(", ");
      const text = `${platform}: ${reasons.length} ${reasons.length === 1 ? "game" : "games"} skipped by your rules (${named})`;
      await logActivityUnlessRecent(text, SKIP_LOG_REPEAT_MS);
    }
    return games.filter((game) => skipReason(game, rules) === null);
  },

  async withSteamTraitsLogged(games: readonly FreeGame[], previous: readonly FreeGame[], country: string | null): Promise<FreeGame[]> {
    const lookups = this.steamTraitLookups(await this.readSkipRules(), country ?? "US");
    const { games: result, failures } = await withSteamTraits(games, previous, lookups);
    for (const failure of failures) await logActivity(`${Platforms.Steam}: ${failure}, so no game was skipped for it`);
    return result;
  },

  // A Steam search tab's listing, when the background couldn't read the page itself. Its rows carry no
  // ownership answer, so the last known marks stay on show; claims go as before.
  async storeSteamPageList(listed: FreeGame[], country: string | null): Promise<FreeGame[]> {
    const previous: FreeGame[] = await getStorageItem("steamGames") || [];
    const games = await this.withSteamTraitsLogged(listed, previous, country);
    await setStorageItem("steamGames", withLastSteamMarks(games, previous));
    await this.setAsideStaleSteamWarning(games);
    return games;
  },

  // For a Steam key won on IndieGala's wheel.
  keyFlowDeps(): KeyFlowDeps {
    return {
      openTab: async (url, action, data) => {
        await this.openTabAndSendActionToContent(url, action, data);
      },
      fetchImpl: (input, init) => this.fetchStore(input, init),
      wait: (ms) => this.wait(ms),
    };
  },

  async steamRegisterKey(tabId: number): Promise<boolean> {
    const [injection] = await browser.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: registerKeyInMainWorld,
    });
    return injection?.result === true;
  },

  // Answers once Steam has: the claim tab closes after this. A request that failed may still have
  // added the game (its page was gone before Steam answered, #404, #423, #427), so the library decides.
  async steamAddFreeLicense(tabId: number, subId: number, pageUrl: string): Promise<SteamFreeLicenseOutcome> {
    let outcome: SteamFreeLicenseOutcome;
    try {
      const [injection] = await browser.scripting.executeScript({
        target: { tabId },
        world: "MAIN",
        args: [subId],
        func: addFreeLicenseInMainWorld,
      });
      outcome = parseSteamFreeLicenseOutcome(injection?.result);
    } catch (e) {
      await logError("steamAddFreeLicense", e);
      outcome = "failed";
    }
    if (outcome !== "failed" || !(await this.isSteamGameOwned(pageUrl))) return outcome;
    await logActivity(`${Platforms.Steam} claim ${pageAddress(pageUrl)}: Add to Account failed, but the game is in the library`);
    return "sent";
  },

  async isSteamGameOwned(pageUrl: string): Promise<boolean> {
    const appId = steamAppId(pageUrl);
    if (appId === null) return false;
    for (const delayMs of [0, STEAM_OWNERSHIP_RECHECK_MS]) {
      if (delayMs > 0) await this.wait(delayMs);
      const owned = await this.loadSteamOwnedApps();
      if (owned === null) return false;
      if (owned.has(appId)) return true;
    }
    return false;
  },

  // Answered with the page's own button, as the user would.
  async steamPassAgeCheck(tabId: number): Promise<SteamAgeCheckOutcome> {
    const [injection] = await browser.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: passAgeCheckInMainWorld,
    });
    return parseSteamAgeCheckOutcome(injection?.result);
  },

  // Inactive tabs, so a claim run never steals focus. A tab whose script never
  // takes the message has nothing driving it, so it's closed.
  async openTabAndSendActionToContent(url: string, action: string, data?: unknown): Promise<number | undefined> {
    const tab = await browser.tabs.create({ url, active: false });
    if (!tab || !tab.id) return undefined;
    const message: MessageRequest = data === undefined ? { target: "content", action } : { target: "content", action, data };
    try {
      await this.waitForTabToLoad(tab.id);
      if (url.includes("amazon.")) await this.noteLunaSite(tab.id);
      try {
        await this.sendMessageWithRetry(tab.id, message);
      } catch {
        await this.sendToLandedPage(tab.id, url, message);
      }
      return tab.id;
    } catch (e) {
      await this.logUnansweredTab(url, action, tab.id, e);
      await browser.tabs.remove(tab.id).catch(() => {
        // Already closed (e.g. by the user).
      });
      throw e;
    }
  },

  // Luna moves a claims page to another country's site after it loads (#172), where its script isn't
  // listening or registered yet: add it and ask once more (oncePerPageRun ignores a second copy).
  async sendToLandedPage(tabId: number, url: string, message: MessageRequest) {
    await this.waitForTabToLoad(tabId);
    if (url.includes("amazon.")) await this.noteLunaSite(tabId);
    const landed = await browser.tabs.get(tabId).then((tab) => tab?.url, () => undefined);
    const scriptId = runtimeScriptForUrl(landed);
    if (scriptId) {
      await browser.scripting.executeScript({
        target: { tabId, allFrames: RUNTIME_CONTENT_SCRIPTS[scriptId].allFrames },
        files: [`content-scripts/${scriptId}.js`],
      }).catch((e: unknown) => console.warn(`Adding the ${scriptId} script to tab ${tabId} failed:`, e));
    }
    await this.sendMessageWithRetry(tabId, message);
  },

  // Such a tab often ended up somewhere else (a sign-in or error page) where no
  // content script runs, and would otherwise go unseen.
  async logUnansweredTab(url: string, action: string, tabId: number, error: unknown) {
    const landed = await browser.tabs.get(tabId).then((tab) => tab?.url, () => undefined);
    const requested = pageAddress(url);
    const elsewhere = landed && pageAddress(landed) !== requested ? `; it was on ${pageAddress(landed)}` : "";
    const reason = error instanceof Error ? error.message : String(error);
    await logActivity(`${action} tab for ${requested} got no answer${elsewhere} (${reason})`);
  },

  // Any tab that lands on a regional Luna site (a claims page Amazon
  // redirected) tells which site is the user's, for free.
  async noteLunaSite(tabId: number) {
    try {
      const host = lunaRegionalHostOf((await browser.tabs.get(tabId)).url);
      if (host) await setStorageItem(PRIME_REGIONAL_HOST_KEY, host);
    } catch (e) {
      console.warn("Reading a tab's Luna site failed:", e);
    }
  },

  // The content script listens from document_idle, which can land slightly after
  // the tab reports "complete": retry rather than lose the claim.
  async sendMessageWithRetry(
      tabId: number,
      message: MessageRequest,
      maxRetries = 10,
      delayMs = 300
  ) {
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        return await browser.tabs.sendMessage(tabId, message);
      } catch (e) {
        if (attempt === maxRetries - 1) {
          console.error(`sendMessageWithRetry: content script unreachable in tab ${tabId}`, e);
          throw e;
        }
        await this.wait(delayMs);
      }
    }
  },

  // Run requests are answered at once and their claims go on: paced Epic claims
  // can take many minutes, and Chrome may not hold a message open that long.
  answerMessage(request: MessageRequest, sender?: Browser.runtime.MessageSender): Promise<unknown> {
    const handling = this.receiveMessage(request, sender);
    if (!isRunRequest(request)) return handling;
    handling.catch(() => undefined);
    return Promise.resolve(undefined);
  },

  async receiveMessage(request: MessageRequest, sender?: Browser.runtime.MessageSender) {
    try {
      return await this.handleMessage(request, sender);
    } catch (e) {
      await logError(`message "${scrubText(String(request?.action), 40)}"`, e);
      throw e;
    }
  },

  async handleMessage(request: MessageRequest, sender?: Browser.runtime.MessageSender) {
    if (request.target !== "background") return;
    if (POPUP_ACTIONS.has(request.action) && isFromWebPage(sender)) return;

    if (request.action === "claim") {
      await this.unlessRunning(() => this.getFreeGamesList(true, undefined, "Claim now"));
    } else if (request.action === "retryEpicClaim") {
      await this.unlessRunning(() => this.retryEpicClaim());
    } else if (request.action === "dismissHealthWarning") {
      await this.dismissHealthWarning(request.data?.platform, request.data?.at);
    } else if (request.action === "claimListedGame") {
      await this.claimListedGame(request.data);
    } else if (request.action === "claimFreeGames") {
      // A store page's listing, from runStoreCheck's fallback tab.
      const sent: FreeGame[] = Array.isArray(request.data?.freeGames) ? request.data.freeGames : [];
      const listed = sent.filter((game) => isStoreListingLink(game?.platform, game?.link));
      const indieGalaListed = listed.filter((game) => game.platform === Platforms.IndieGala);
      if (indieGalaListed.length > 0) await this.storeIndieGalaList(indieGalaListed);
      const steamListed = listed.filter((game) => game.platform === Platforms.Steam);
      const country = typeof request.data?.country === "string" ? request.data.country : null;
      const steamGames = steamListed.length > 0 ? await this.storeSteamPageList(steamListed, country) : [];
      if (indieGalaListed.length > 0) await this.settleRefusedCheck(Platforms.IndieGala);
      if (steamListed.length > 0) await this.settleRefusedCheck(Platforms.Steam);
      if (request.data?.loggedIn === false) return;
      if (await this.readListOnly()) {
        const count = listed.length;
        await logActivity(`list only: ${count} ${count === 1 ? "game a store page listed was" : "games a store page listed were"} not claimed`);
        return;
      }
      const games: FreeGame[] = await this.filterAccessibleGames(listed.filter((game) => game.platform !== Platforms.Steam));
      // IndieGala's fallback listing tab sends every listed freebie: the same
      // records decide which still need a claim.
      const freebies = games.filter((game) => game.platform === Platforms.IndieGala);
      const steam = await this.withoutSkipped(Platforms.Steam, steamGames, await this.readSkipRules());
      const others = [...steam, ...games.filter((game) => game.platform !== Platforms.IndieGala)];
      if (freebies.length > 0) await this.claimIndieGalaFreebies(freebies);
      if (others.length > 0) await this.claimGames(others);
    } else if (request.action === "metaListing") {
      await this.handleMetaListing(request.data);
    } else if (request.action === "metaClaimResult") {
      const outcome = request.data?.outcome;
      if (outcome === "failed") {
        await recordHealthError(Platforms.Meta, "unfinished", "no Redeem button, or no Install after it", new Date(), "claim");
      } else if (outcome === "claimed" || outcome === "owned") {
        await recordHealthOk(Platforms.Meta, new Date(), "claim");
      }
    } else if (request.action === "indieGalaClaimResult") {
      const report = parseClaimReport(request.data?.outcome);
      if (report) await this.recordIndieGalaClaimReport(report, sender?.url);
    } else if (request.action === "steamAddFreeLicense") {
      const subId = Number(request.data?.subId);
      const tabId = sender?.tab?.id;
      const pageUrl = sender?.url;
      if (tabId == null || !pageUrl?.startsWith("https://store.steampowered.com/") || !Number.isInteger(subId)) return "failed";
      return this.steamAddFreeLicense(tabId, subId, pageUrl);
    } else if (request.action === "steamPassAgeCheck") {
      const tabId = sender?.tab?.id;
      if (tabId == null || !isSteamAgeCheckPage(sender?.url)) return "failed";
      const outcome = await this.steamPassAgeCheck(tabId);
      await logActivity(`${Platforms.Steam} claim ${pageAddress(sender?.url)}: ${outcome === "sent" ? "answered Steam's age check" : `Steam's age check not answered (${outcome})`}`);
      return outcome;
    } else if (request.action === "updateFrequency") {
      await this.initializeAlarms();
    } else if (request.action === "updateActive") {
      await this.initializeAlarms();
      // Switching it on checks now if a check is due, not only from the next
      // alarm or browser start on.
      await this.checkIfActiveAndDue();
    } else if (request.action === "recheckLogins") {
      await this.recheckLogins();
    } else if (request.action === "reportHealth") {
      // A claim tab's outcome; no problem means it worked.
      const platform = request.data?.platform as Platforms | undefined;
      if (!platform) return;
      const page = pageAddress(sender?.url);
      const note = this.claimNote(sender?.tab?.id, request.data?.note);
      // Amazon moves a claim tab to other addresses, so Prime Gaming's says which offer it opened for.
      const offerUrl = platform === Platforms.PrimeGaming && typeof request.data.offerUrl === "string" ? request.data.offerUrl : undefined;
      if (request.data?.problem === undefined) {
        await recordHealthOk(platform, new Date(), "claim", offerUrl && claimGameKey(platform, offerUrl));
        await logActivity(`${platform} claim ${page}: OK${note ? ` (${note})` : ""}`);
        // The tab confirmed its claim before this OK, so the badge then still showed an older warning's "!".
        if (!this.isRunInProgress) await this.showRunResult();
        return;
      }
      const problem = parseHealthProblem(request.data.problem);
      if (!problem) return;
      if (offerUrl) await this.stampPrimeReport(offerUrl);
      const detailKey = parseHealthDetailKey(request.data?.detailKey);
      if (detailKey === "healthEpicFreeGameLimit") this.isEpicLimitReached = true;
      await this.recordClaimProblem(platform, problem, detailKey, note, offerUrl ?? sender?.url);
    } else if (request.action === "primeClaimNotTried") {
      // Signed out or without Prime, which the popup says elsewhere: this try is no failed claim.
      if (typeof request.data?.offerUrl === "string") await this.stampPrimeReport(request.data.offerUrl);
    } else if (request.action === "bringTabToFront") {
      await this.showCheckTab(sender);
    } else if (request.action === "fabCheckoutTask") {
      return this.giveFabCheckoutTask(sender);
    } else if (request.action === "fabCheckoutStarted") {
      const tabId = this.fabCheckoutTabOf(sender);
      if (tabId !== null) this.epicCheckoutTabs.add(tabId);
    } else if (request.action === "fabCheckoutCaptcha") {
      if (this.fabCheckoutTabOf(sender) === null) return;
      await recordHealthError(Platforms.Fab, "captcha", { key: "healthEpicCaptcha" }, new Date(), "claim");
      await this.showProblemBadge();
      await this.showCheckTab(sender);
    } else if (request.action === "fabCheckoutEnd") {
      const tabId = this.fabCheckoutTabOf(sender);
      const end = parseFabCheckoutEnd(request.data);
      if (tabId !== null && end) this.fabCheckouts.get(tabId)?.settle(end);
    } else if (request.action === "epicGateWaiting") {
      const tab = sender?.tab;
      if (tab?.id == null) return;
      this.epicGateTabs.add(tab.id);
      this.tabsAtGate.add(tab.id);
      this.syncTabRemovalListener();
      // A tab at a gate holds no checkout, also one meeting a second gate after its turn: past it, it asks again.
      if (this.epicCheckoutHolder === tab.id) {
        this.epicCheckoutHolder = null;
        this.gateCheckoutWatches.delete(tab.id);
      }
      // A tab shown or seen before isn't brought forward again: after a worker restart, the user may have left it.
      const isNew = request.data?.hasBeenVisible !== true && request.data?.wasShown !== true;
      const since = request.data?.since;
      if (typeof since === "number" && Number.isFinite(since)) this.gateWarningSince = new Map(this.gateWarningSince).set(tab.id, since);
      const place = await this.showToUser(tab.id, tab.windowId, isNew);
      await this.keepGateWarning(tab.id, sender?.url, since, request.data?.note);
      // The tab then stops sending its first report's time, so a restarted worker can't bring the warning back.
      return { place, isWarningSetAside: this.gateWarningsSetAside.has(tab.id) };
    } else if (request.action === "epicGateLeft") {
      const tabId = sender?.tab?.id;
      if (tabId == null) return;
      await logActivity(`${Platforms.Epic} claim ${pageAddress(sender?.url)}: the user left the page at Epic's gate`);
      await this.leaveGate(tabId);
    } else if (request.action === "epicCheckoutTurn") {
      const tabId = sender?.tab?.id;
      if (tabId == null) return;
      // Past its gate, the claim goes on by itself: the next tab that needs the user is shown.
      await this.stopNeedingUser(tabId);
      return this.answerCheckoutTurn(tabId, sender?.url);
    } else if (request.action === "showStalledCheckout") {
      const tab = sender?.tab;
      if (tab?.id == null || tab.windowId == null) return "left";
      return this.showStalledCheckout(tab.id, tab.windowId);
    } else if (request.action === "epicSignInTask") {
      return this.isEpicSignInTab(sender);
    } else if (request.action === "epicSignInResult") {
      const outcome = parseEpicSelectOutcome(request.data?.outcome);
      if (this.epicSignIn && outcome && outcome !== "selected" && await this.isEpicSignInTab(sender)) this.epicSignIn.end = outcome;
    } else if (request.action === "epicClaimSignedOut") {
      await this.recordEpicClaimSignedOut(sender?.url, "");
    } else if (request.action === "epicClaimPageLeft") {
      if (sender?.tab?.id != null) await this.stopNeedingUser(sender.tab.id);
      await this.handleEpicPageLeft(sender?.tab?.id, sender?.url, parseHealthNote(request.data?.note));
    } else if (request.action === "epicClaimUnavailable") {
      // The game comes from the tab's own address, not the message.
      const url = sender?.url;
      const key = url ? epicProductKey(url) : null;
      if (!key) return;
      await this.addEpicProductKey(EPIC_UNAVAILABLE_KEY, key);
      await logActivity(`${Platforms.Epic} claim ${pageAddress(url)}: not available in this account's region or platform, so not tried again while it's free`);
    } else if (request.action === "claimConfirmed") {
      const claim = parseClaimConfirmed(request.data);
      if (!claim) return false;
      await recordConfirmedClaim(claim, sender?.url);
      return true;
    } else if (request.action === "epicClaimNoProductPage") {
      // Epic sent a claim tab to a /site/ page (see epicPageState.ts): logged
      // for problem reports; the game's attempt stands, so it's tried tomorrow.
      await logActivity(`${Platforms.Epic} claim ${pageAddress(sender?.url)}: no product page, so tried again tomorrow`);
    } else if (request.action === "epicClaimPageError") {
      // Epic's "content unavailable" page (see epicPageState.ts) went away within minutes (#336, #386): no
      // warning, and the game's attempt stands, so it is tried again after its retry interval.
      const reload = request.data?.afterReload === true ? ", also after a reload" : "";
      await logActivity(`${Platforms.Epic} claim ${pageAddress(sender?.url)}: Epic showed its "content unavailable" page${reload}, so it is tried again later`);
    } else if (request.action === "epicClaimNotFree") {
      // The checkout showed a price (see epicOrderTotal.ts). Only the region block settles a game:
      // the attempt stands, so the next run after its retry interval tries again.
      await logActivity(`${Platforms.Epic} claim ${pageAddress(sender?.url)}: Epic's checkout showed a price, so no order was placed and it is tried again`);
    } else if (request.action === "epicClaimPriced") {
      // Its page says "Buy Now": the sale ended, or Epic doesn't give it away in this country.
      // Not settled, since a stale page or a wrong read must not cost a free game.
      await logActivity(`${Platforms.Epic} claim ${pageAddress(sender?.url)}: Epic's page sells it (no free "Get"), so it is tried again`);
    } else if (request.action === "steamClaimNoFreeOffer") {
      // No warning: a sale that ended looks the same. The attempt stands, so the game is tried again tomorrow.
      await logActivity(`${Platforms.Steam} claim ${pageAddress(sender?.url)}: no free offer on its page, so not claimed`);
    } else if (request.action === "epicCheckoutStarted") {
      const tabId = sender?.tab?.id;
      if (tabId != null) this.epicCheckoutTabs.add(tabId);
    } else if (request.action === "epicOrderPlaced") {
      await this.recordEpicOrder();
    } else if (request.action === "epicClaimed") {
      // Claimed or already in the library; the game comes from the tab's own address.
      const key = sender?.url ? epicProductKey(sender.url) : null;
      if (key) {
        await this.addEpicProductKey(EPIC_CLAIMED_KEY, key);
        await addListedClaims().catch((e: unknown) => logError("addListedClaims", e));
      }
    } else if (request.action === "pendingRedemption") {
      return await this.changePendingRedemptions(request.data);
    } else if (request.action === "stashMicrosoftCode") {
      await stashMicrosoftCode(sender);
    } else if (request.action === "takeMicrosoftCode") {
      return await takeMicrosoftCode(sender);
    } else if (request.action === "wheelSignedOut") {
      // The day's spin is still to come: the next run retries once a check
      // sees the session again.
      await setStorageItem("indieGalaWheelLastCheck", null);
      await recordLoginState(Platforms.IndieGala, false);
    } else if (request.action === "wheelSpun") {
      const outcome = await collectWonSteamKeys(String(request.data?.label ?? ""), this.keyFlowDeps());
      if (outcome === "pending") await this.showProblemBadge();
    } else if (request.action === "giftKeysRead") {
      // The page's address comes from the browser, not the message.
      const giftUrl = sender?.url;
      if (!isIndieGalaGiftUrl(giftUrl)) return;
      if (await handleGiftKeys(giftUrl!, parseGiftKeys(request.data?.keys), this.keyFlowDeps())) await this.showProblemBadge();
    } else if (request.action === "steamRegisterKey") {
      const tabId = sender?.tab?.id;
      if (tabId != null && sender?.url?.startsWith(STEAM_ACTIVATION_PAGE)) return this.steamRegisterKey(tabId);
    } else if (request.action === "steamKeyResult") {
      const report = parseSteamKeyReport(request.data);
      if (report && await recordSteamKeyResult(report) === "pending") await this.showProblemBadge();
    } else if (request.action === "closeTab") {
      const tabId = sender?.tab?.id;
      if (tabId != null) {
        await this.returnFromStalledCheckout(tabId, sender?.tab?.active === true);
        try {
          await browser.tabs.remove(tabId);
        } catch (e) {
          // Tab may already be closed (e.g. the user closed it manually).
        }
      }
    }
  },

  // Firefox and Edge slow a background tab's checkout for minutes (#386). Only selected: no one needs to act,
  // so the window is neither flagged nor raised, and a minimized one stays hidden. A scheduled claim doesn't
  // take the tab of a user who is in the browser.
  async showStalledCheckout(tabId: number, windowId: number): Promise<"shown" | "left"> {
    if (!this.userStartedClaimTabs.has(tabId) && !(await this.isBrowserInBackground())) return "left";
    try {
      const [userTab] = await browser.tabs.query({ active: true, windowId });
      // A PIN being typed or a captcha being solved must not lose its tab.
      if (userTab?.id != null && userTab.id !== tabId && this.isWaitingForUser(userTab.id)) return "left";
      if (userTab?.id != null && userTab.id !== tabId) this.stalledCheckoutReturnTabs.set(tabId, userTab.id);
      await browser.tabs.update(tabId, { active: true });
      return "shown";
    } catch (e) {
      console.warn("showStalledCheckout failed:", e);
      return "left";
    }
  },

  // Past its gate, a tab asks before "Get": its turn comes as a run's tab's would, once no other tab holds the
  // checkout and the spacing and order window allow. At 0 the checkout is the tab's.
  async answerCheckoutTurn(tabId: number, url: string | undefined): Promise<{ waitMs: number }> {
    await this.freeEpicSlotOfClosedTab();
    const orders = await this.readEpicOrders();
    const now = this.now();
    const holder = this.epicCheckoutHolder;
    // No await from this check to taking the slot, so two claims can't both take it.
    const wait = holder !== null && holder !== tabId
        ? { waitMs: KEEP_ALIVE_INTERVAL_MS, reason: "slot" as const }
        : this.epicPacingWait(orders, now);
    const waited = gateTurnWaitAt(this.gateTurnWaits.get(tabId), now);
    if (wait.waitMs <= 0 || wait.reason === null) {
      this.epicCheckoutHolder = tabId;
      this.gateTurnWaits.delete(tabId);
      // Its run's note told the wait before its tab opened, which may be many orders ago.
      this.epicClaimWaitNotes.set(tabId, describeEpicClaimWait({
        slotWaitedMs: waited.slotMs,
        windowWaitedMs: waited.windowMs,
        sinceCheckoutMs: epicGapSinceCheckout(this.lastEpicCheckoutEndedAt, now),
        ordersInWindow: orders.length,
      }));
      this.syncTabRemovalListener();
      void this.watchGateCheckout(tabId, url);
      await this.endEpicWindowWait(tabId);
      return { waitMs: 0 };
    }
    this.gateTurnWaits.set(tabId, { ...waited, reason: wait.reason });
    this.syncTabRemovalListener();
    if (wait.reason === "window") await this.showEpicWindowWait(tabId, now + wait.waitMs);
    else await this.endEpicWindowWait(tabId);
    return { waitMs: wait.waitMs };
  },

  changeFront<T>(change: () => Promise<T>): Promise<T> {
    const changed = this.frontChanges.then(change);
    this.frontChanges = changed.catch(() => undefined);
    return changed;
  },

  // A gate tab at its gate or a tab at a captcha or Cloudflare's check. A gate tab reports again every 20 s: the one
  // in front isn't brought forward again, and a waiting one keeps its place. The rest are shown one by one as the tab
  // in front stops needing the user.
  showToUser(tabId: number, windowId: number | undefined, shouldBringForward: boolean): Promise<"shown" | "queued"> {
    return this.changeFront(async () => {
      if (this.tabInFront === tabId) return "shown";
      await this.passOverFrontIfDone();
      if (this.tabInFront === tabId) return "shown";
      if (this.tabInFront !== null) {
        if (!this.tabsToShow.some((tab) => tab.tabId === tabId)) this.tabsToShow = [...this.tabsToShow, { tabId, windowId }];
        return "queued";
      }
      this.tabInFront = tabId;
      if (shouldBringForward) await this.bringTabToFront(tabId, windowId);
      return "shown";
    });
  },

  // Within changeFront only.
  async passOverFrontIfDone(): Promise<void> {
    const inFront = this.tabInFront;
    if (inFront === null || await this.isStillWaitingForUser(inFront)) return;
    this.tabInFront = null;
    await this.showNextTabNow();
  },

  // Within changeFront only.
  async showNextTabNow(): Promise<void> {
    while (this.tabsToShow.length > 0) {
      const [next, ...rest] = this.tabsToShow;
      this.tabsToShow = rest;
      if (await this.isStillWaitingForUser(next.tabId)) {
        this.tabInFront = next.tabId;
        await this.bringTabToFront(next.tabId, next.windowId);
        return;
      }
    }
  },

  // Closed, or a check tab the user took to another page. Cloudflare's check reloads its own page, so the page's
  // host and path decide, not a page load. A tab may stop waiting while its address is read.
  async isStillWaitingForUser(tabId: number): Promise<boolean> {
    let url: string | undefined;
    try {
      url = (await withTimeout(browser.tabs.get(tabId), TAB_CALL_TIMEOUT_MS)).url;
    } catch {
      return false;
    }
    if (!this.isWaitingForUser(tabId)) return false;
    const page = this.tabsAtCheck.get(tabId);
    if (page == null || url === undefined || pageAddress(url) === page) return true;
    this.forgetCheckTab(tabId);
    return false;
  },

  forgetCheckTab(tabId: number): void {
    if (!this.tabsAtCheck.has(tabId)) return;
    this.tabsAtCheck = new Map([...this.tabsAtCheck].filter(([id]) => id !== tabId));
    this.syncTabRemovalListener();
  },

  isWaitingForUser(tabId: number): boolean {
    return this.tabsAtGate.has(tabId) || this.tabsAtCheck.has(tabId);
  },

  // Dismiss and the switch going off are the user's: the gate warnings they covered stay aside, even after a later
  // error drops the record's mark. Dismiss covers only gates that began by the warning its dialog showed (`shownAt`).
  setGateWarningsAside(platform: Platforms, shownAt?: string): void {
    if (platform !== Platforms.Epic) return;
    const shown = shownAt === undefined ? Infinity : Date.parse(shownAt);
    const covered = [...this.tabsAtGate].filter((tabId) => (this.gateWarningSince.get(tabId) ?? Infinity) <= shown);
    if (covered.length === 0) return;
    this.gateWarningsSetAside = new Set([...this.gateWarningsSetAside, ...covered]);
  },

  // What each Epic claim tab waited for goes first in its reports.
  claimNote(tabId: number | undefined, reported: unknown): string | undefined {
    const waitNote = tabId == null ? undefined : this.epicClaimWaitNotes.get(tabId);
    const note = parseHealthNote(reported);
    return waitNote === undefined ? note : withWaitNote(waitNote, note, MAX_HEALTH_NOTE_LENGTH);
  },

  // The next game's OK clears Epic's claim warning while this tab still waits at its gate, for up to 30 minutes.
  // Never throws: the tab's answer must still go back.
  async keepGateWarning(tabId: number, url: string | undefined, since: unknown, note: unknown): Promise<void> {
    if (this.gateWarningsSetAside.has(tabId) || typeof since !== "number" || !Number.isFinite(since)) return;
    try {
      const outcome = await recordWaitingWarningAgain(Platforms.Epic, "claim", {
        problem: "action",
        detailKey: "healthEpicGate",
        note: this.claimNote(tabId, note),
        game: claimGameKey(Platforms.Epic, url),
      }, new Date(since));
      if (outcome === "setAside") this.gateWarningsSetAside = new Set(this.gateWarningsSetAside).add(tabId);
      if (outcome === "recorded" && !this.isRunInProgress) await this.showRunResult();
    } catch (e: unknown) {
      await logError("keepGateWarning", e);
    }
  },

  // tabs.onRemoved wakes the worker for every tab closed in the browser, so it is listened to only while a tab's
  // state here waits for its close. A restarted worker has none until a gate tab's report or a turn rebuilds it.
  syncTabRemovalListener(): void {
    const isNeeded = this.epicClaimWaitNotes.size > 0 || this.gateTurnWaits.size > 0 || this.epicGateTabs.size > 0
        || this.tabsAtCheck.size > 0;
    const listener = this.tabRemovalListener;
    if (isNeeded && listener === null) {
      const added = (tabId: number) => void this.handleTabRemoved(tabId);
      this.tabRemovalListener = added;
      browser.tabs.onRemoved.addListener(added);
    } else if (!isNeeded && listener !== null) {
      browser.tabs.onRemoved.removeListener(listener);
      this.tabRemovalListener = null;
    }
  },

  // No claim waits for a gate tab's own checkout, so this one keeps Chrome's worker up through it (a restarted
  // worker would forget who holds the checkout) and ends it, like a run's claim tab, at its close or the cap.
  async watchGateCheckout(tabId: number, url: string | undefined): Promise<void> {
    if (this.gateCheckoutWatches.has(tabId)) return;
    const watch = {};
    this.gateCheckoutWatches.set(tabId, watch);
    const isCurrent = () => this.gateCheckoutWatches.get(tabId) === watch;
    try {
      const outcome = await waitForTabToClose(async () => isCurrent() && await this.isTabOpen(tabId), (ms) => this.wait(ms));
      if (!isCurrent()) return;
      if (outcome === "timed out") {
        await this.logClaimTabStillOpen(url);
        this.endEpicCheckout(tabId, "timed out");
      } else {
        await this.endGateTab(tabId);
      }
    } finally {
      if (isCurrent()) this.gateCheckoutWatches.delete(tabId);
    }
  },

  // No claim waits for a gate tab, so its close is seen here. A closed tab reports nothing more: any tab's note
  // and countdown go.
  async handleTabRemoved(tabId: number): Promise<void> {
    this.epicClaimWaitNotes.delete(tabId);
    this.gateTurnWaits.delete(tabId);
    await this.endEpicWindowWait(tabId);
    if (this.epicGateTabs.has(tabId)) await this.endGateTab(tabId);
    await this.stopNeedingUser(tabId);
  },

  // Not only for tabs in epicGateTabs: a worker restarted while the user was at the gate has forgotten it.
  // Seen twice (its watch and its removal), the second time changes nothing.
  async endGateTab(tabId: number): Promise<void> {
    this.epicGateTabs.delete(tabId);
    this.endEpicCheckout(tabId, "closed");
    await this.stopNeedingUser(tabId);
  },

  // The page went, so the tab claims nothing more and its checkout, if any, didn't end. It stays in epicGateTabs:
  // a run that hasn't seen it wait yet must still not wait for it.
  async leaveGate(tabId: number): Promise<void> {
    this.endEpicCheckout(tabId, null);
    await this.stopNeedingUser(tabId);
  },

  async stopNeedingUser(tabId: number): Promise<void> {
    this.tabsAtGate.delete(tabId);
    this.forgetCheckTab(tabId);
    if (this.gateWarningsSetAside.has(tabId)) this.gateWarningsSetAside = new Set([...this.gateWarningsSetAside].filter((id) => id !== tabId));
    if (this.gateWarningSince.has(tabId)) this.gateWarningSince = new Map([...this.gateWarningSince].filter(([id]) => id !== tabId));
    this.syncTabRemovalListener();
    await this.changeFront(async () => {
      this.tabsToShow = this.tabsToShow.filter((tab) => tab.tabId !== tabId);
      if (this.tabInFront !== tabId) return;
      this.tabInFront = null;
      await this.showNextTabNow();
    });
  },

  // No browser window has focus while the user is in another app. Unknown counts as in the browser.
  async isBrowserInBackground(): Promise<boolean> {
    try {
      return (await browser.windows.getLastFocused()).focused === false;
    } catch {
      return false;
    }
  },

  // Before the claim tab goes, so the browser doesn't select its neighbour. Not if the user moved on meanwhile.
  async returnFromStalledCheckout(tabId: number, isClaimTabSelected: boolean) {
    const userTabId = this.stalledCheckoutReturnTabs.get(tabId);
    this.stalledCheckoutReturnTabs.delete(tabId);
    if (userTabId == null || !isClaimTabSelected) return;
    await browser.tabs.update(userTabId, { active: true }).catch((e: unknown) => console.warn("returnFromStalledCheckout failed:", e));
  },

  // A claim tab at a captcha or Cloudflare's check, with the page it asked from.
  async showCheckTab(sender: Browser.runtime.MessageSender | undefined): Promise<void> {
    const tab = sender?.tab;
    if (tab?.id == null) return;
    this.tabsAtCheck = new Map(this.tabsAtCheck).set(tab.id, sender?.url ? pageAddress(sender.url) : null);
    this.syncTabRemovalListener();
    // Asked again (another captcha), the tab in front comes forward again.
    if (this.tabInFront === tab.id) await this.bringTabToFront(tab.id, tab.windowId);
    else await this.showToUser(tab.id, tab.windowId, true);
  },

  // The window is flagged (dock bounce, taskbar flash), not raised over what the
  // user is doing. Needs no permission, unlike a desktop notification.
  async bringTabToFront(tabId: number, windowId?: number) {
    try {
      await withTimeout(browser.tabs.update(tabId, { active: true }), TAB_CALL_TIMEOUT_MS);
      if (windowId != null) await withTimeout(browser.windows.update(windowId, { drawAttention: true }), TAB_CALL_TIMEOUT_MS);
    } catch (e) {
      // The tab may already be closed (e.g. the user closed it).
      console.warn("bringTabToFront failed:", e);
    }
  },

  // Content scripts can't read permissions, so the claims-page fallback reports
  // every offer the toggles allow; one whose redeem store lacks access is dropped.
  async filterAccessibleGames(games: FreeGame[]): Promise<FreeGame[]> {
    const granted = await this.readGrantedAccess();
    return games.filter((game) =>
        game.platform !== Platforms.PrimeGaming || hasAccessFor(primeGameAccessToggle(game.link), granted)
    );
  },

  wait(ms: number) {
    return new Promise((r) => setTimeout(r, ms));
  },

  // Separate so tests can set the clock.
  now(): number {
    return Date.now();
  },

  async recordEpicOrder(): Promise<void> {
    const at = this.now();
    await updateStorageItem<unknown>(EPIC_RECENT_ORDERS_KEY, (stored) => [...readRecentOrders(stored, at), at]);
  },

  async readEpicOrders(): Promise<number[]> {
    return readRecentOrders(await getStorageItem<unknown>(EPIC_RECENT_ORDERS_KEY), this.now());
  },

  // A claim tab's report of a problem.
  async recordClaimProblem(platform: Platforms, problem: HealthProblem, detailKey: HealthDetailKey | undefined,
                           note: string | undefined, url: string | undefined) {
    const health = await recordHealthError(platform, problem, detailKey ? { key: detailKey, note } : (note ?? ""), new Date(), "claim", claimGameKey(platform, url));
    await logActivity(`${platform} claim ${pageAddress(url)}: ${problem}${detailKey ? ` ${detailKey}` : ""}${note ? ` (${note})` : ""}`);
    // At once, over the run's "…": a claim that needs the user shouldn't wait
    // for the run to end. Only what the popup shows.
    if (activeProblem(health)) await this.showProblemBadge();
  },

  // No claim tab opens until an Epic page shows the session again, and this
  // game is tried on the first run after it.
  async recordEpicClaimSignedOut(url: string | undefined, how: string) {
    await recordLoginState(Platforms.Epic, false);
    await updateStorageItem<ClaimAttempts>("epicClaimAttempts", (attempts) => attempts && forgetEpicClaimAttempt(attempts, url));
    await logActivity(`${Platforms.Epic} claim ${pageAddress(url)}: signed out${how}, so not claimed`);
    await this.showProblemBadge();
  },

  // The page a claim tab left mid-checkout tells why. Epic sends a session it no longer accepts from "Get" to its
  // sign-in page, which is a sign-out, not an unfinished claim.
  async handleEpicPageLeft(tabId: number | undefined, url: string | undefined, note: string | undefined) {
    const landed = tabId == null ? null : await this.readLandedTab(tabId, url);
    if (tabId != null && landed !== null && isEpicSignInPage(landed.url)) {
      await this.recordEpicClaimSignedOut(url, ` after "Get"${note ? ` (${note})` : ""}`);
      await this.returnFromStalledCheckout(tabId, landed.isActive);
      await browser.tabs.remove(tabId).catch(() => undefined);
      return;
    }
    const where = landed === null ? "tab closed" : `landed on ${pageAddress(landed.url)}`;
    await this.recordClaimProblem(Platforms.Epic, "unfinished", "healthEpicCheckoutUnfinished", note ? `${note}; ${where}` : where, url);
  },

  // The tab once it has left `leftUrl` and loaded, or as it is after PAGE_LEFT_SETTLE_MS; null once closed.
  async readLandedTab(tabId: number, leftUrl: string | undefined): Promise<{ url: string; isActive: boolean } | null> {
    for (let waited = 0; ; waited += PAGE_LEFT_POLL_MS) {
      const tab = await browser.tabs.get(tabId).catch(() => null);
      if (!tab) return null;
      const landed = { url: tab.url ?? "", isActive: tab.active === true };
      // Firefox can show the next page as "" or about:blank, marked complete, before it loads.
      const isBlank = landed.url === "" || landed.url === "about:blank";
      const hasLanded = isEpicSignInPage(landed.url) || (!isBlank && landed.url !== leftUrl && tab.status === "complete");
      if (hasLanded || waited >= PAGE_LEFT_SETTLE_MS) return landed;
      await this.wait(PAGE_LEFT_POLL_MS);
    }
  },

  // A new tab starts on about:blank, which Firefox reports as "complete" before
  // the real page has even started loading.
  async waitForTabToLoad(tabId: number, timeoutMs: number = TAB_LOAD_TIMEOUT_MS): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const tab = await browser.tabs.get(tabId);
      if (!tab) throw new Error("tab not found");
      if (tab.status === "complete" && tab.url !== "about:blank") return;
      if (Date.now() >= deadline) {
        throw new Error(`tab ${tabId} didn't load its page within ${timeoutMs / 1000}s`);
      }
      await new Promise((resolve) => setTimeout(resolve, TAB_LOAD_POLL_MS));
    }
  },

  async handleStartup() {
    void logActivity("browser started");
    // Firefox forgets the uninstall address when it restarts. Never rejects.
    await setUninstallPage();
    return this.checkIfActiveAndDue();
  },

  async handleStorageChange(changes: Record<string, Browser.storage.StorageChange>, areaName: string) {
    if (areaName !== "local") return;
    if ("counter" in changes) void this.handleCounterChange();
    if (NOTIFY_NEW_GAMES_KEY in changes) {
      void this.handleNotifySwitch(changes[NOTIFY_NEW_GAMES_KEY].newValue === true);
    }
    if (changes.primeGamingCheck?.newValue === true && changes.primeGamingCheck.oldValue !== true) {
      void this.handlePrimeSwitchOn();
    }
    if (changes.fabCheck?.newValue === true && changes.fabCheck.oldValue !== true) {
      void this.handleFabSwitchOn();
    }
    const epicLogin = changes[LOGIN_STATE_KEYS[Platforms.Epic]];
    if (epicLogin?.oldValue === true && epicLogin.newValue === false) await this.recordEpicSignOut();
    if (epicLogin?.newValue === true) await setStorageItems({ [EPIC_USER_SIGNED_OUT_KEY]: null, [EPIC_SELECT_FAILED_AT_KEY]: null });
    if (changes[EPIC_ACCOUNT_SELECT_KEY]?.newValue === false) {
      await setStorageItems({ [EPIC_CHOSEN_ACCOUNT_KEY]: null, [EPIC_SELECT_FAILED_AT_KEY]: null });
    }
    const switchedOff = PLATFORM_FLAG_KEYS.filter((key) => changes[key]?.newValue === false).map((key) => PLATFORM_BY_FLAG_KEY[key]);
    for (const platform of switchedOff) await this.handleStoreSwitchOff(platform);
    // Fab is a store under Epic, so Epic's switch going off turns Fab off too.
    if (switchedOff.includes(Platforms.Epic) && !switchedOff.includes(Platforms.Fab)) {
      await this.handleStoreSwitchOff(Platforms.Fab, "Epic's switch");
    }
  },

  async recordEpicSignOut() {
    try {
      await updateStorageItem<string[]>(EPIC_SIGN_OUTS_KEY, (stored) => withSignOut(stored, new Date()));
    } catch (e) {
      await logError("recordEpicSignOut", e);
    }
  },

  // Switching a store back on then starts without the warnings it was switched off with.
  // The badge counts enabled stores only, so it is worked out again even when nothing was set aside.
  async handleStoreSwitchOff(platform: Platforms, whichSwitch = "its switch") {
    this.setGateWarningsAside(platform);
    try {
      const results = await Promise.allSettled([
        setAsideHealth(platform, "check", "storeOff"),
        setAsideHealth(platform, "claim", "storeOff"),
      ]);
      const setAsideCount = await this.countSetAside(results, "handleStoreSwitchOff");
      if (setAsideCount > 0) await logActivity(`${platform} warnings set aside: ${whichSwitch} went off`);
      if (!this.isRunInProgress) await this.showRunResult();
    } catch (e) {
      await logError("handleStoreSwitchOff", e);
    }
  },

  // Both stages, since the popup shows the newer of the two and dismissing means the store's warning goes.
  // Up to the warning the dialog showed (`shownAt`): an error recorded after it is the user's to see.
  async dismissHealthWarning(platform: unknown, shownAt?: unknown) {
    if (!Object.values(Platforms).includes(platform as Platforms)) return;
    const store = platform as Platforms;
    const onlyIf = typeof shownAt === "string" ? (error: HealthError) => error.at <= shownAt : undefined;
    this.setGateWarningsAside(store, typeof shownAt === "string" ? shownAt : undefined);
    try {
      const results = await Promise.allSettled([
        setAsideHealth(store, "check", "dismissed", new Date(), onlyIf),
        setAsideHealth(store, "claim", "dismissed", new Date(), onlyIf),
      ]);
      const setAsideCount = await this.countSetAside(results, "dismissHealthWarning");
      if (setAsideCount > 0) await logActivity(`${store} warning dismissed`);
      if (!this.isRunInProgress) await this.showRunResult();
    } catch (e) {
      await logError("dismissHealthWarning", e);
    }
  },

  // Warnings of an old version's claims would otherwise outlive the code that raised them.
  // Cosmetic: a failure is logged and never stops the update.
  async setAsideClaimWarningsAfterUpdate(): Promise<boolean> {
    try {
      const results = await Promise.allSettled([
        setAsideHealth(Platforms.Epic, "claim", "update"),
        setAsideHealth(Platforms.Steam, "claim", "update"),
        setAsideHealth(Platforms.Fab, "claim", "update"),
        setAsideHealth(Platforms.PrimeGaming, "claim", "update"),
      ]);
      return (await this.countSetAside(results, "setAsideClaimWarningsAfterUpdate")) > 0;
    } catch (e) {
      await logError("setAsideClaimWarningsAfterUpdate", e);
      return false;
    }
  },

  async countSetAside(results: PromiseSettledResult<boolean>[], name: string): Promise<number> {
    let count = 0;
    for (const result of results) {
      if (result.status === "rejected") await logError(name, result.reason);
      else if (result.value) count++;
    }
    return count;
  },

  // A store that still needs the user outranks the update text, as the run's badge would.
  async showUpdateBadge() {
    try {
      if ((await this.readRunResult()).needsYou) return await this.showProblemBadge();
    } catch (e) {
      await logError("showUpdateBadge", e);
    }
    void setActionBadgeBackgroundColor("#50ca26");
    void this.setBadgeText(t("badgeUpdated"));
  },

  async recheckEpicClaims() {
    const claimed = new Set(readProductKeys(await getStorageItem(EPIC_CLAIMED_KEY)));
    if (claimed.size === 0) return;
    // The attempts first: without its mark, a game with a recent attempt would wait a day.
    await updateStorageItem<ClaimAttempts>("epicClaimAttempts", (attempts) =>
        attempts && Object.fromEntries(Object.entries(attempts).filter(([link]) => !claimed.has(epicProductKey(link) ?? ""))));
    await setStorageItem(EPIC_CLAIMED_KEY, []);
    await logActivity(`${Platforms.Epic}: ${claimed.size} ${claimed.size === 1 ? "game marked claimed is" : "games marked claimed are"} checked again`);
  },

  // A fresh install claims nothing for 30 minutes, so the user can sign in to the
  // stores first. It has nothing to compare with, so "What's new" starts seen.
  async handleInstall(r: Browser.runtime.InstalledDetails) {
    if (r.reason === "update") {
      const didSetAside = await this.setAsideClaimWarningsAfterUpdate();
      await this.showUpdateBadge();
      // The claims made before this version don't count as new on the badge.
      if (await getStorageItem(BADGE_SEEN_COUNTER_KEY) == null) {
        await setStorageItem(BADGE_SEEN_COUNTER_KEY, readCounter(await getStorageItem("counter")));
      }
      await logActivity(`updated from ${r.previousVersion ?? "?"} to ${extensionVersion()}`);
      if (didSetAside) await logActivity(`claim warnings from ${r.previousVersion ?? "?"} set aside after the update`);
      if (shouldResetEpicUnavailable(r.previousVersion)) {
        let held = 0;
        await updateStorageItem<unknown>(EPIC_UNAVAILABLE_KEY, (stored) => {
          held = readProductKeys(stored).length;
          return held > 0 ? [] : stored;
        })
          .then(() => held > 0 ? logActivity(`cleared ${held} ${held === 1 ? "game" : "games"} held back by 4.3.0 and 4.3.1, to be tried again`) : undefined)
          .catch((e: unknown) => logError("resetEpicUnavailable", e));
      }
      if (shouldRecheckEpicClaims(r.previousVersion, import.meta.env.FIREFOX === true)) {
        await this.recheckEpicClaims().catch((e: unknown) => logError("recheckEpicClaims", e));
      }
      await startClaimHistory().catch((e: unknown) => logError("startClaimHistory", e));
      await setUninstallPage();
    } else if (r.reason === "install") {
      // Before the listing, which can run for minutes with the popup opened
      // meanwhile. A failed write only shows the card once; it can't stop the setup.
      await markWhatsNewSeen().catch((e) => {
        console.error("Could not mark What's new as seen:", e);
        void logError("markWhatsNewSeen", e);
      });
      // Off for new users only: with nothing stored it is on, as for everyone who installed before 4.4.2.
      // A stored choice stays, since Safari keeps an extension's data through a reinstall.
      await updateStorageItem<boolean>("epicSalesCheck", (stored) => stored ?? false)
        .catch((e: unknown) => logError("setEpicSalesDefault", e));
      const firstClaimAt = firstClaimTime(new Date());
      await setStorageItem(FIRST_CLAIM_AT_KEY, firstClaimAt);
      await setStorageItem(WELCOME_PENDING_KEY, true);
      await browser.alarms.create(FIRST_CLAIM_ALARM, { when: Date.parse(firstClaimAt) });
      await logActivity(`installed ${extensionVersion()}; first claim ${firstClaimAt}`);
      // Before the welcome tab. The install date is what the uninstall address reports
      // as "kept for"; a failed write only leaves `installed` out of the address.
      try {
        await setStorageItem(INSTALLED_ON_KEY, todayUtc(new Date()));
      } catch (e) {
        await logError("saveInstalledOn", e);
      }
      await setUninstallPage();
      try {
        await browser.tabs.create({ url: withSiteLanguage(WELCOME_URL), active: true });
      } catch (e) {
        await logError("openWelcomePage", e);
      }
      await this.listGamesAfterInstall();
    }
  },
  // `listExtras`: a listing without claiming (after install) still wants the extras.
  async getEpicGamesList(shouldClaim: boolean = true, force: boolean = false, listExtras: boolean = shouldClaim) {
    // Never rejects, so it's safe to leave running if the feed fails.
    const extrasLoading = this.loadEpicExtras(listExtras);
    const response = assertStoreOk(await this.fetchStore(EPIC_API_URL), "Epic's free-games API");
    const data = (await response.json()) as EpicSearchResponse;

    const games: EpicElement[] | undefined = data?.data?.Catalog?.searchStore?.elements;
    if (!Array.isArray(games)) {
      throw new StoreChangedError("Epic's free-games API answered without a game list");
    }

    const { current: freeGames, future: futureFreeGames } = partitionEpicPromotions(games);
    const curated = freeGames.map(g => formatEpicFreeGame(g, false));

    // Both lists are written before claiming and before the extras, so a failed
    // claim or a worker stopped while the extras are slow still leaves them current. The last
    // listing's games that are still on stay meanwhile: saved alone, the curated list hid the extras.
    // One from a source switched off since shows until this check ends.
    const storedExtras = storedGamesStillOn(await getStorageItem<unknown>("epicGames"), new Date());
    await setStorageItem("epicGames", mergeEpicGames(curated, storedExtras));
    await setStorageItem("futureGames", futureFreeGames.map(g => formatEpicFreeGame(g, true)));
    const extras = await extrasLoading;
    const listed = mergeEpicGames(curated, extras.games);
    // A failed source's games stay on show until it answers again; claims go only by what answered.
    await setStorageItem("epicGames", mergeEpicGames(curated, [...extras.games, ...keptFromFailedSources(storedExtras, extras.failedSources)]));

    const isComplete = extras.failures.length === 0;
    if (shouldClaim) await this.claimEpicGames(listed, force, isComplete);
    else if (isComplete) await this.tidyEpicListing(listed);
    // Last: a failed extra source costs neither the listing nor the claims
    // of the rest, yet still shows as Epic's health problem.
    if (extras.failures.length > 0) throw extras.failures[0];
  },

  async listGamesAfterInstall(): Promise<void> {
    try {
      const { epicCheck } = await getStorageItems(["epicCheck"]);
      if (!resolvePlatformToggles({ epicCheck }).claimEpic) return;
      await this.getEpicGamesList(false, false, true);
    } catch (e) {
      console.error("Could not list Epic's games after install:", e);
      await logError("listGamesAfterInstall", e);
    }
  },

  // Safari grants no site at install, so the install listing found nothing.
  async handleEpicSiteGranted(added: Browser.permissions.Permissions): Promise<void> {
    const epicOrigins = INSTALL_STORE_ORIGINS[Platforms.Epic];
    if (this.isRunInProgress || !added.origins?.some((origin) => epicOrigins.includes(origin))) return;
    await this.listGamesAfterInstall();
  },

  // Separate so tests can shorten it.
  epicExtraTimeoutMs: EPIC_EXTRA_TIMEOUT_MS,

  // Never rejects: what failed comes back for getEpicGamesList to report.
  async loadEpicExtras(isEpicOn: boolean): Promise<EpicExtras> {
    try {
      const flags = await getStorageItems(["epicSalesCheck", "epicAndroidCheck", "epicIosCheck"]);
      const sources = epicExtraSources(resolveEpicExtras(flags, isEpicOn, await this.readGrantedAccess()), new Date());
      const extras = await loadEpicExtraGames(
          sources, (input, init) => this.fetchStore(input, init), this.epicExtraTimeoutMs
      );
      // Only the first is reported; the rest would otherwise go unseen.
      extras.failures.slice(1).forEach((failure) => console.error("Epic check failed:", failure));
      return extras;
    } catch (e) {
      // Which sources it would have asked is unknown, so each one's stored games stay.
      const everySource = epicExtraSources({ searchSales: true, mobilePlatforms: ["android", "ios"] }, new Date());
      return { games: [], failures: [e], failedSources: everySource };
    }
  },

  // `isComplete` is false when a source failed: its games aren't listed, yet their
  // records stand, or a game already claimed would get a claim tab again once it's back.
  async claimEpicGames(listed: FreeGame[], force: boolean, isComplete: boolean = true) {
    // Every Epic page records what its header shows, and a claim tab finding
    // the store signed out records it too.
    const isSignedOut = async () => (await getStorageItem<LoginState>(LOGIN_STATE_KEYS[Platforms.Epic])) === false;
    const listedKeys = epicListedKeys(listed);
    // Pruned to what's still free, so the records can't grow forever.
    const isKept = (key: string) => !isComplete || listedKeys.has(key);
    const claimedKeys = readProductKeys(await updateStorageItem<unknown>(EPIC_CLAIMED_KEY, (stored) => pruneProductKeys(stored, isKept)));
    const unavailableKeys = readProductKeys(await updateStorageItem<unknown>(EPIC_UNAVAILABLE_KEY, (stored) => pruneProductKeys(stored, isKept)));
    const { isClaimed, isSettled, settledKeys } = epicListingKeys(listed, claimedKeys, unavailableKeys);
    if (isComplete && listed.every(isSettled)) await this.clearSettledEpicClaimWarning();
    if (isComplete) await this.setAsideStaleClaimWarning(Platforms.Epic, listedKeys, settledKeys);
    const blocked = listed.filter((game) => game.unavailable === true && !isClaimed(game));
    if (blocked.length > 0) {
      const addresses = blocked.map((game) => pageAddress(game.link)).join(", ");
      await logActivityUnlessRecent(`${Platforms.Epic}: not sold in this region by Epic's list, so no claim tab opened: ${addresses}`, SKIP_LOG_REPEAT_MS);
    }

    // A game whose claim tab is still open (left for the user on a captcha)
    // is theirs to finish; another tab would only pile up next to it.
    const openKeys = await this.openEpicProductKeys();
    const isOpen = (game: FreeGame) => openKeys.has(epicProductKey(game.link) ?? "");
    const pending = listed.filter((game) => !isSettled(game) && !isOpen(game));
    const heldByTab = listed.filter((game) => !isSettled(game) && isOpen(game));
    if (heldByTab.length > 0) {
      await logActivityUnlessRecent(`${Platforms.Epic}: not claimed while open in a tab: ${heldByTab.map((game) => game.title).join(", ")}`, SKIP_LOG_REPEAT_MS);
    }
    const now = new Date();
    // A listing a source failed couldn't name every game, so it drops no one's record.
    const attempts = await updateStorageItem<ClaimAttempts>("epicClaimAttempts", (stored) =>
        isComplete && stored ? updateClaimAttempts(stored, [], listed, now) : stored);
    const toClaim = force ? pending : excludeRecentlyAttempted(pending, attempts ?? {}, now, epicRetryIntervalMs);

    // A recorded sign-out is checked again by one claim tab every 12 hours: Epic renews a "remember me"
    // session on a page load, which a run that opens no tab never makes (#430, #436).
    let checksSignIn = false;
    let isSignInTried = false;
    let hasSignedIn = false;
    const signInOnce = async (): Promise<boolean> => {
      if (isSignInTried || await this.readListOnly() || (await getStorageItem<boolean>("epicCheck")) === false) return false;
      isSignInTried = true;
      hasSignedIn = await this.signInToEpicAgain(force);
      return hasSignedIn;
    };
    if (!force && await isSignedOut() && !(toClaim.length > 0 && await signInOnce())) {
      if (toClaim.length === 0 || !isSignInRecheckDue(await getStorageItem(EPIC_SIGN_IN_RECHECK_KEY), now)) {
        await logActivity(`${Platforms.Epic}: signed out, so no claim tab opened`);
        return;
      }
      checksSignIn = true;
      await logActivity(`${Platforms.Epic}: recorded signed out, so the first claim tab checks the sign-in again`);
    }

    const waiting = pending.length - toClaim.length;
    if (waiting > 0) {
      await logActivity(`${Platforms.Epic}: ${waiting} ${waiting === 1 ? "game" : "games"} tried recently ${waiting === 1 ? "waits for its" : "wait for their"} retry`);
    }
    // Stops once a claim tab found the store signed out: the rest would only
    // land on Epic's sign-in page. "Claim now" skips the gate above, not this.
    // Each attempt is stamped as its tab opens, not up front: games a stop held
    // back weren't tried. An opened tab counts even if the run dies in it.
    // The check is spent, and the old sign-out cleared, only as its tab opens: that tab's header then decides.
    const opened = new Set<string>();
    const beforeOpen = async (game: FreeGame) => {
      opened.add(game.link);
      if (checksSignIn) {
        checksSignIn = false;
        await setStorageItems({ [EPIC_SIGN_IN_RECHECK_KEY]: new Date().toISOString(), [LOGIN_STATE_KEYS[Platforms.Epic]]: null });
      }
      await this.stampClaimAttempt("epicClaimAttempts", game.link, new Date().toISOString());
    };
    if (toClaim.length === 0) return;
    const claim = (games: FreeGame[]) => this.claimGames(games, async () => !(await isSignedOut()), { beforeOpen });
    await claim(toClaim);
    if (await isSignedOut() && await signInOnce()) {
      // Those not opened, and the one whose tab found the sign-out: its attempt was dropped.
      const tried = (await getStorageItem<ClaimAttempts>("epicClaimAttempts")) ?? {};
      await claim(toClaim.filter((game) => !opened.has(game.link) || tried[game.link] === undefined));
    }
    // Epic took the account but the claim tab still found a sign-out: trying each run would only repeat that.
    if (hasSignedIn && await isSignedOut()) await this.stampEpicSelectFailed();
  },

  async isEpicSignInTab(sender?: Browser.runtime.MessageSender): Promise<boolean> {
    const tabId = await this.epicSignIn?.tabId;
    return tabId !== undefined && sender?.tab?.id === tabId;
  },

  // Only with the user's switch on, and never after they signed out themself. A failed try waits 12 hours, unless
  // the user started this run. A second caller shares the try that is going.
  async signInToEpicAgain(isUserStarted: boolean): Promise<boolean> {
    const stored = await getStorageItems([EPIC_ACCOUNT_SELECT_KEY, EPIC_USER_SIGNED_OUT_KEY, EPIC_SELECT_FAILED_AT_KEY]);
    if (stored[EPIC_ACCOUNT_SELECT_KEY] !== true || !hasAccessFor(EPIC_ACCOUNT_SELECT_KEY, await this.readGrantedAccess())) return false;
    if (this.epicSignIn) return this.epicSignIn.done;
    if (stored[EPIC_USER_SIGNED_OUT_KEY] === true) {
      await logActivity(`${Platforms.Epic}: the user signed out, so not signed in again`);
      return false;
    }
    if (!isUserStarted && !isSignInRecheckDue(stored[EPIC_SELECT_FAILED_AT_KEY], new Date())) return false;
    const signIn: EpicSignIn = {
      tabId: browser.tabs.create({ url: EPIC_LOGIN_URL, active: false }).then((tab) => tab?.id),
      end: null,
      done: Promise.resolve(false),
    };
    this.epicSignIn = signIn;
    signIn.done = this.finishEpicSignIn(signIn);
    return signIn.done;
  },

  async finishEpicSignIn(signIn: EpicSignIn): Promise<boolean> {
    const end = await this.waitForEpicSignIn(signIn).catch(async (e: unknown): Promise<EpicSignInEnd> => {
      await logError("waitForEpicSignIn", e);
      return "tabClosed";
    });
    await this.closeEpicSignInTab(await signIn.tabId.catch(() => undefined), end);
    this.epicSignIn = null;
    await logActivity(`${Platforms.Epic}: ${EPIC_SIGN_IN_NOTES[end]}`);
    if (end === "signedIn") return true;
    if (end === "backAtStore") {
      await setStorageItem(LOGIN_STATE_KEYS[Platforms.Epic], null);
      return true;
    }
    await this.stampEpicSelectFailed();
    return false;
  },

  async stampEpicSelectFailed(): Promise<void> {
    await setStorageItem(EPIC_SELECT_FAILED_AT_KEY, new Date().toISOString());
  },

  // The store page Epic returns to records the sign-in (epic.content.ts). Cloudflare's check can cover that page
  // (seen Dec 30 2026): then the claim tab reads the sign-in, and shows the user a check that waits there.
  async waitForEpicSignIn(signIn: EpicSignIn): Promise<EpicSignInEnd> {
    const tabId = await signIn.tabId;
    if (tabId === undefined) return "tabClosed";
    let pollsAtStore = 0;
    let hasReloaded = false;
    for (let poll = 0; poll < EPIC_SIGN_IN_MAX_POLLS; poll++) {
      if ((await getStorageItem<LoginState>(LOGIN_STATE_KEYS[Platforms.Epic])) === true) return "signedIn";
      if (signIn.end !== null) return signIn.end;
      const tab = await browser.tabs.get(tabId).catch(() => null);
      if (!tab) return "tabClosed";
      if (tab.url?.startsWith("https://store.epicgames.com/") && ++pollsAtStore > EPIC_BACK_AT_STORE_POLLS) {
        if (hasReloaded) return "backAtStore";
        if (poll >= EPIC_SIGN_IN_SKIP_POLLS) {
          hasReloaded = true;
          pollsAtStore = 0;
          await browser.tabs.reload(tabId).catch(() => undefined);
        }
      }
      await this.wait(EPIC_SIGN_IN_POLL_MS);
    }
    return "timedOut";
  },

  // A tab in front stays: the user may be typing a password or solving a captcha in it.
  async closeEpicSignInTab(tabId: number | undefined, end: EpicSignInEnd): Promise<void> {
    if (tabId === undefined) return;
    const tab = await browser.tabs.get(tabId).catch(() => null);
    if (!tab || (tab.active && end !== "signedIn")) return;
    await browser.tabs.remove(tabId).catch(() => undefined);
  },

  // A list-only run prunes and checks warnings like a claiming one, but opens no tab.
  async tidyEpicListing(listed: FreeGame[]) {
    const listedKeys = epicListedKeys(listed);
    const unavailableKeys = readProductKeys(await updateStorageItem<unknown>(EPIC_UNAVAILABLE_KEY, (stored) => pruneProductKeys(stored, (key) => listedKeys.has(key))));
    const claimedKeys = readProductKeys(await getStorageItem<unknown>(EPIC_CLAIMED_KEY));
    const { settledKeys } = epicListingKeys(listed, claimedKeys, unavailableKeys);
    await this.setAsideStaleClaimWarning(Platforms.Epic, listedKeys, settledKeys);
  },

  async setAsideStaleSteamWarning(listed: readonly FreeGame[]) {
    const keys = (games: readonly FreeGame[]) => new Set(games.map((game) => claimGameKey(Platforms.Steam, game.link) ?? ""));
    await this.setAsideStaleClaimWarning(Platforms.Steam, keys(listed), keys(listed.filter((game) => game.claimed === true)));
  },

  // Only tidies a warning, so a failure is logged and never stops the listing or the claims.
  async setAsideStaleClaimWarning(platform: Platforms, listedKeys: ReadonlySet<string>, settledKeys: ReadonlySet<string>) {
    try {
      const game = (await getStorageItem<PlatformHealth>(healthKey(platform, "claim")))?.lastError?.game;
      if (!isClaimWarningStale(game, listedKeys, settledKeys)) return;
      if (platform === Platforms.Epic && game && (await this.openEpicProductKeys()).has(game)) return;
      if (!(await setAsideHealth(platform, "claim", "gameGone", new Date(), (error) => error.game === game))) return;
      await logActivity(`${platform} claim warning set aside: its game (${game}) is no longer listed or is settled`);
      if (!this.isRunInProgress) await this.showRunResult();
    } catch (e) {
      await logError("setAsideStaleClaimWarning", e);
    }
  },

  // A claim warning otherwise clears only when a later claim tab reports OK, and
  // none opens once every game is settled. Kept while a captcha may wait in an open tab, and
  // "notFree" is kept until a claim tab reports OK, so the user sees it.
  async clearSettledEpicClaimWarning() {
    const problem = activeProblem(await getStorageItem<PlatformHealth>(healthKey(Platforms.Epic, "claim")));
    if (!problem || problem.problem === "notFree" || (await this.openEpicProductKeys()).size > 0) return;
    await recordHealthOk(Platforms.Epic, new Date(), "claim");
    await logActivity(`${Platforms.Epic}: every listed game is claimed or not available here, and no claim tab is open, so the claim warning (${problem.problem}) is cleared`);
  },

  // "Claim now" for Epic alone. In list-only mode it only lists, like every run:
  // it would otherwise claim every game Epic lists.
  async retryEpicClaim() {
    const { epicCheck, [LIST_ONLY_KEY]: listOnly } = await getStorageItems(["epicCheck", LIST_ONLY_KEY]);
    if (!resolvePlatformToggles({ epicCheck }).claimEpic) return;
    await this.getFreeGamesList(true, async () => {
      this.listOnlyThisRun = isListOnly(listOnly);
      await this.runStoreCheck(Platforms.Epic, true, () => this.getEpicGamesList(!this.listOnlyThisRun, true, true));
    }, "Try again");
  },

  async readListOnly(): Promise<boolean> {
    return isListOnly(await getStorageItem(LIST_ONLY_KEY));
  },

  // Picks queue, so two quick clicks both claim; a run's Epic claims wait for the queue (claimGames).
  claimListedGame(data: unknown): Promise<void> {
    const claim = this.pickQueue.then(() => this.claimPickedGame(data));
    this.pickQueue = claim.catch(() => undefined);
    return claim;
  },

  // In list-only mode runs open no claim tab, so a pick needs no run lock.
  async claimPickedGame(data: unknown) {
    const pick = parseGamePick(data);
    if (!pick) return;
    if (!(await this.readListOnly()) && this.isRunInProgress) {
      await logActivity(`${pick.platform}: a game picked in the popup was not claimed, a run is going`);
      return;
    }
    await this.claimPick(pick);
  },

  async claimPick(pick: GamePick) {
    const listed = await getStorageItem<FreeGame[]>(PICKABLE_GAME_LISTS[pick.platform]);
    const game = Array.isArray(listed) ? listed.find((entry) => entry?.link === pick.link && !entry.future) : undefined;
    if (!game) {
      await logActivity(`${pick.platform}: a game picked in the popup is not in its list, so not claimed`);
      return;
    }
    const flags = await getStorageItems(["steamCheck", "epicCheck", "fabCheck", "gogCheck", "indieGalaCheck"]);
    if (!pickablePlatforms(flags, await this.readGrantedAccess()).has(pick.platform)) {
      await logActivity(`${pick.platform}: a game picked in the popup was not claimed, the store is off or lacks site access`);
      return;
    }
    if (!(await this.recordListedClaim(pick.platform, game))) return;
    await updateStorageItem<Record<string, string>>(CARD_CLAIM_AT_KEY, (stored) => ({ ...(stored ?? {}), [pick.platform]: new Date().toISOString() }));
    await logActivity(`${pick.platform}: claiming ${pageAddress(game.link)}, picked in the popup`);
    if (pick.platform === Platforms.Fab) await this.runFabClaimTab([game], { pickedByUser: true });
    else await this.claimGames([game], undefined, { pickedByUser: true });
    if (pick.platform !== Platforms.Epic || (await getStorageItem<LoginState>(LOGIN_STATE_KEYS[Platforms.Epic])) !== false) return;
    if (!(await this.signInToEpicAgain(true)) || !(await this.recordListedClaim(pick.platform, game))) return;
    await this.claimGames([game], undefined, { pickedByUser: true });
    if ((await getStorageItem<LoginState>(LOGIN_STATE_KEYS[Platforms.Epic])) === false) await this.stampEpicSelectFailed();
  },

  // Not through claimEpicGames, claimIndieGalaFreebies or claimFabFreebies: they prune their claimed
  // records to the games given. The stamp keeps a later run from reopening it that day.
  async recordListedClaim(platform: PickablePlatform, game: FreeGame): Promise<boolean> {
    const now = new Date().toISOString();
    switch (platform) {
      case Platforms.Epic: {
        const key = epicProductKey(game.link);
        const claimed = (await getStorageItem<string[]>(EPIC_CLAIMED_KEY)) ?? [];
        if (key !== null && (claimed.includes(key) || (await this.openEpicProductKeys()).has(key))) return false;
        await this.stampClaimAttempt("epicClaimAttempts", game.link, now);
        return true;
      }
      case Platforms.IndieGala: {
        const slug = indieGalaFreebieSlug(game.link);
        const claimed = (await getStorageItem<string[]>(INDIEGALA_CLAIMED_KEY)) ?? [];
        if (slug === null || claimed.includes(slug)) return false;
        await this.stampClaimAttempt(INDIEGALA_CLAIM_ATTEMPTS_KEY, game.link, now);
        return true;
      }
      case Platforms.Fab: {
        const uid = fabListingUid(game.link);
        if (uid === null || readFabUids(await getStorageItem<unknown>(FAB_CLAIMED_KEY)).has(uid)) return false;
        await this.stampClaimAttempt(FAB_CLAIM_ATTEMPTS_KEY, game.link, now);
        return true;
      }
      case Platforms.GOG: {
        if (game.claimed === true) return false;
        const attempt: GogClaimAttempt = { title: game.title, at: now };
        await setStorageItem("gogClaimAttempt", attempt);
        return true;
      }
      case Platforms.Steam: {
        if (game.claimed === true) return false;
        await this.stampClaimAttempt(STEAM_CLAIM_ATTEMPTS_KEY, game.link, now);
        return true;
      }
    }
  },

  async stampClaimAttempt(key: string, link: string, at: string) {
    await updateStorageItem<ClaimAttempts>(key, (attempts) => ({ ...(attempts ?? {}), [link]: at }));
  },

  async addEpicProductKey(storageKey: string, key: string) {
    await updateStorageItem<unknown>(storageKey, (stored) => {
      const keys = readProductKeys(stored);
      return keys.includes(key) ? stored : [...keys, key];
    });
  },

  async changePendingRedemptions(change: unknown): Promise<boolean> {
    if (typeof change !== "object" || change === null) return false;
    if ("remove" in change) return typeof change.remove === "string" && await dropPendingRedemption(change.remove);
    const entry = "add" in change ? readPendingRedemption(change.add) : null;
    return entry !== null && await savePendingRedemption(entry);
  },

  // Separate so tests can stand in for the tabs API.
  async openEpicProductKeys(): Promise<Set<string>> {
    const tabs = await browser.tabs.query({ url: "https://store.epicgames.com/*" });
    // A restarted Firefox restores a claim tab unloaded, so no claim runs in it.
    return new Set(tabs.filter((tab) => !tab.discarded).map((tab) => epicProductKey(tab.url ?? "")).filter((key): key is string => key !== null));
  },

  async getSteamGamesList(shouldClaim: boolean = true, force: boolean = false) {
    // Credentialed so the page carries the user's own header: an anonymous
    // request could never show a session.
    const response = assertStoreOk(await this.fetchStore(STEAM_GAMES_URL, { credentials: "include" }), "Steam's search page");
    const html = await response.text();
    // "No free game" and "no result list at all" both parse to null below;
    // only the second means the page changed.
    if (!hasSteamResultList(html)) throw new StoreChangedError("Steam's search page has no result list");

    // Only a signed-in header counts: the worker's request may lack the cookie. Read
    // before the games, since without a free game no claim tab records it.
    if (parseSteamLoginState(html) === true) await recordLoginState(Platforms.Steam, true);

    const parsed = parseSteamFreeGames(html);
    // The result list is there but empty: nothing is free now, so the last
    // giveaway is over and leaves the popup.
    if (!parsed) {
      await setStorageItem("steamGames", []);
      await this.setAsideStaleSteamWarning([]);
      return;
    }
    const currFreeGames: FreeGame[] = await getStorageItem("steamGames") || [];
    const owned = await this.loadSteamOwnedApps();
    // Without an answer the last known marks stand, rather than every game
    // reading as not owned until the next run.
    const decided = owned ? markSteamOwned(parsed, owned) : withLastSteamMarks(parsed, currFreeGames);
    // Looked up in list-only mode too: the popup tags the games the rules skip.
    const listed = await this.withSteamTraitsLogged(decided, currFreeGames, parseSteamCountry(html));

    // The whole current list, so the popup's in-library marks stay current
    // on runs that find nothing new.
    await setStorageItem('steamGames', withShownSteamMarks(listed, owned, currFreeGames));
    await this.setAsideStaleSteamWarning(listed);
    if (shouldClaim) await this.claimSteamGames(listed, force);
  },

  // `force` ("Claim now") skips the once-a-day limit and the signed-out gate.
  async claimSteamGames(listed: FreeGame[], force: boolean = false) {
    const unclaimed = listed.filter((game) => !game.claimed);
    const pending = await this.withoutSkipped(Platforms.Steam, unclaimed, await this.readSkipRules());
    if (pending.length === 0) return;
    const isSignedOut = async () => (await getStorageItem<LoginState>(LOGIN_STATE_KEYS[Platforms.Steam])) === false;
    const wasSignedOut = await isSignedOut();
    if (!force && wasSignedOut) {
      await logActivity(`${Platforms.Steam}: signed out, so no claim tab opened`);
      return;
    }
    const now = new Date();
    let toClaim: FreeGame[] = [];
    // Recorded before claiming, so even a run that dies mid-claim still
    // counts as an attempt and can't turn into a reopen-every-run loop.
    await updateStorageItem<ClaimAttempts>(STEAM_CLAIM_ATTEMPTS_KEY, (stored) => {
      const attempts = stored ?? {};
      toClaim = force ? pending : excludeRecentlyAttempted(pending, attempts, now);
      return updateClaimAttempts(attempts, toClaim, listed, now);
    });
    const waiting = pending.length - toClaim.length;
    if (waiting > 0) {
      await logActivity(`${Platforms.Steam}: ${waiting} ${waiting === 1 ? "game" : "games"} tried less than a day ago ${waiting === 1 ? "waits for its" : "wait for their"} retry`);
    }
    // A record from before a "Claim now" may be out of date, and its first tab
    // takes a few seconds to correct it: not a reason to stop.
    if (toClaim.length > 0) await this.claimGames(toClaim, async () => wasSignedOut || !(await isSignedOut()));
  },

  // Never throws: ownership only adds the in-library marks and spares a claim
  // tab, so a failed lookup costs neither the listing nor the claim.
  async loadSteamOwnedApps(): Promise<Set<number> | null> {
    try {
      const response = assertStoreOk(
          await this.fetchStore(STEAM_USERDATA_URL, { credentials: "include", cache: "no-store" }),
          "Steam's ownership lookup"
      );
      const owned = parseSteamOwnedApps(await response.json());
      if (!owned) console.warn("Steam's ownership lookup answered in an unexpected shape");
      return owned;
    } catch (e) {
      console.warn("Steam's ownership lookup failed:", e);
      return null;
    }
  },

  // A 401 is ambiguous here (the worker may not have attached the cookie), so it's
  // thrown, not recorded as signed out, and checkGog retries from a real gog.com tab.
  async getGogGamesList(shouldClaim: boolean = true, force: boolean = false) {
    const lookup = await fetchGiveaway((input, init) => this.fetchStore(input, init));
    const game = await storeGogGiveaway(lookup.game);
    if (lookup.unauthorized) {
      throw new SignedOutError("GOG giveaway status requires a signed-in session");
    }
    // A signed-out request gets a 401 whether or not a giveaway is running, so
    // any other answer means the session went along.
    await recordLoginState(Platforms.GOG, true);
    if (!game || game.claimed === true || !shouldClaim) return;

    // At most one claim tab per giveaway a day: the status only flips once
    // GOG has the claim, so a failing claim would otherwise reopen it every run.
    const now = new Date().toISOString();
    const lastAttempt = await getStorageItem<GogClaimAttempt>("gogClaimAttempt");
    if (!force && lastAttempt?.title === game.title && !areDatesDifferent(lastAttempt.at, now)) return;
    await setStorageItem("gogClaimAttempt", { title: game.title, at: now });
    await this.claimGames([game]);
  },

  // The ambiguous 401 is settled by a real gog.com tab at most once a day, and not
  // once a gog.com page said "signed out": reopening it would only repeat that.
  async checkGog(force: boolean = false, shouldClaim: boolean = true) {
    try {
      await this.getGogGamesList(shouldClaim, force);
      await this.recordStoreOk(Platforms.GOG);
      return;
    } catch (e) {
      await this.recordStoreFailure(Platforms.GOG, e);
    }

    const now = new Date().toISOString();
    if (!force) {
      if ((await getStorageItem<LoginState>(LOGIN_STATE_KEYS[Platforms.GOG])) === false) return;
      const lastCheck = await getStorageItem<string>("gogLastTabCheck");
      if (lastCheck && !areDatesDifferent(lastCheck, now)) return;
    }

    // Stamped only after the message goes out, so a failed attempt is retried on
    // the next run.
    await this.openTabAndSendActionToContent(GOG_HOME_URL, "getFreeGames");
    await setStorageItem("gogLastTabCheck", now);
  },

  async getIndieGalaGamesList(shouldClaim: boolean = true, force: boolean = false) {
    // A known sign-in has nothing to learn from the page, and IndieGala's IP check locked accounts over this
    // request (#557). A claim tab still finds a session that has ended.
    const isSignedIn = (await getStorageItem<LoginState>(LOGIN_STATE_KEYS[Platforms.IndieGala])) === true;
    const { freebies, loginState } = await fetchFreebiesPage((input, init) => this.fetchStore(input, init), isSignedIn ? "omit" : "include");
    // Read before the claim gate: no claim tab opens once "signed out" is stored, so
    // only this can clear it. Only a signed-in header counts, as with Steam's.
    if (loginState === true) await recordLoginState(Platforms.IndieGala, true);
    // Without its header the page isn't IndieGala's, so no freebies there proves nothing.
    if (freebies.length === 0 && loginState === null) return;

    // The popup's list only: what's claimed is the claim tabs' record.
    const listed: FreeGame[] = freebies.map((f) => f.game);
    await this.storeIndieGalaList(listed);
    if (shouldClaim && listed.length > 0) await this.claimIndieGalaFreebies(listed, force);
  },

  // An empty period is stored too, so the last period's assets don't stay listed. A 403 is Cloudflare refusing the
  // worker, which a fab.com page's own request may get past.
  async getFabGamesList(shouldClaim: boolean = true, force: boolean = false) {
    let listed: FreeGame[];
    try {
      listed = await fetchFabFreeContent((input, init) => this.fetchStore(input, init));
    } catch (e) {
      if (!(e instanceof StoreRefusedError)) throw e;
      await logActivity(`${Platforms.Fab}: the free list answered 403, so a fab.com tab reads it`);
      await this.readFabPeriodInTab(shouldClaim, force);
      return;
    }
    await this.storeFabList(listed);
    if (shouldClaim && listed.length > 0) await this.claimFabFreebies(listed, force);
  },

  // The same tab claims, so a run opens one fab.com tab in all.
  async readFabPeriodInTab(shouldClaim: boolean, force: boolean): Promise<FreeGame[]> {
    return this.withFabTab(async (tabId) => {
      const response = await this.waitForFabPage(tabId) ? await this.fabPageRequest(tabId, { kind: "blade" }) : null;
      if (!response || response.challenged) {
        throw new StoreNeedsUserError("Fab's free content list stayed behind Cloudflare's check in a fab.com tab", "healthFabSecurityCheck");
      }
      if (response.status !== 200) {
        throw new NetworkError(`Fab's free content list answered ${response.status} in a fab.com tab too`);
      }
      const listed = parseFabFreeContent(response.body);
      await this.storeFabList(listed);
      if (shouldClaim && listed.length > 0) {
        const assets = fabAssetsOf(await this.selectFabClaims(listed, force));
        if (assets.length > 0) {
          this.claimTabsThisRun++;
          await this.claimFabInTab(tabId, assets, { isPagePassed: true, isUserStarted: force });
        }
      }
      return listed;
    });
  },

  // A run learns a sign-in no popup rechecked. The 403 fallback tab leaves that to the next recheck or "Claim now".
  async claimFabFreebies(listed: FreeGame[], force: boolean = false) {
    if (!force && (await getStorageItem<LoginState>(LOGIN_STATE_KEYS[Platforms.Fab])) === false) {
      const uid = firstFabListingUid(listed);
      try {
        if (uid) await this.recheckFabSignIn(uid);
      } catch (e) {
        await logError("Fab sign-in check", e);
      }
    }
    const toClaim = await this.selectFabClaims(listed, force);
    if (toClaim.length > 0) await this.runFabClaimTab(toClaim, { pickedByUser: false, isUserStarted: force });
  },

  // As claimIndieGalaFreebies: not while Fab is recorded signed out (every call would answer 401), and `force`
  // ("Claim now") skips the day and that gate. List-only mode is read as the attempts are stamped, so a stop
  // leaves none.
  async selectFabClaims(listed: FreeGame[], force: boolean): Promise<FreeGame[]> {
    const listedUids = new Set(listed.map((game) => fabListingUid(game.link)));
    // Pruned to what's still free, so the record can't grow forever.
    const claimed = readFabUids(await updateStorageItem<unknown>(FAB_CLAIMED_KEY, (stored) => {
      if (!Array.isArray(stored)) return stored;
      const kept = stored
          .filter((uid): uid is string => typeof uid === "string" && listedUids.has(uid.toLowerCase()))
          .map((uid) => uid.toLowerCase());
      return kept.length === stored.length && kept.every((uid, i) => uid === stored[i]) ? stored : kept;
    }));

    if (!force && (await getStorageItem<LoginState>(LOGIN_STATE_KEYS[Platforms.Fab])) === false) {
      await logActivity(`${Platforms.Fab}: signed out, so nothing claimed`);
      return [];
    }

    const pending = listed.filter((game) => {
      const uid = fabListingUid(game.link);
      return uid !== null && !claimed.has(uid);
    });
    const now = new Date();
    let toClaim: FreeGame[] = [];
    let isStopped = false;
    await updateStorageItem<ClaimAttempts>(FAB_CLAIM_ATTEMPTS_KEY, async (stored) => {
      const attempts = stored ?? {};
      toClaim = force ? pending : excludeRecentlyAttempted(pending, attempts, now);
      isStopped = toClaim.length > 0 && await this.readListOnly();
      return isStopped ? stored : updateClaimAttempts(attempts, toClaim, listed, now);
    });
    if (isStopped) {
      await logActivity(`${Platforms.Fab}: ${CLAIM_STOP_NOTES["list only"]}; ${toClaim.length} not claimed`);
      return [];
    }
    const waiting = pending.length - toClaim.length;
    if (waiting > 0) {
      await logActivity(`${Platforms.Fab}: ${waiting} ${waiting === 1 ? "asset" : "assets"} tried less than a day ago ${waiting === 1 ? "waits for its" : "wait for their"} retry`);
    }
    return toClaim;
  },

  // One tab for every asset: the claim calls don't need an asset's own page, and a -100% sale's checkout opens its page
  // in the same tab. A pick runs inside pickQueue; its checkout waits for Epic's checkout slot like any Epic claim.
  async runFabClaimTab(games: FreeGame[], { pickedByUser, isUserStarted = pickedByUser }: { pickedByUser: boolean; isUserStarted?: boolean }) {
    const assets = fabAssetsOf(games);
    if (assets.length === 0) return;
    if (!pickedByUser) this.claimTabsThisRun++;
    try {
      await this.withFabTab(async (tabId) => this.claimFabInTab(tabId, assets, { isPagePassed: await this.waitForFabPage(tabId), isUserStarted }));
    } catch (e) {
      if (!(e instanceof NetworkError)) throw e;
      // Each asset keeps its attempt, so it is tried again in a day.
      await logActivity(`${Platforms.Fab}: ${e.message}, so nothing was claimed`);
    }
  },

  // Inactive, so it never takes the user's tab, and removed whatever happens. One that doesn't open or load is a
  // network error.
  async withFabTab<T>(use: (tabId: number) => Promise<T>): Promise<T> {
    let tabId: number | undefined;
    try {
      try {
        tabId = (await browser.tabs.create({ url: FAB_FREE_PAGE_URL, active: false }))?.id;
        if (tabId === undefined) throw new Error("no tab id");
        await this.waitForTabToLoad(tabId);
      } catch (e) {
        throw new NetworkError(`the fab.com tab did not load (${e instanceof Error ? e.message : String(e)})`);
      }
      return await use(tabId);
    } finally {
      if (tabId !== undefined) {
        // A checkout that stalled in a hidden tab was selected: the user's tab comes back first.
        const isSelected = await browser.tabs.get(tabId).then((tab) => tab?.active === true, () => false);
        await this.returnFromStalledCheckout(tabId, isSelected);
        await browser.tabs.remove(tabId).catch(() => undefined);
      }
    }
  },

  // A page still behind Cloudflare's check gets no claim call.
  async claimFabInTab(tabId: number, assets: FabAsset[], { isPagePassed, isUserStarted }: { isPagePassed: boolean; isUserStarted: boolean }) {
    const run: FabClaimRun = isPagePassed
        ? await claimFabAssets(assets, readFabLicense(await getStorageItem<unknown>(FAB_LICENSE_KEY)),
            (request) => this.fabPageRequest(tabId, request), async (ms) => { await this.wait(ms); },
            (asset, offer) => this.checkoutFabAsset(tabId, asset, offer, isUserStarted))
        : { signedIn: null, results: assets.map((asset) => ({ ...asset, outcome: "action" })) };
    await this.recordFabClaimRun(run);
  },

  // Fab's checkout is Epic's, so it takes Epic's checkout slot and pacing (claimPacing.ts) like an Epic claim tab, and
  // its order counts in Epic's order window. The listing's page opens in the claim tab, whose script asks for its task.
  async checkoutFabAsset(tabId: number, asset: FabAsset, offer: FabOffer, isUserStarted: boolean): Promise<FabCheckoutAnswer> {
    await this.waitForEpicTurn(async () => null);
    this.epicCheckoutHolder = tabId;
    if (isUserStarted) this.userStartedClaimTabs.add(tabId);
    try {
      const page = await this.openFabListingPage(tabId, asset.uid);
      if (page !== "open") return page;
      const task: FabCheckoutTask = { uid: asset.uid, licence: offer.name ? { name: offer.name, slug: offer.slug } : null };
      const ended = new Promise<FabCheckoutEnd>((settle) => this.fabCheckouts.set(tabId, { task, settle, isAsked: false }));
      try {
        await browser.scripting.executeScript({ target: { tabId }, files: [FAB_CHECKOUT_SCRIPT] });
      } catch (e) {
        await logError("Fab checkout script", e);
        return { kind: "unfinished", note: "checkout script not added" };
      }
      return await this.waitForFabCheckoutEnd(tabId, ended);
    } finally {
      this.fabCheckouts.delete(tabId);
      this.userStartedClaimTabs.delete(tabId);
      this.endEpicCheckout(tabId, "closed");
      await this.stopNeedingUser(tabId);
    }
  },

  // tabs.update can leave the last page "complete" for a moment, so only the listing's own page, loaded, counts.
  async openFabListingPage(tabId: number, uid: string): Promise<"open" | FabCheckoutAnswer> {
    try {
      await browser.tabs.update(tabId, { url: fabListingLink(uid) });
    } catch {
      return { kind: "unfinished", note: "tab closed" };
    }
    const deadline = this.now() + TAB_LOAD_TIMEOUT_MS;
    for (;;) {
      const url = await browser.tabs.get(tabId).then((tab) => (tab?.status === "complete" ? tab.url ?? "" : ""), () => null);
      if (url === null) return { kind: "unfinished", note: "tab closed" };
      if (fabListingUid(url) === uid) break;
      if (isEpicSignInPage(url)) return { kind: "signed-out" };
      if (this.now() >= deadline) return { kind: "unfinished", note: `listing page did not load${url ? ` (${pageAddress(url)})` : ""}` };
      await this.wait(TAB_LOAD_POLL_MS);
    }
    return (await this.waitForFabPage(tabId)) ? "open" : { kind: "action" };
  },

  // The script asks from the listing's page it was added to, in the tab's top frame.
  giveFabCheckoutTask(sender: Browser.runtime.MessageSender | undefined): FabCheckoutTask | null {
    const tabId = sender?.tab?.id;
    const checkout = tabId == null || sender?.frameId !== 0 ? undefined : this.fabCheckouts.get(tabId);
    if (tabId == null || !checkout || fabListingUid(sender?.url) !== checkout.task.uid) return null;
    this.fabCheckouts.set(tabId, { ...checkout, isAsked: true });
    return checkout.task;
  },

  // A tab whose script has its task. Not by address: Fab's page may change it without a new page.
  fabCheckoutTabOf(sender: Browser.runtime.MessageSender | undefined): number | null {
    const tabId = sender?.tab?.id;
    if (tabId == null || sender?.frameId !== 0) return null;
    return this.fabCheckouts.get(tabId)?.isAsked ? tabId : null;
  },

  // Polling the tab keeps Chrome's worker awake. Where the script can't answer any more, the wait ends: the tab left
  // fab.com (Epic's sign-in page is a sign-out, as for an Epic claim tab) or its page was replaced. Past its limits the
  // tab is blanked, which stops a script still going.
  async waitForFabCheckoutEnd(tabId: number, ended: Promise<FabCheckoutEnd>): Promise<FabCheckoutAnswer> {
    const answer: { end: FabCheckoutEnd | null } = { end: null };
    void ended.then((end) => { answer.end = end; });
    for (let waited = 0; ; waited += KEEP_ALIVE_INTERVAL_MS) {
      const gone = await this.readFabCheckoutTab(tabId);
      if (answer.end) return answer.end;
      if (gone) return gone;
      const isAsked = this.fabCheckouts.get(tabId)?.isAsked === true;
      const isOver = isAsked ? waited >= FAB_CHECKOUT_MAX_WAIT_MS : waited >= FAB_CHECKOUT_START_MS;
      if (isOver) {
        await browser.tabs.update(tabId, { url: "about:blank" }).catch(() => undefined);
        return { kind: "unfinished", note: isAsked ? "no answer from the checkout" : "checkout script did not start" };
      }
      await this.wait(KEEP_ALIVE_INTERVAL_MS);
    }
  },

  // Null while the script may still answer.
  async readFabCheckoutTab(tabId: number): Promise<FabCheckoutAnswer | null> {
    const url = await browser.tabs.get(tabId).then((tab) => tab?.url ?? "", () => null);
    if (url === null) return { kind: "unfinished", note: "tab closed" };
    if (isEpicSignInPage(url)) return { kind: "signed-out" };
    if (url && hostOf(url) !== "www.fab.com") return { kind: "unfinished", note: `landed on ${pageAddress(url)}` };
    if (!this.fabCheckouts.get(tabId)?.isAsked) return null;
    return (await this.isFabCheckoutPageGone(tabId)) ? { kind: "unfinished", note: `page replaced (${pageAddress(url)})` } : null;
  },

  // The page the script runs in carries its flag; a reloaded or new page doesn't. A tab that can't be read (mid-load)
  // proves nothing.
  async isFabCheckoutPageGone(tabId: number): Promise<boolean> {
    try {
      const [injection] = await browser.scripting.executeScript({
        target: { tabId },
        func: (flag: string) => (window as unknown as Record<string, unknown>)[flag] === true,
        args: [FAB_CHECKOUT_FLAG],
      });
      return injection?.result === false;
    } catch {
      return false;
    }
  },

  // Each poll is also the call that keeps Chrome's worker awake while the check runs. A passed check navigates,
  // so the page it lands on gets its own load wait before the first request.
  async waitForFabPage(tabId: number): Promise<boolean> {
    let wasChallenged = false;
    for (let waited = 0; ; waited += KEEP_ALIVE_INTERVAL_MS) {
      if (!(await this.isFabPageChallenged(tabId, wasChallenged))) {
        if (wasChallenged) await this.waitForLandingPage(tabId);
        return true;
      }
      wasChallenged = true;
      if (waited >= FAB_CHALLENGE_WAIT_MS) return false;
      await this.wait(KEEP_ALIVE_INTERVAL_MS);
    }
  },

  async waitForLandingPage(tabId: number) {
    try {
      await this.waitForTabToLoad(tabId);
    } catch (e) {
      throw new NetworkError(`the fab.com tab did not load after Cloudflare's check (${e instanceof Error ? e.message : String(e)})`);
    }
  },

  // An unreadable title in an open tab is Cloudflare's redirect only once its check was seen. Otherwise it may be
  // Chrome's error page: the claim calls then get no answer and are tried tomorrow, never shown as "action".
  async isFabPageChallenged(tabId: number, wasChallenged: boolean): Promise<boolean> {
    try {
      const [injection] = await browser.scripting.executeScript({ target: { tabId }, func: () => document.title });
      return typeof injection?.result === "string" && CLOUDFLARE_CHECK_TITLE.test(injection.result.trim());
    } catch {
      return wasChallenged && await this.isTabOpen(tabId);
    }
  },

  // A pending executeScript doesn't keep Chrome's worker awake, and a call may take its whole 30 s.
  async fabPageRequest(tabId: number, request: FabPageRequest): Promise<FabPageResponse> {
    const keepAlive = setInterval(() => void this.keepWorkerAlive(), KEEP_ALIVE_INTERVAL_MS);
    try {
      const [injection] = await browser.scripting.executeScript({
        target: { tabId },
        world: "MAIN",
        args: [request],
        func: fabRequestInMainWorld,
      });
      return parseFabPageResponse(injection?.result);
    } catch (e) {
      // A closed tab, one that left fab.com, or a browser that can't run a script in the page's world: no answer.
      await logError("Fab page request", e);
      return parseFabPageResponse(null);
    } finally {
      clearInterval(keepAlive);
    }
  },

  // A failed asset's line names its step and status: a redirected add-to-library (status 0) shows only here.
  async recordFabClaimRun(run: FabClaimRun, now: Date = new Date()) {
    if (run.signedIn !== null) await recordLoginState(Platforms.Fab, run.signedIn);
    if (run.acceptedAgreement) await logActivity(`${Platforms.Fab}: accepted Fab's licence agreement for the account, which Fab asks for before a first claim`);
    await this.markFabClaimed(run.results.filter((result) => result.outcome === "claimed" || result.outcome === "owned"));
    for (const result of run.results) {
      if (result.outcome === "claimed") await recordConfirmedClaim({ platform: Platforms.Fab, title: result.title }, result.link, now);
      await logActivity(`${Platforms.Fab} claim ${pageAddress(result.link)}: ${describeFabResult(result)}`);
    }
    if (run.results.some((result) => result.outcome === "signed-out")) {
      // Every attempt goes: nothing could be claimed signed out, so the first run after signing in claims them all.
      await updateStorageItem<ClaimAttempts>(FAB_CLAIM_ATTEMPTS_KEY, () => ({}));
      await this.showProblemBadge();
    }
    const stage = fabClaimStage(run.results);
    if (stage === null) return;
    if (stage === "ok") {
      await recordHealthOk(Platforms.Fab, now, "claim");
      return;
    }
    // Accepting it for the account failed. The attempts stay, unlike a sign-out's, which has its own gate: a scheduled
    // run tries again once a day, and the dialog's "Claim now" or a card's Claim after the user accepts skips that.
    if (stage === "terms") {
      await recordHealthError(Platforms.Fab, "action", { key: "healthFabTerms" }, now, "claim");
      await this.showProblemBadge();
      return;
    }
    // Fab's checkout is Epic's, so these read as an Epic checkout's do. The asset is tried again in a day.
    if (stage === "notFree" || stage === "unfinished") {
      const result = fabCheckoutResult(run.results, stage === "notFree" ? "not-free" : "unfinished");
      const key = stage === "notFree" ? "healthEpicNotFree" as const : "healthEpicCheckoutUnfinished" as const;
      await recordHealthError(Platforms.Fab, stage, { key, note: fabFailureDetail(result) }, now, "claim");
      await this.showProblemBadge();
      return;
    }
    const detail = stage === "action" ? { key: "healthFabSecurityCheck" as const } : fabFailureDetail(fabChangedResult(run.results));
    await recordHealthError(Platforms.Fab, stage, detail, now, "claim");
    await this.showProblemBadge();
  },

  // The list is marked too, so an open popup shows them claimed at once.
  async markFabClaimed(assets: readonly FabAsset[]) {
    const uids = assets.map((asset) => fabListingUid(asset.link)).filter((uid): uid is string => uid !== null);
    if (uids.length === 0) return;
    await updateStorageItem<unknown>(FAB_CLAIMED_KEY, (stored) => {
      const known = readFabUids(stored);
      const added = uids.filter((uid) => !known.has(uid));
      return added.length > 0 ? [...(Array.isArray(stored) ? stored : []), ...added] : stored;
    });
    await updateStorageItem<FreeGame[]>(FAB_GAMES_KEY, (listed) => {
      if (!Array.isArray(listed)) return listed;
      const marked = withFabClaimStatus(listed, uids);
      return marked.some((game, i) => game.claimed !== listed[i].claimed) ? marked : listed;
    });
  },

  // The marks are read in the list's turn, as storeIndieGalaList's.
  async storeFabList(listed: FreeGame[]) {
    await updateStorageItem<FreeGame[]>(FAB_GAMES_KEY, async () => {
      const claimed = await getStorageItem<unknown>(FAB_CLAIMED_KEY);
      return withFabClaimStatus(listed, Array.isArray(claimed) ? claimed.filter((uid): uid is string => typeof uid === "string") : []);
    });
  },

  // Not while IndieGala is recorded signed out: every tab would get "login".
  // `force` ("Claim now") skips the day and the signed-out gate, not the stop.
  async claimIndieGalaFreebies(listed: FreeGame[], force: boolean = false) {
    const isSignedOut = async () => (await getStorageItem<LoginState>(LOGIN_STATE_KEYS[Platforms.IndieGala])) === false;
    const listedSlugs = new Set(listed.map((game) => indieGalaFreebieSlug(game.link)));
    // Pruned to what's still free, so the record can't grow forever.
    const claimedSlugs = (await updateStorageItem<string[]>(INDIEGALA_CLAIMED_KEY, (stored) => {
      const kept = stored?.filter((slug) => listedSlugs.has(slug));
      return kept && kept.length !== stored?.length ? kept : stored;
    })) ?? [];

    if (!force && await isSignedOut()) {
      await logActivity(`${Platforms.IndieGala}: signed out, so no claim tab opened`);
      return;
    }

    const unreadable = listed.filter((game) => indieGalaFreebieSlug(game.link) === null);
    if (unreadable.length > 0) {
      await logActivity(`${Platforms.IndieGala}: ${unreadable.length} listed ${unreadable.length === 1 ? "freebie links" : "freebies link"} outside freebies.indiegala.com, not claimed`);
    }
    const pending = listed.filter((game) => {
      const slug = indieGalaFreebieSlug(game.link);
      return slug !== null && !claimedSlugs.includes(slug);
    });
    const now = new Date();
    let toClaim: FreeGame[] = [];
    // Recorded before claiming, so even a run that dies mid-claim still
    // counts as an attempt and can't turn into a reopen-every-run loop.
    await updateStorageItem<ClaimAttempts>(INDIEGALA_CLAIM_ATTEMPTS_KEY, (stored) => {
      const attempts = stored ?? {};
      toClaim = force ? pending : excludeRecentlyAttempted(pending, attempts, now);
      return updateClaimAttempts(attempts, toClaim, listed, now);
    });
    const waiting = pending.length - toClaim.length;
    if (waiting > 0) {
      await logActivity(`${Platforms.IndieGala}: ${waiting} ${waiting === 1 ? "freebie" : "freebies"} tried less than a day ago ${waiting === 1 ? "waits for its" : "wait for their"} retry`);
    }
    if (toClaim.length > 0) await this.claimGames(toClaim, async () => !(await isSignedOut()));
  },

  // The marks are read in the list's turn, so a claim tab's report that marks
  // the list meanwhile isn't overwritten by an older read.
  async storeIndieGalaList(listed: FreeGame[]) {
    await updateStorageItem<FreeGame[]>("indieGalaGames", async () =>
      withIndieGalaClaimStatus(listed, (await getStorageItem<string[]>(INDIEGALA_CLAIMED_KEY)) ?? []));
  },

  // The freebie comes from the tab's address, which the browser supplies, not
  // from the message.
  async recordIndieGalaClaimReport(report: ClaimReport, url: string | undefined) {
    const slug = indieGalaFreebieSlug(url);
    if (!slug) return;
    const page = pageAddress(url);
    if (report === "claimed" || report === "already-claimed") {
      await updateStorageItem<string[]>(INDIEGALA_CLAIMED_KEY, (claimed) =>
        claimed?.includes(slug) ? claimed : [...(claimed ?? []), slug]);
      // The popup's list too, so an open popup shows it "In Library" at once.
      await updateStorageItem<FreeGame[]>("indieGalaGames", (listed) => {
        if (!listed) return listed;
        const marked = withIndieGalaClaimStatus(listed, [slug]);
        return marked.some((game, i) => game.claimed !== listed[i].claimed) ? marked : listed;
      });
      await logActivity(`${Platforms.IndieGala} claim ${page}: ${report === "claimed" ? "claimed" : "already in library"}`);
      return;
    }
    if (report === "signed-out") {
      // Every attempt goes, the tabs the run then skips included: nothing
      // could be claimed signed out, so all are tried once the user signs in.
      await recordLoginState(Platforms.IndieGala, false);
      await updateStorageItem<ClaimAttempts>(INDIEGALA_CLAIM_ATTEMPTS_KEY, () => ({}));
      await logActivity(`${Platforms.IndieGala} claim ${page}: signed out, so not claimed`);
      await this.showProblemBadge();
      return;
    }
    const reason = report === "unreadable" ? "failed, the page lacked what the claim needs" : report;
    await logActivity(`${Platforms.IndieGala} claim ${page}: ${reason}, tried again in a day`);
  },

  // Gated on its own date, not claimFrequency: the wheel resets once a day. Always
  // a tab, since reading the wheel needs a CSRF cookie only a real page has.
  async checkIndieGalaWheel(shouldSpin: boolean) {
    if (!shouldSpin) return;

    const today = new Date().toISOString();
    const lastCheck = await getStorageItem<string>("indieGalaWheelLastCheck");
    if (lastCheck && !areDatesDifferent(lastCheck, today)) return;
    // A signed-out account has no wheel: no tab until a check sees the
    // session again (the freebies check right after this one does).
    if ((await getStorageItem<LoginState>(LOGIN_STATE_KEYS[Platforms.IndieGala])) === false) return;

    // So a Steam key the spin wins can be told apart from the gifts there before.
    await snapshotGifts((input, init) => this.fetchStore(input, init));
    // Stamped only after the message goes out, so a failed attempt is retried on
    // the next check rather than skipping the wheel for the day.
    await this.openTabAndSendActionToContent(INDIEGALA_WHEEL_URL, "spinWheel");
    await setStorageItem("indieGalaWheelLastCheck", today);
  },

  // The background lookup opens no tab unless something is claimable, so it isn't
  // day-gated; only the claims-page fallback, for a failed lookup, is.
  async checkPrimeGaming(shouldCheck: boolean, force: boolean = false, shouldClaim: boolean = true) {
    if (!shouldCheck) return;

    const lunaOrigin = await this.lunaSiteOrigin();
    let lookup: PrimeLookup | null = null;
    try {
      lookup = await this.loadPrimeLookup(lunaOrigin);
      await this.recordStoreOk(Platforms.PrimeGaming);
    } catch (e) {
      // Not the store failing: the user's own access is missing, and the claims
      // page would land on that regional site, where no script of ours runs.
      const regionalHost = await this.missingLunaRegionalHost(e);
      if (regionalHost) {
        console.info(`Prime Gaming: Amazon redirects to ${regionalHost}, which this extension has no access to`);
        // Amazon answered (with the redirect), which is all health tracks; it
        // also clears an older "can't reach" that would contradict the notice.
        await this.recordStoreOk(Platforms.PrimeGaming);
        await setStorageItem(PRIME_REGIONAL_HOST_KEY, regionalHost);
        return;
      }
      // Recorded even though the claims page below may still work: the
      // lookup is what the extension relies on, so its breaking is news.
      console.warn("Prime Gaming background lookup failed; falling back to the claims page");
      await this.recordStoreFailure(Platforms.PrimeGaming, e);
    }
    // A .com answer while the user's own site isn't granted: signed out isn't recorded (.com may not see an
    // amazon.de session), and only the daily tab may drop the site; signed in means that site isn't needed.
    const ungrantedSite = lookup && lunaOrigin === LUNA_ORIGIN ? await this.ungrantedLunaSite() : null;
    if (ungrantedSite && lookup?.status === "signed-out") {
      await this.dropLunaSiteIfNotRedirected(ungrantedSite);
      return;
    }
    if (ungrantedSite) await setStorageItem(PRIME_REGIONAL_HOST_KEY, null);
    if (lookup?.status === "signed-out") {
      await recordLoginState(Platforms.PrimeGaming, false);
      // Whoever signs in next may be a different account.
      await setStorageItem(PRIME_MEMBERSHIP_KEY, null);
      // Listed as the other stores' are, so list-only mode shows what's free.
      await setStorageItem("primeGamingGames", onLunaSiteOffers(lookup.offers, lunaOrigin).map((offer) => offer.game));
      // "Claim now" still gets the page's own verdict below: the worker's cookie
      // jar can differ from the tabs' (e.g. first-party isolation).
      if (!force) return;
    }
    if (lookup?.status === "no-prime") {
      console.info("Prime Gaming: signed in without a Prime membership; nothing to claim");
      await recordLoginState(Platforms.PrimeGaming, true);
      await recordPrimeMembership(false);
      await setStorageItem("primeGamingGames", []);
      return;
    }
    // Outside the try on purpose: a failure here may come after claim tabs
    // already opened, and must not also open the claims page.
    if (lookup?.status === "ok") {
      await this.claimPrimeOffers(lookup.offers, force, lunaOrigin, shouldClaim);
      return;
    }

    const now = new Date();
    const lastCheck = await getStorageItem<string>("primeGamingLastCheck");
    if (!force && !shouldCheckPrimeGamingToday(lastCheck, now)) return;

    // Stamped only after the message goes out, so a failed attempt is retried on
    // the next due check. A tab that got no answer is in the activity log; it says nothing about
    // Amazon, so it doesn't replace the lookup's health with "changed" (#172).
    const claimsPage = lunaOrigin === LUNA_ORIGIN ? PRIME_GAMING_HOME_URL : `${lunaOrigin}/claims/home`;
    try {
      await this.openTabAndSendActionToContent(claimsPage, "getFreeGames");
    } catch (e) {
      console.warn("Prime Gaming's claims page got no answer:", e);
      return;
    }
    await setStorageItem("primeGamingLastCheck", now.toISOString());
  },

  async ungrantedLunaSite(): Promise<LunaRegionalHost | null> {
    const host = await getStorageItem<string>(PRIME_REGIONAL_HOST_KEY);
    return isLunaRegionalHost(host) && !(await this.readGrantedAccess()).has(host) ? host : null;
  },

  // Amazon's redirect from .com is inconsistent, and a .com answer can't see a
  // session on e.g. amazon.de, so a known, granted site is used directly.
  async lunaSiteOrigin(): Promise<string> {
    const host = await getStorageItem<string>(PRIME_REGIONAL_HOST_KEY);
    return isLunaRegionalHost(host) && (await this.readGrantedAccess()).has(host) ? `https://${host}` : LUNA_ORIGIN;
  },

  // A redirect to a site without access fails like a dropped connection, so only
  // that kind of failure is checked. Never throws: it only decides what the popup offers.
  async missingLunaRegionalHost(error: unknown): Promise<LunaRegionalHost | null> {
    if (classifyFailure(error) !== "network") return null;
    try {
      const granted = await this.readGrantedAccess();
      const isMissing = (host: unknown): host is LunaRegionalHost => isLunaRegionalHost(host) && !granted.has(host);
      const known = await getStorageItem<string>(PRIME_REGIONAL_HOST_KEY);
      // Throws when Amazon can't be reached at all: a real network failure,
      // which no known site explains.
      const isRedirecting = await this.isRedirectedToRegionalLuna();
      // Already found and waiting for the user's grant. Amazon's redirect is
      // inconsistent, so a check that happens to see none proves nothing.
      if (isMissing(known)) return known;
      if (!isRedirecting || !(await this.isLunaRegionCheckDue())) return null;
      const found = await this.landingHostAfterStamp();
      return isMissing(found) ? found : null;
    } catch (e) {
      console.warn("Prime Gaming: finding the regional Luna site failed:", e);
      return null;
    }
  },

  // A signed-out luna.amazon.com answer can't tell whether Amazon still sends this user to their site: only
  // the tab shows it. Never throws: a failure only keeps the site.
  async dropLunaSiteIfNotRedirected(site: LunaRegionalHost): Promise<void> {
    try {
      if (!(await this.isLunaRegionCheckDue())) return;
      if ((await this.landingHostAfterStamp()) !== LUNA_HOST) return;
      // The user may have granted it, or another site been found, while the tab was open.
      if ((await this.ungrantedLunaSite()) !== site) return;
      await setStorageItem(PRIME_REGIONAL_HOST_KEY, null);
      await logActivity(`${Platforms.PrimeGaming}: ${LUNA_HOST} no longer sends this browser to ${site}, so its site is no longer asked for`);
    } catch (e) {
      console.warn("Prime Gaming: checking the stored Luna site failed:", e);
    }
  },

  // At most once a day; an unreadable stamp never blocks the check.
  async isLunaRegionCheckDue(): Promise<boolean> {
    const checkedAt = await getStorageItem<string>(LUNA_REGION_CHECKED_AT_KEY);
    return checkedAt === null || !(Date.now() - new Date(checkedAt).getTime() < LUNA_REGION_CHECK_INTERVAL_MS);
  },

  // Stamped first, so a lookup that fails doesn't retry every run either. A failed tab gives null.
  async landingHostAfterStamp(): Promise<string | null> {
    await setStorageItem(LUNA_REGION_CHECKED_AT_KEY, new Date().toISOString());
    try {
      return await this.findLunaLandingHost();
    } catch (e) {
      console.warn("Prime Gaming: the Luna claims tab failed:", e);
      return null;
    }
  },

  lunaLandingSettleMs: LUNA_LANDING_SETTLE_MS,

  // Only a page shows where luna.amazon.com sends this user: a fetch hides a
  // redirect's target. Our Prime Gaming script acts only on a message, and none is sent.
  async findLunaLandingHost(): Promise<string | null> {
    const tab = await browser.tabs.create({ url: LUNA_CLAIMS_URL, active: false });
    if (!tab?.id) return null;
    const tabId = tab.id;
    try {
      await this.waitForTabToLoad(tabId);
      const readHost = async () => hostOf((await browser.tabs.get(tabId)).url);
      let host = await readHost();
      for (let left = this.lunaLandingSettleMs; left > 0 && !isLunaRegionalHost(host);
           left -= LUNA_LANDING_POLL_MS) {
        await this.wait(Math.min(LUNA_LANDING_POLL_MS, left));
        host = await readHost();
      }
      return host;
    } finally {
      await browser.tabs.remove(tabId).catch(() => undefined);
    }
  },

  primeRecheck: null as Promise<void> | null,

  // The popup's opening and the switch can each start one; they share it, so the hidden tab opens once.
  recheckPrimeLogin(): Promise<void> {
    this.primeRecheck ??= this.runPrimeRecheck().finally(() => { this.primeRecheck = null; });
    return this.primeRecheck;
  },

  // Not checkPrimeGaming, which records health and can open a claims page. Storing the country's Luna
  // site here lets the popup ask for it before any run (#164); finding it may open a hidden tab, once a day.
  async runPrimeRecheck(lunaOrigin?: string) {
    if (lunaOrigin === undefined) lunaOrigin = await this.lunaSiteOrigin();
    let lookup: PrimeLookup;
    try {
      lookup = await this.loadPrimeLookup(lunaOrigin);
    } catch (e) {
      if (await this.recheckOnOpenLunaSite(lunaOrigin)) return;
      const regionalHost = await this.missingLunaRegionalHost(e);
      if (!regionalHost) throw e;
      await setStorageItem(PRIME_REGIONAL_HOST_KEY, regionalHost);
      return;
    }
    if (lookup.status === "ok") {
      await recordLoginState(Platforms.PrimeGaming, true);
      await recordPrimeMembership(true);
    } else if (lookup.status === "no-prime") {
      await recordLoginState(Platforms.PrimeGaming, true);
      await recordPrimeMembership(false);
    } else if (await this.recheckOnOpenLunaSite(lunaOrigin)) {
      return;
    } else if (lunaOrigin === LUNA_ORIGIN) {
      const site = await this.ungrantedLunaSite();
      if (site) await this.dropLunaSiteIfNotRedirected(site);
    }
  },

  // The country's Luna site the user has open says where their session is, when the site just asked doesn't know
  // it: Amazon's redirect is inconsistent, and the hidden tab that follows it opens only once a day.
  async recheckOnOpenLunaSite(askedOrigin: string): Promise<boolean> {
    const site = await this.openLunaSite();
    // Only from luna.amazon.com, so two open sites can't send the check back and forth.
    if (!site || askedOrigin !== LUNA_ORIGIN) return false;
    await setStorageItem(PRIME_REGIONAL_HOST_KEY, site);
    // Without access the popup now asks for it.
    if ((await this.readGrantedAccess()).has(site)) await this.runPrimeRecheck(`https://${site}`);
    return true;
  },

  async openLunaSite(): Promise<LunaRegionalHost | null> {
    try {
      const tabs = await browser.tabs.query({ url: LUNA_REGIONAL_HOSTS.map((host) => `https://${host}/*`) });
      const [latest] = [...tabs].sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
      return lunaRegionalHostOf(latest?.url);
    } catch (e) {
      console.warn("Prime Gaming: reading the open Luna tabs failed:", e);
      return null;
    }
  },

  // Switching Prime Gaming on only asks for its access; this shows the sign-in, or the Luna site still
  // needed, while the popup is open. Outside recheckLogins' throttle, which the popup's opening just used.
  async handlePrimeSwitchOn() {
    try {
      if (this.isRunInProgress || (await getStorageItem<boolean>("primeGamingCheck")) !== true) return;
      if (!hasAccessFor(PLATFORM_ACCESS_TOGGLES[Platforms.PrimeGaming]!, await this.readGrantedAccess())) return;
      if ((await getStorageItem<LoginState>(LOGIN_STATE_KEYS[Platforms.PrimeGaming])) === true) return;
      await this.recheckPrimeLogin();
    } catch (e) {
      console.error("handlePrimeSwitchOn failed:", e);
      await logError("handlePrimeSwitchOn", e);
    }
  },

  // Allowing the country's Luna site is what lets the lookup see the session. Outside recheckLogins' throttle,
  // which the popup's opening just used.
  async handleLunaSiteGranted(added: { origins?: string[] }) {
    try {
      const site = await getStorageItem<string>(PRIME_REGIONAL_HOST_KEY);
      if (!isLunaRegionalHost(site) || !(added.origins ?? []).some((origin) => ACCESS_GROUP_ORIGINS[site].includes(origin))) return;
      if (this.isRunInProgress || (await getStorageItem<boolean>("primeGamingCheck")) !== true) return;
      if (!hasAccessFor(PLATFORM_ACCESS_TOGGLES[Platforms.PrimeGaming]!, await this.readGrantedAccess())) return;
      if ((await getStorageItem<LoginState>(LOGIN_STATE_KEYS[Platforms.PrimeGaming])) === true) return;
      // One still going started without the site.
      await this.primeRecheck?.catch(() => undefined);
      await this.recheckPrimeLogin();
    } catch (e) {
      console.error("handleLunaSiteGranted failed:", e);
      await logError("handleLunaSiteGranted", e);
    }
  },

  // A chip list saved before Fab existed would hide its games; done here because Firefox's popup closes on the permission prompt.
  async handleFabSwitchOn() {
    try {
      if ((await getStorageItem<boolean>("fabCheck")) !== true) return;
      for (const key of [VISIBLE_PLATFORMS_KEY, CLAIMED_VISIBLE_PLATFORMS_KEY]) {
        await updateStorageItem<unknown>(key, (stored) => withStoreShown(stored, Platforms.Fab) ?? stored);
      }
    } catch (e) {
      console.error("handleFabSwitchOn failed:", e);
      await logError("handleFabSwitchOn", e);
    }
  },

  // Separate so tests can stand in for the network.
  isRedirectedToRegionalLuna(): Promise<boolean> {
    return isLunaRedirecting((input, init) => this.fetchStore(input, init));
  },

  // Separate so tests can stand in for the network and declarativeNetRequest.
  // Throws when the answer can't be trusted.
  async loadPrimeLookup(lunaOrigin: string = LUNA_ORIGIN): Promise<PrimeLookup> {
    // The extension's own request origin as the browser reports it (the
    // extension id on Chrome, an internal UUID on Firefox).
    const extensionHost = new URL(browser.runtime.getURL("/")).host;
    await ensureLunaOriginRule(browser.declarativeNetRequest, extensionHost);
    return fetchPrimeLookup((input, init) => this.fetchStore(input, init), lunaOrigin);
  },

  async claimPrimeOffers(
      offerList: PrimeOffer[],
      force: boolean = false,
      lunaOrigin: string = LUNA_ORIGIN,
      shouldClaim: boolean = true
  ) {
    const offers = onLunaSiteOffers(offerList, lunaOrigin);
    const listed = offers.map((offer) => offer.game);
    // Persisted regardless, so the popup lists what's live.
    await setStorageItem("primeGamingGames", listed);
    // Only a signed-in session gets per-user claim state, and an "ok" lookup is
    // never a no-Prime one.
    await recordLoginState(Platforms.PrimeGaming, true);
    await recordPrimeMembership(true);
    await this.setAsideStalePrimeWarning(listed);
    if (!shouldClaim) return;

    const stored = await getStorageItems(Object.values(EXTERNAL_PLATFORM_STORAGE_KEYS));
    // Claiming a GOG-linked offer without gog access would reveal its Amazon
    // code, then lose it on a gog.com page with no script.
    const granted = await this.readGrantedAccess();
    const accessible = [...readAllowedExternalPlatforms(stored)]
        .filter((platform) => hasAccessFor(EXTERNAL_PLATFORM_STORAGE_KEYS[platform], granted));
    const claimable = selectClaimableOffers(offers, new Set(accessible));
    const now = new Date();
    const attempts = (await updateStorageItem<ClaimAttempts>("primeGamingClaimAttempts",
        (current) => updateClaimAttempts(current ?? {}, [], listed, now))) ?? {};
    // "Claim now" opens held offers too: Amazon's page is where the user links the account.
    const hold = force ? EMPTY_PRIME_HOLD : holdPrimeOffers(offers, claimable, await this.isGogSignedOut(), now);
    const unclaimed = claimable.filter((game) => !hold.unlinked.includes(game) && !hold.waitingForGog.includes(game));
    await this.reportPrimeProblems(hold, unclaimed, attempts, now);

    const toClaim = force ? unclaimed : excludeRecentlyAttempted(unclaimed, attempts, now);
    // Recorded as each tab opens, so even a run that dies mid-claim counts as an attempt and can't turn into
    // a reopen-every-run loop, and an offer whose tab never opened isn't held for a day.
    const beforeOpen = async (game: FreeGame) => {
      await updateStorageItem<ClaimAttempts>("primeGamingClaimAttempts",
          (current) => updateClaimAttempts(current ?? {}, [game], listed, new Date()));
    };
    if (toClaim.length > 0) await this.claimGames(toClaim, undefined, { beforeOpen });
  },

  // Only while GOG is on, whose "not logged in" line and Log in link then say why the offer waits.
  async isGogSignedOut(): Promise<boolean> {
    const { gogCheck, [LOGIN_STATE_KEYS[Platforms.GOG]]: loginState } = await getStorageItems(["gogCheck", LOGIN_STATE_KEYS[Platforms.GOG]]);
    return resolvePlatformToggles({ gogCheck }).claimGog && loginState === false;
  },

  async setAsideStalePrimeWarning(listed: readonly FreeGame[]) {
    const keys = (games: readonly FreeGame[]) => new Set(games.map((game) => claimGameKey(Platforms.PrimeGaming, game.link) ?? ""));
    await updateStorageItem<PrimeReports>(PRIME_REPORTED_KEY, (reports) => pruneToListed(reports, keys(listed)));
    await this.setAsideStaleClaimWarning(Platforms.PrimeGaming, keys(listed), keys(listed.filter((game) => game.claimed === true)));
  },

  async stampPrimeReport(offerUrl: string) {
    const key = claimGameKey(Platforms.PrimeGaming, offerUrl);
    if (key) await updateStorageItem<PrimeReports>(PRIME_REPORTED_KEY, (reports) => withPrimeReport(reports, key, new Date()));
  },

  // What a claim tab can't report itself: an offer it wasn't opened for, or a tab that ended before its script did
  // (a page that never drew, #167; Amazon's linking page). Never throws: it must not stop the claims.
  async reportPrimeProblems(hold: PrimeHold, unclaimed: readonly FreeGame[], attempts: Readonly<ClaimAttempts>, now: Date) {
    try {
      if (hold.waitingForGog.length > 0) {
        await logActivityUnlessRecent(`${Platforms.PrimeGaming}: waiting for the GOG sign-in: ${hold.waitingForGog.length} GOG`, SKIP_LOG_REPEAT_MS);
      }
      const reports = (await getStorageItem<PrimeReports>(PRIME_REPORTED_KEY)) ?? {};
      const reportedAt = (game: FreeGame) => reports[claimGameKey(Platforms.PrimeGaming, game.link) ?? ""];
      const failed = unclaimed.filter((game) => isTryUnreported(attempts[game.link], reportedAt(game), now));
      for (const game of failed) {
        await this.stampPrimeReport(game.link);
        await this.recordClaimProblem(Platforms.PrimeGaming, "unfinished", undefined, `Amazon still lists it unclaimed after the try at ${attempts[game.link]}`, game.link);
      }
      const health = await getStorageItem<PlatformHealth>(healthKey(Platforms.PrimeGaming, "claim"));
      const unlinked = hold.unlinked.find((game) => isLinkWarningDue(health, reportedAt(game) !== undefined));
      if (unlinked) {
        for (const game of hold.unlinked) await this.stampPrimeReport(game.link);
        await this.recordClaimProblem(Platforms.PrimeGaming, "action", "healthPrimeLinkAccount", unlinked.store, unlinked.link);
      }
    } catch (e) {
      await logError("reportPrimeProblems", e);
    }
  },

  // The claim tab's first call, for one asset (the account call while none is known): only a 200 proves the worker's request carried the session.
  // Uncached and unfollowed, as in the tab, so an old answer or a redirect's page can't pass for that 200.
  async recheckFabSignIn(uid: string | null) {
    const response = await this.fetchStore(uid ? fabListingsStatesUrl(uid) : FAB_ACCOUNT_URL, { credentials: "include", cache: "no-store", redirect: "manual" });
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 200) await recordLoginState(Platforms.Fab, true);
  },

  // No content script sees an IndieGala or Prime Gaming session on every page (GOG's
  // needs a visit). Records only `true`: the worker's request may lack the cookie.
  async recheckLogins(now: Date = new Date()) {
    const last = await getStorageItem<string>(LOGIN_RECHECK_AT_KEY);
    const isThrottled = !!last && now.getTime() - new Date(last).getTime() < LOGIN_RECHECK_MIN_GAP_MS;
    const isHeld = this.isRunInProgress || isThrottled;
    const linkStore = isThrottled && !this.isRunInProgress ? recentLoginLinkStore(await getStorageItem<unknown>(LOGIN_LINK_OPENED_KEY), now) : null;
    // No script of ours runs on fab.com to report a sign-in made there, so a recorded sign-out is asked about at every
    // popup opening: one small request.
    const isFabSignedOut = (await getStorageItem<LoginState>(LOGIN_STATE_KEYS[Platforms.Fab])) === false;
    const onlyStores = isHeld ? [linkStore, isFabSignedOut ? Platforms.Fab : null].filter((store) => store !== null) : null;
    if (onlyStores?.length === 0) return;
    if (!isHeld || linkStore !== null) await setStorageItem(LOGIN_RECHECK_AT_KEY, now.toISOString());

    const { epicCheck, fabCheck, gogCheck, indieGalaCheck, primeGamingCheck } =
        await getStorageItems(["epicCheck", "fabCheck", "gogCheck", "indieGalaCheck", "primeGamingCheck"]);
    const toggles = resolvePlatformToggles({ epicCheck, fabCheck, gogCheck, indieGalaCheck, primeGamingCheck });
    const granted = await this.readGrantedAccess();
    const fetchImpl = (input: RequestInfo | URL, init?: RequestInit) => this.fetchStore(input, init);

    const rechecks: [Platforms, boolean, () => Promise<void>][] = [
      [Platforms.Fab, toggles.claimFab && hasAccessFor(PLATFORM_ACCESS_TOGGLES[Platforms.Fab]!, granted), async () => {
        // Any listing answers: a claimed one stands in while nothing is listed.
        const uid = firstFabListingUid(await getStorageItem<unknown>(FAB_GAMES_KEY))
            ?? firstFabListingUid(await getStorageItem<unknown>(CLAIM_HISTORY_KEY));
        await this.recheckFabSignIn(uid);
      }],
      [Platforms.GOG, toggles.claimGog && hasAccessFor(PLATFORM_ACCESS_TOGGLES[Platforms.GOG]!, granted), async () => {
        // Any answer but a 401 means the session went along.
        const lookup = await fetchGiveaway(fetchImpl);
        if (!lookup.unauthorized) await recordLoginState(Platforms.GOG, true);
      }],
      [Platforms.IndieGala, toggles.claimIndieGala && hasAccessFor(PLATFORM_ACCESS_TOGGLES[Platforms.IndieGala]!, granted), async () => {
        const { loginState } = await fetchFreebiesPage(fetchImpl);
        if (loginState === true) await recordLoginState(Platforms.IndieGala, true);
      }],
      [Platforms.PrimeGaming, toggles.claimPrimeGaming && hasAccessFor(PLATFORM_ACCESS_TOGGLES[Platforms.PrimeGaming]!, granted),
        () => this.recheckPrimeLogin()],
    ];
    for (const [platform, isEffective, recheck] of rechecks) {
      if (!isEffective || (onlyStores !== null && !onlyStores.includes(platform))) continue;
      try {
        const isSignedIn = (await getStorageItem<LoginState>(LOGIN_STATE_KEYS[platform])) === true;
        // The account may since have been swapped for one with Prime (#185).
        const isWithoutPrime = platform === Platforms.PrimeGaming
            && (await getStorageItem<boolean>(PRIME_MEMBERSHIP_KEY)) === false;
        if (isSignedIn && !isWithoutPrime) continue;
        await recheck();
      } catch (e) {
        console.error(`recheckLogins failed for ${platform}:`, e);
      }
    }
  },

  async setBadgeText(text: string) {
    await setActionBadgeText(text);
  }
};

function extensionVersion(): string {
  try {
    return browser.runtime.getManifest().version;
  } catch {
    return "?";
  }
}

export default defineBackground(background);
