import { browser } from "wxt/browser";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { getStorageItem, getStorageItems } from "@/entrypoints/hooks/useStorage.ts";
import { ClaimFrequency } from "@/entrypoints/enums/claimFrequency.ts";
import { FreeGame } from "@/entrypoints/types/freeGame.ts";
import { formatActivity, readActivityLog } from "@/entrypoints/utils/activityLog.ts";
import { activeProblem, HealthError, healthKey, HealthProblem, PlatformHealth, unresolvedProblem } from "@/entrypoints/utils/health.ts";
import { EPIC_CLAIMED_KEY, EPIC_UNAVAILABLE_KEY, readProductKeys, withEpicClaimStatus } from "@/entrypoints/utils/epicGames.ts";
import { ALARM_NAME, FIRST_CLAIM_ALARM, FIRST_CLAIM_AT_KEY, isActive, OFFLINE_RETRY_ALARM, readClaimHour } from "@/entrypoints/utils/scheduling.ts";
import { LOGIN_STATE_KEYS, LoginState } from "@/entrypoints/utils/loginState.ts";
import { isListOnly, LIST_ONLY_KEY } from "@/entrypoints/utils/listOnly.ts";
import { copyToClipboardBestEffort } from "@/entrypoints/utils/pendingRedemptions.ts";
import { STEAM_CLAIM_ATTEMPTS_KEY } from "@/entrypoints/utils/steamGames.ts";
import {
    AccessGroup,
    AccessToggle,
    hasAccessFor,
    PermissionsApi,
    readGrantedAccessGroups,
    TOGGLE_ACCESS_GROUPS,
} from "@/entrypoints/utils/optionalAccess.ts";

// A problem report is a GitHub issue the user opens and submits themselves.
// The form (.github/ISSUE_TEMPLATE/problem-report.yml) takes the diagnostics
// below in its "diagnostics" field and the store in its "store" field. Chrome
// fills them in through the form's address, so GitHub receives them when the
// tab opens; Firefox copies them to the clipboard instead (see pasteReportUrl).
const NEW_ISSUE_URL = "https://github.com/spin311/epic-free-games-claim/issues/new";
export const REPORT_TEMPLATE = "problem-report.yml";

// English on purpose: these titles are for the maintainer to search and sort.
const PROBLEM_TITLES: Record<HealthProblem, string> = {
    network: "Can't reach store",
    changed: "Store changed",
    captcha: "Needs captcha",
    action: "Needs user action",
    unfinished: "Claim unfinished",
};

const STORE_TOGGLES: Record<Platforms, string> = {
    [Platforms.Steam]: "steamCheck",
    [Platforms.Epic]: "epicCheck",
    [Platforms.GOG]: "gogCheck",
    [Platforms.IndieGala]: "indieGalaCheck",
    [Platforms.PrimeGaming]: "primeGamingCheck",
};

// Where each store keeps its listed games, and (where it has one) its record
// of when a claim tab last tried each (see excludeRecentlyAttempted).
const STORE_GAMES: Record<Platforms, { games: string; attempts?: string }> = {
    [Platforms.Steam]: { games: "steamGames", attempts: STEAM_CLAIM_ATTEMPTS_KEY },
    [Platforms.Epic]: { games: "epicGames", attempts: "epicClaimAttempts" },
    [Platforms.GOG]: { games: "gogGames" },
    [Platforms.IndieGala]: { games: "indieGalaGames", attempts: "indieGalaClaimAttempts" },
    [Platforms.PrimeGaming]: { games: "primeGamingGames", attempts: "primeGamingClaimAttempts" },
};

// GitHub refuses a new-issue URL much past 8 KB, and one store message (an
// error's own text) could be long: each is cut, and so is the whole.
export const MAX_DETAIL_LENGTH = 440;
export const MAX_DIAGNOSTICS_LENGTH = 4000;
export const MAX_REPORT_URL_LENGTH = 8000;
const MAX_GAMES_LISTED = 6;
const MAX_TITLE_LENGTH = 40;
const ACTIVITY_HEADER = "Recent activity (newest first):";

function truncate(text: string, max: number): string {
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export interface ReportContext {
    platform: Platforms;
    problem: HealthProblem;
}

export function buildReportUrl(diagnostics: string, context?: ReportContext): string {
    const url = new URL(NEW_ISSUE_URL);
    url.searchParams.set("template", REPORT_TEMPLATE);
    if (context) {
        url.searchParams.set("title", reportTitle(context));
        url.searchParams.set("store", context.platform);
    }
    // Encoded, a character can take 9 of the URL's (a dash, CJK): cut from
    // the end, where the oldest activity is, until it fits.
    let text = truncate(diagnostics, MAX_DIAGNOSTICS_LENGTH);
    url.searchParams.set("diagnostics", text);
    while (url.href.length > MAX_REPORT_URL_LENGTH && text.length > 1) {
        text = truncate(text, Math.floor(text.length * 0.9));
        url.searchParams.set("diagnostics", text);
    }
    return url.href;
}

function reportTitle(context: ReportContext): string {
    return `[${context.platform}] ${PROBLEM_TITLES[context.problem]}`;
}

// Firefox: FGC declares to Mozilla that it collects no data
// (data_collection_permissions in wxt.config.ts), so nothing from the browser
// goes into the form's address. The details go to the clipboard and the form
// asks the user to paste them; if the clipboard refuses, the form opens empty.
export const PASTE_NOTE = "The popup copied the details to your clipboard: replace this line with them (Ctrl+V, or Cmd+V on a Mac).";

export function pasteReportUrl(isCopied: boolean): string {
    const url = new URL(NEW_ISSUE_URL);
    url.searchParams.set("template", REPORT_TEMPLATE);
    if (isCopied) url.searchParams.set("diagnostics", PASTE_NOTE);
    return url.href;
}

// A store warning's title leads the copied text, since Firefox can't set it
// in the address.
export function reportClipboardText(diagnostics: string, context?: ReportContext): string {
    return context ? `${reportTitle(context)}\n${diagnostics}` : diagnostics;
}

// One stage's record (list check or claim), for the maintainer: the active
// problem with its diagnostic (or a claim tab's explanation key), and when
// the store last worked. A "can't reach" the popup doesn't show yet (see
// activeProblem) is still listed, so a report filed for anything else has it.
export function describeHealth(health: PlatformHealth | null): string {
    if (!health || (!health.lastOkAt && !health.lastError)) return "no record";
    const lastOk = health.lastOkAt ? `last OK ${health.lastOkAt}` : "never OK";
    const problem = activeProblem(health);
    if (problem) return `${describeProblem(problem)} (${lastOk})`;
    const notShown = unresolvedProblem(health);
    const ok = `OK (last ${health.lastOkAt})`;
    return notShown ? `${ok}; not shown yet: ${describeProblem(notShown)}` : ok;
}

function describeProblem(error: HealthError): string {
    const detail = truncate(describeDetail(error), MAX_DETAIL_LENGTH);
    const streak = error.since && error.since !== error.at ? `, failing since ${error.since}` : "";
    return `${error.problem} at ${error.at}${streak}${detail ? `: ${detail}` : ""}`;
}

// A claim tab's explanation key, with its note on what the page showed.
function describeDetail(error: HealthError): string {
    if (error.detailKey && error.detail) return `${error.detailKey} (${error.detail})`;
    return error.detailKey ?? error.detail;
}

function describeToggle(toggle: string, isOn: boolean | null, granted: ReadonlySet<AccessGroup>): string {
    if (!isOn) return "off";
    const needsAccess = toggle in TOGGLE_ACCESS_GROUPS;
    return needsAccess && !hasAccessFor(toggle as AccessToggle, granted) ? "on, no site access" : "on";
}

function describeLogin(state: LoginState): string {
    if (state === true) return "logged in";
    if (state === false) return "logged out";
    return "login unknown";
}

async function describeStore(platform: Platforms, granted: ReadonlySet<AccessGroup>): Promise<string> {
    const toggle = STORE_TOGGLES[platform];
    const [isOn, login, check, claim] = await Promise.all([
        getStorageItem<boolean>(toggle),
        getStorageItem<LoginState>(LOGIN_STATE_KEYS[platform]),
        getStorageItem<PlatformHealth>(healthKey(platform, "check")),
        getStorageItem<PlatformHealth>(healthKey(platform, "claim")),
    ]);
    const state = describeToggle(toggle, isOn, granted);
    if (state === "off") {
        return [`${platform}: off`, `  check: ${describeHealth(check)}`, `  claim: ${describeHealth(claim)}`].join("\n");
    }
    const extras = platform === Platforms.Epic ? `; ${await describeEpicExtras(granted)}` : "";
    return [
        `${platform}: ${state}, ${describeLogin(login)}${extras}`,
        `  check: ${describeHealth(check)}`,
        `  claim: ${describeHealth(claim)}`,
        `  games: ${await describeGames(platform)}`,
    ].join("\n");
}

// Epic's extra sources, by the rule the background applies (see
// resolveEpicExtras): -100% sales default on, the mobile platforms off.
async function describeEpicExtras(granted: ReadonlySet<AccessGroup>): Promise<string> {
    const flags = await getStorageItems(["epicSalesCheck", "epicAndroidCheck", "epicIosCheck"]);
    return [
        `-100% sales ${describeToggle("epicSalesCheck", flags.epicSalesCheck !== false, granted)}`,
        `Android ${describeToggle("epicAndroidCheck", flags.epicAndroidCheck === true, granted)}`,
        `iOS ${describeToggle("epicIosCheck", flags.epicIosCheck === true, granted)}`,
    ].join("; ");
}

// This week's free games (public), each claimed, tried (when) or not tried:
// what tells "never tried" from "tried and failed".
async function describeGames(platform: Platforms): Promise<string> {
    const keys = STORE_GAMES[platform];
    const [games, attempts] = await Promise.all([
        getStorageItem<unknown>(keys.games),
        keys.attempts ? getStorageItem<unknown>(keys.attempts) : Promise.resolve(null),
    ]);
    const listedNow = (Array.isArray(games) ? games : []).filter(isListedGame).filter((game) => !game.future);
    const current = await withClaimMarks(platform, listedNow);
    if (current.length === 0) return "none listed";
    const tried = (attempts && typeof attempts === "object" ? attempts : {}) as Record<string, unknown>;
    const listed = current.slice(0, MAX_GAMES_LISTED).map((game) => {
        const triedAt = tried[game.link];
        const status = game.claimed ? "claimed"
            : game.unavailable ? "not available here"
            : typeof triedAt === "string" ? `tried ${triedAt}` : "not tried";
        return `${truncate(game.title, MAX_TITLE_LENGTH)}: ${status}`;
    });
    const more = current.length - listed.length;
    return more > 0 ? `${listed.join("; ")}; and ${more} more` : listed.join("; ");
}

// Epic keeps its claims and region-locked games apart from its list
// (EPIC_CLAIMED_KEY, EPIC_UNAVAILABLE_KEY, by product key), as the popup's
// GamesList reads them; the other stores mark the list.
async function withClaimMarks(platform: Platforms, games: FreeGame[]): Promise<FreeGame[]> {
    if (platform !== Platforms.Epic) return games;
    const [claimed, unavailable] = await Promise.all([
        getStorageItem<unknown>(EPIC_CLAIMED_KEY), getStorageItem<unknown>(EPIC_UNAVAILABLE_KEY),
    ]);
    return withEpicClaimStatus(games, readProductKeys(claimed), readProductKeys(unavailable));
}

function isListedGame(value: unknown): value is FreeGame {
    const game = value as Partial<FreeGame> | null;
    return typeof game?.title === "string" && typeof game.link === "string";
}

// "Doesn't run by itself" reports: whether it's on, how often, whether runs
// only list (list-only mode claims nothing), when it last ran, and when the
// browser will next wake it.
async function describeSchedule(): Promise<string> {
    const { active, claimFrequency, claimHour, lastOpened, [FIRST_CLAIM_AT_KEY]: firstClaimAt, [LIST_ONLY_KEY]: listOnly } =
        await getStorageItems(["active", "claimFrequency", "claimHour", "lastOpened", FIRST_CLAIM_AT_KEY, LIST_ONLY_KEY]);
    const frequency = typeof claimFrequency === "string" && claimFrequency ? claimFrequency : ClaimFrequency.DAILY;
    const hour = frequency === ClaimFrequency.DAILY ? readClaimHour(claimHour) : null;
    const when = hour === null ? frequency : `${frequency} at ${String(hour).padStart(2, "0")}:00`;
    const parts = [`${isActive(active) ? "on" : "off"}, ${when}${isListOnly(listOnly) ? ", list only" : ""}`, `last run ${lastOpened || "never"}`,
        ...(firstClaimAt ? [`first claim at ${firstClaimAt}`] : []), ...await describeAlarms()];
    return `Schedule: ${parts.join("; ")}`;
}

async function describeAlarms(): Promise<string[]> {
    try {
        const [next, retry, firstClaim] = await Promise.all([
            browser.alarms.get(ALARM_NAME), browser.alarms.get(OFFLINE_RETRY_ALARM), browser.alarms.get(FIRST_CLAIM_ALARM),
        ]);
        const iso = (alarm: { scheduledTime: number }) => new Date(alarm.scheduledTime).toISOString();
        return [
            `next check ${next ? iso(next) : "none"}`,
            ...(retry ? [`offline retry ${iso(retry)}`] : []),
            ...(firstClaim ? [`first claim alarm ${iso(firstClaim)}`] : []),
        ];
    } catch (error: unknown) {
        return [`next check unknown (${messageOf(error)})`];
    }
}

// What a report needs to be acted on: version, browser, language, the
// schedule and site access, each store's switch, login, last outcomes and
// current free games, then the recent activity (see activityLog.ts), as much
// as fits. No account names or codes.
export async function collectDiagnostics(
    permissions: Pick<PermissionsApi, "contains"> = browser.permissions
): Promise<string> {
    const granted = await readGrantedAccessGroups(permissions);
    const stores = await Promise.all(Object.values(Platforms).map((platform) => describeStore(platform, granted)));
    const base = [
        `Extension: ${browser.runtime.getManifest().version}`,
        `Browser: ${navigator.userAgent}`,
        `Language: ${browser.i18n.getUILanguage()}`,
        await describeSchedule(),
        `Site access: ${[...granted].sort().join(", ") || "none"}`,
        ...stores,
    ].join("\n");
    const budget = MAX_DIAGNOSTICS_LENGTH - base.length - ACTIVITY_HEADER.length - 2;
    const activity = formatActivity(await readActivityLog(), budget);
    return activity.length > 0 ? [base, ACTIVITY_HEADER, ...activity].join("\n") : base;
}

// Opens the form in a new tab, once per click: a double click would
// otherwise open two forms. Never rejects: a report that can't gather
// everything still opens with what it has, and if the browser won't open a
// tab from the extension, the page tries window.open. The copy comes before
// the tab, while the click still allows writing to the clipboard, and gives up
// after 2 s so a write that never settles can't leave the button dead.
let isOpening = false;
export async function openProblemReport(
    context?: ReportContext,
    isFirefox: boolean = import.meta.env.FIREFOX === true,
): Promise<void> {
    if (isOpening) return;
    isOpening = true;
    try {
        const diagnostics = await collectDiagnosticsOrNote();
        const url = isFirefox
            ? pasteReportUrl(await copyToClipboardBestEffort(reportClipboardText(diagnostics, context)))
            : buildReportUrl(diagnostics, context);
        await openReportTab(url);
    } finally {
        isOpening = false;
    }
}

async function collectDiagnosticsOrNote(): Promise<string> {
    try {
        return await collectDiagnostics();
    } catch (error: unknown) {
        return `Diagnostics unavailable: ${messageOf(error)}`;
    }
}

async function openReportTab(url: string): Promise<void> {
    try {
        await browser.tabs.create({ url });
    } catch (error: unknown) {
        console.error("[report] Could not open the report tab:", error);
        window.open(url, "_blank", "noopener");
    }
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
