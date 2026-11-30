import { browser } from "wxt/browser";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { getStorageItem } from "@/entrypoints/hooks/useStorage.ts";
import { activeProblem, healthKey, HealthProblem, PlatformHealth } from "@/entrypoints/utils/health.ts";
import { LOGIN_STATE_KEYS, LoginState } from "@/entrypoints/utils/loginState.ts";
import {
    AccessGroup,
    AccessToggle,
    hasAccessFor,
    PermissionsApi,
    readGrantedAccessGroups,
    TOGGLE_ACCESS_GROUPS,
} from "@/entrypoints/utils/optionalAccess.ts";

// A problem report is a GitHub issue the user opens and submits themselves:
// nothing leaves the browser until they do. The form
// (.github/ISSUE_TEMPLATE/problem-report.yml) takes the diagnostics below in
// its "diagnostics" field and the store in its "store" field.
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

// GitHub refuses a new-issue URL much past 8 KB, and one store message (an
// error's own text) could be long: each is cut, and so is the whole.
export const MAX_DETAIL_LENGTH = 300;
export const MAX_DIAGNOSTICS_LENGTH = 4000;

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
        url.searchParams.set("title", `[${context.platform}] ${PROBLEM_TITLES[context.problem]}`);
        url.searchParams.set("store", context.platform);
    }
    url.searchParams.set("diagnostics", truncate(diagnostics, MAX_DIAGNOSTICS_LENGTH));
    return url.href;
}

// One stage's record (list check or claim), for the maintainer: the active
// problem with its diagnostic (or a claim tab's explanation key), and when
// the store last worked.
export function describeHealth(health: PlatformHealth | null): string {
    if (!health || (!health.lastOkAt && !health.lastError)) return "no record";
    const lastOk = health.lastOkAt ? `last OK ${health.lastOkAt}` : "never OK";
    const problem = activeProblem(health);
    if (!problem) return `OK (last ${health.lastOkAt})`;
    const detail = truncate(problem.detailKey ?? problem.detail, MAX_DETAIL_LENGTH);
    return `${problem.problem} at ${problem.at}${detail ? `: ${detail}` : ""} (${lastOk})`;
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
    const header = state === "off" ? `${platform}: off` : `${platform}: ${state}, ${describeLogin(login)}`;
    return [header, `  check: ${describeHealth(check)}`, `  claim: ${describeHealth(claim)}`].join("\n");
}

// What a report needs to be acted on: version, browser, language, and each
// store's switch, login and last outcomes. No account names, game lists or
// codes.
export async function collectDiagnostics(
    permissions: Pick<PermissionsApi, "contains"> = browser.permissions
): Promise<string> {
    const granted = await readGrantedAccessGroups(permissions);
    const stores = await Promise.all(Object.values(Platforms).map((platform) => describeStore(platform, granted)));
    return [
        `Extension: ${browser.runtime.getManifest().version}`,
        `Browser: ${navigator.userAgent}`,
        `Language: ${browser.i18n.getUILanguage()}`,
        ...stores,
    ].join("\n");
}

// Opens the prefilled form in a new tab, once per click: a double click
// would otherwise open two forms. Never rejects: a report that can't gather
// everything still opens with what it has, and if the browser won't open a
// tab from the extension, the page tries window.open.
let isOpening = false;
export async function openProblemReport(context?: ReportContext): Promise<void> {
    if (isOpening) return;
    isOpening = true;
    try {
        let diagnostics: string;
        try {
            diagnostics = await collectDiagnostics();
        } catch (error: unknown) {
            diagnostics = `Diagnostics unavailable: ${messageOf(error)}`;
        }
        const url = buildReportUrl(diagnostics, context);
        try {
            await browser.tabs.create({ url });
        } catch (error: unknown) {
            console.error("[report] Could not open the report tab:", error);
            window.open(url, "_blank", "noopener");
        }
    } finally {
        isOpening = false;
    }
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
