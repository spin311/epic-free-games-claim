import type { Browser } from "wxt/browser";
// Relative import: wxt.config.ts loads this module outside Vite, so no `@/` alias or `browser`.
import { ACCESS_GROUP_ORIGINS, type AccessGroup, LUNA_REGIONAL_HOSTS } from "./optionalAccess.ts";

// Content scripts for optional hosts use `registration: "runtime"` because a static entry's matches
// count as install-time host permissions. The background registers each while its group is granted.

type RegisteredContentScript = Browser.scripting.RegisteredContentScript;

export type RuntimeScriptId = "gog" | "indiegala" | "indiegalaWheel" | "primegaming" | "microsoft" | "legacygames";

export type RuntimeContentScript = {
  group: AccessGroup;
  matches: string[];
  extraMatches?: readonly { group: AccessGroup; matches: string[] }[];
  runAt: Browser.extensionTypes.RunAt;
  allFrames: boolean;
};

export const RUNTIME_CONTENT_SCRIPTS: Readonly<Record<RuntimeScriptId, RuntimeContentScript>> = {
  gog: { group: "gog", matches: ["https://www.gog.com/*"], runAt: "document_idle", allFrames: false },
  indiegala: { group: "indieGala", matches: ["https://freebies.indiegala.com/*"], runAt: "document_idle", allFrames: false },
  indiegalaWheel: { group: "indieGala", matches: ["https://www.indiegala.com/*"], runAt: "document_idle", allFrames: false },
  // gaming.amazon.com/home redirects to luna.amazon.com/claims/home, which renders the offers, so
  // both hosts must be matched.
  primegaming: {
    group: "primeGaming",
    matches: ["https://gaming.amazon.com/*", "https://luna.amazon.com/*"],
    // Luna sites a visitor from another country is redirected to, each added once granted.
    extraMatches: LUNA_REGIONAL_HOSTS.map((host) => ({ group: host, matches: [...ACCESS_GROUP_ORIGINS[host]] })),
    runAt: "document_idle",
    allFrames: false,
  },
  // The redeem form is a cross-origin iframe on www.microsoft.com, hence allFrames.
  microsoft: {
    group: "microsoft",
    matches: ["https://account.microsoft.com/billing/redeem*", "https://www.microsoft.com/store/purchase/buynowui/*"],
    runAt: "document_idle",
    allFrames: true,
  },
  // A submission lands on legacygames.com/amazon-luna-x-legacy-games-{game}/, an error back on the
  // promo page.
  legacygames: {
    group: "legacyGames",
    matches: ["https://promo.legacygames.com/*", "https://legacygames.com/amazon-luna-x-legacy-games-*"],
    runAt: "document_idle",
    allFrames: false,
  },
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

export type RuntimeContentScriptOptions = {
  matches: string[];
  runAt: Browser.extensionTypes.RunAt;
  allFrames: boolean;
  registration: "runtime";
};

// Listed rather than spread: WXT's build-time option reader crashes on a spread element.
export function runtimeContentScriptOptions(id: RuntimeScriptId): RuntimeContentScriptOptions {
  const { runAt, allFrames } = RUNTIME_CONTENT_SCRIPTS[id];
  return { matches: allMatches(id), runAt, allFrames, registration: "runtime" };
}

// Firefox before 128 rejects persistAcrossSessions: true; the background re-syncs on every start.
export function contentScriptRegistration(
    id: RuntimeScriptId,
    granted: ReadonlySet<AccessGroup> = new Set()
): RegisteredContentScript {
  const { runAt, allFrames } = RUNTIME_CONTENT_SCRIPTS[id];
  const matches = grantedMatches(id, granted);
  return { id, js: [`content-scripts/${id}.js`], matches, runAt, allFrames, persistAcrossSessions: false };
}

// Browsers echo registrations with defaults filled in and may prefix js paths with a slash.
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

// Only our own ids are touched.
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
