import type { Browser } from "wxt/browser";
// Relative: wxt.config.ts imports this module outside Vite, so no `@/` alias and no `browser`.
import { ACCESS_GROUP_ORIGINS, type AccessGroup, LUNA_REGIONAL_HOSTS } from "./optionalAccess.ts";

// Runtime registration: a static manifest entry's matches count as install-time host permissions.
// defineContentScript and the background's registration both read from here, so they can't drift.

type RegisteredContentScript = Browser.scripting.RegisteredContentScript;

export type RuntimeScriptId = "gog" | "indiegala" | "indiegalaWheel" | "primegaming" | "microsoft" | "legacygames" | "epicSignIn" | "meta";

export type RuntimeContentScript = {
  group: AccessGroup;
  matches: string[];
  // Pages added to the script while another, optional group is granted too.
  extraMatches?: readonly { group: AccessGroup; matches: string[] }[];
  runAt: Browser.extensionTypes.RunAt;
  allFrames: boolean;
};

// Keyed by entrypoint name (<id>.content.ts), which is also the bundle's name.
export const RUNTIME_CONTENT_SCRIPTS: Readonly<Record<RuntimeScriptId, RuntimeContentScript>> = {
  gog: { group: "gog", matches: ["https://www.gog.com/*"], runAt: "document_idle", allFrames: false },
  indiegala: { group: "indieGala", matches: ["https://freebies.indiegala.com/*"], runAt: "document_idle", allFrames: false },
  indiegalaWheel: { group: "indieGala", matches: ["https://www.indiegala.com/*"], runAt: "document_idle", allFrames: false },
  meta: { group: "meta", matches: ["https://www.meta.com/*"], runAt: "document_idle", allFrames: false },
  // gaming.amazon.com/home redirects to luna.amazon.com/claims/home, which renders the offers, so
  // both hosts must match.
  primegaming: {
    group: "primeGaming",
    matches: ["https://gaming.amazon.com/*", "https://luna.amazon.com/*"],
    // Where both redirect a visitor from a country with its own Luna site,
    // each added once the user has granted it.
    extraMatches: LUNA_REGIONAL_HOSTS.map((host) => ({ group: host, matches: [...ACCESS_GROUP_ORIGINS[host]] })),
    runAt: "document_idle",
    allFrames: false,
  },
  // The redeem form lives in a cross-origin iframe on www.microsoft.com inside
  // the account.microsoft.com page, hence allFrames.
  microsoft: {
    group: "microsoft",
    matches: ["https://account.microsoft.com/billing/redeem*", "https://www.microsoft.com/store/purchase/buynowui/*"],
    runAt: "document_idle",
    allFrames: true,
  },
  // A submission lands on legacygames.com/amazon-luna-x-legacy-games-{game}/, an error back on the
  // promo page: hence both patterns.
  legacygames: {
    group: "legacyGames",
    matches: ["https://promo.legacygames.com/*", "https://legacygames.com/amazon-luna-x-legacy-games-*"],
    runAt: "document_idle",
    allFrames: false,
  },
  // Not document_idle: Epic's logout page moves on by itself, and its sign-in page renders long after this.
  epicSignIn: { group: "epicSignIn", matches: ["https://www.epicgames.com/id/*"], runAt: "document_end", allFrames: false },
};

const RUNTIME_SCRIPT_IDS = Object.keys(RUNTIME_CONTENT_SCRIPTS) as RuntimeScriptId[];

function allMatches(id: RuntimeScriptId): string[] {
  const { matches, extraMatches = [] } = RUNTIME_CONTENT_SCRIPTS[id];
  return [...matches, ...extraMatches.flatMap((extra) => extra.matches)];
}

function grantedMatches(id: RuntimeScriptId, granted: ReadonlySet<AccessGroup>): string[] {
  const { matches, extraMatches = [] } = RUNTIME_CONTENT_SCRIPTS[id];
  return [...matches, ...extraMatches.filter((extra) => granted.has(extra.group)).flatMap((extra) => extra.matches)];
}

export const RUNTIME_CONTENT_SCRIPT_MATCHES: readonly string[] = RUNTIME_SCRIPT_IDS.flatMap(allMatches);

// The patterns here have a fixed scheme and host, and "*" only in the path.
function matchesPattern(url: string, pattern: string): boolean {
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
    return new RegExp(`^${escaped}$`).test(url);
}

// Never the sign-in script: this finds the script a claim message goes to, and that one takes none.
export function runtimeScriptForUrl(url: string | undefined): RuntimeScriptId | null {
    if (!url) return null;
    return RUNTIME_SCRIPT_IDS.find((id) => id !== "epicSignIn" && allMatches(id).some((pattern) => matchesPattern(url, pattern))) ?? null;
}

export type RuntimeContentScriptOptions = {
  matches: string[];
  runAt: Browser.extensionTypes.RunAt;
  allFrames: boolean;
  registration: "runtime";
};

// Destructure these in defineContentScript, don't spread them: WXT's build-time option reader
// crashes on a spread element.
export function runtimeContentScriptOptions(id: RuntimeScriptId): RuntimeContentScriptOptions {
  const { runAt, allFrames } = RUNTIME_CONTENT_SCRIPTS[id];
  return { matches: allMatches(id), runAt, allFrames, registration: "runtime" };
}

// persistAcrossSessions: false because Firefox before 128 rejects true; the
// background re-syncs on every start, which covers browser restarts.
export function contentScriptRegistration(
    id: RuntimeScriptId,
    granted: ReadonlySet<AccessGroup> = new Set()
): RegisteredContentScript {
  const { runAt, allFrames } = RUNTIME_CONTENT_SCRIPTS[id];
  const matches = grantedMatches(id, granted);
  return { id, js: [`content-scripts/${id}.js`], matches, runAt, allFrames, persistAcrossSessions: false };
}

// Browsers echo registrations back with their defaults filled in (and may
// report js paths with a leading slash), so compare only what we set.
function registrationKey(script: RegisteredContentScript): string {
  return JSON.stringify({
    js: (script.js ?? []).map((path) => path.replace(/^\//, "")),
    matches: [...(script.matches ?? [])].sort(),
    runAt: script.runAt ?? "document_idle",
    allFrames: script.allFrames ?? false,
  });
}

export type ContentScriptSyncPlan = {
  unregister: RuntimeScriptId[];
  register: RegisteredContentScript[];
};

// Only our own ids are touched. A changed registration is unregistered and registered again.
export function planContentScriptSync(
    granted: ReadonlySet<AccessGroup>,
    registered: readonly RegisteredContentScript[]
): ContentScriptSyncPlan {
  const registeredById = new Map(registered.map((script) => [script.id, script]));
  const unregister: RuntimeScriptId[] = [];
  const register: RegisteredContentScript[] = [];

  for (const id of RUNTIME_SCRIPT_IDS) {
    const current = registeredById.get(id);
    const desired = granted.has(RUNTIME_CONTENT_SCRIPTS[id].group) ? contentScriptRegistration(id, granted) : null;
    const isUpToDate = current && desired && registrationKey(current) === registrationKey(desired);
    if (isUpToDate) continue;
    if (current) unregister.push(id);
    if (desired) register.push(desired);
  }
  return { unregister, register };
}

export type ScriptingApi = {
  getRegisteredContentScripts(): Promise<RegisteredContentScript[]>;
  registerContentScripts(scripts: RegisteredContentScript[]): Promise<void>;
  unregisterContentScripts(filter: { ids: string[] }): Promise<void>;
};

// Unregisters first so a changed script's id is free to register again.
export async function syncRuntimeContentScripts(
    scripting: ScriptingApi,
    granted: ReadonlySet<AccessGroup>
): Promise<void> {
  const plan = planContentScriptSync(granted, await scripting.getRegisteredContentScripts());
  if (plan.unregister.length > 0) await scripting.unregisterContentScripts({ ids: plan.unregister });
  if (plan.register.length > 0) await scripting.registerContentScripts(plan.register);
}
