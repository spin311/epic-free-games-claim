// Chrome disables an extension on update until the user approves a new install-time host, so every
// host beyond the two required ones is optional, asked for when the user turns its feature on.
//
// wxt.config.ts imports this module outside Vite while the config loads: no runtime imports (no
// `browser`, no `@/` alias), so the caller passes the browser APIs in.

// Amazon redirects luna.amazon.com to the visitor's country's Luna site by IP; these are the sites
// that answered a foreign IP with that geo redirect (`?g=s`).
export const LUNA_REGIONAL_HOSTS = [
  "luna.amazon.fr", "luna.amazon.de", "luna.amazon.co.uk", "luna.amazon.it", "luna.amazon.es",
  "luna.amazon.ca", "luna.amazon.nl", "luna.amazon.com.be", "luna.amazon.pl", "luna.amazon.se",
] as const;

export type LunaRegionalHost = typeof LUNA_REGIONAL_HOSTS[number];

// Each regional Luna site is a group of its own: a user needs only the one Amazon sends them to, so
// that's all they're asked for. No toggle requires one.
export type AccessGroup =
    | "gog" | "indieGala" | "primeGaming" | "microsoft" | "legacyGames" | "epicStore" | "epicMobile" | "epicSignIn" | "steamApi" | "fab" | "meta"
    | LunaRegionalHost;

export function isLunaRegionalHost(host: unknown): host is LunaRegionalHost {
  return typeof host === "string" && (LUNA_REGIONAL_HOSTS as readonly string[]).includes(host);
}

const LUNA_REGIONAL_ORIGINS = LUNA_REGIONAL_HOSTS.reduce(
    (origins, host) => ({ ...origins, [host]: [`https://${host}/*`] }),
    {} as Record<LunaRegionalHost, readonly string[]>
);

export const ACCESS_GROUP_ORIGINS: Readonly<Record<AccessGroup, readonly string[]>> = {
  gog: ["https://www.gog.com/*"],
  indieGala: ["https://freebies.indiegala.com/*", "https://www.indiegala.com/*"],
  primeGaming: ["https://gaming.amazon.com/*", "https://luna.amazon.com/*"],
  // account.microsoft.com's redeem page embeds the redeem form as a cross-origin iframe on this host.
  microsoft: ["https://account.microsoft.com/*", "https://www.microsoft.com/store/purchase/buynowui/*"],
  legacyGames: ["https://legacygames.com/*", "https://promo.legacygames.com/*"],
  // For the store search. Chrome grants it through epic.content.ts's static match, so only Firefox
  // asks for it.
  epicStore: ["https://store.epicgames.com/*"],
  epicMobile: ["https://egs-platform-service.store.epicgames.com/*"],
  // Epic's sign-in pages, for selecting the remembered account (epicAccountSelect.ts).
  epicSignIn: ["https://www.epicgames.com/id/*"],
  // Steam's GetItems, the only place Steam gives a game's AI disclosure to a script.
  steamApi: ["https://api.steampowered.com/*"],
  fab: ["https://www.fab.com/*"],
  meta: ["https://www.meta.com/*"],
  ...LUNA_REGIONAL_ORIGINS,
};

export const OPTIONAL_ORIGINS: readonly string[] = [...new Set(Object.values(ACCESS_GROUP_ORIGINS).flat())];

// Optional on Firefox (MV2) only: Chrome counts a static content-script match as a granted host, but
// contains() stops counting it once the same origin is also declared optional.
const MV2_ONLY_GROUPS: readonly AccessGroup[] = ["epicStore"];
const MV2_ONLY_ORIGINS: ReadonlySet<string> = new Set(MV2_ONLY_GROUPS.flatMap((group) => ACCESS_GROUP_ORIGINS[group]));

// A store-linked Prime Gaming toggle needs that store's group too: our content script redeems the
// code there, and a claim without it reveals the code and loses it. Epic and Amazon Games need none.
export const TOGGLE_ACCESS_GROUPS = {
  gogCheck: ["gog"],
  indieGalaCheck: ["indieGala"],
  indieGalaWheelCheck: ["indieGala"],
  primeGamingCheck: ["primeGaming"],
  primeGamingClaimEpic: ["primeGaming"],
  primeGamingClaimAmazonGames: ["primeGaming"],
  primeGamingClaimGog: ["primeGaming", "gog"],
  primeGamingClaimWindows: ["primeGaming", "microsoft"],
  primeGamingClaimLegacy: ["primeGaming", "legacyGames"],
  epicSalesCheck: ["epicStore"],
  epicAndroidCheck: ["epicMobile"],
  epicIosCheck: ["epicMobile"],
  epicAccountSelect: ["epicSignIn"],
  fabCheck: ["fab"],
  metaCheck: ["meta"],
  skipAiDisclosed: ["steamApi"],
} as const satisfies Record<string, readonly AccessGroup[]>;

export type AccessToggle = keyof typeof TOGGLE_ACCESS_GROUPS;

// A feature is effective only when its flag is on and this holds, in background and popup alike:
// an update keeps every stored flag but grants none of these hosts.
export function hasAccessFor(toggle: AccessToggle, granted: ReadonlySet<AccessGroup>): boolean {
  return TOGGLE_ACCESS_GROUPS[toggle].every((group) => granted.has(group));
}

function originsOf(groups: readonly AccessGroup[]): string[] {
  return [...new Set(groups.flatMap((group) => ACCESS_GROUP_ORIGINS[group]))];
}

export function accessOrigins(toggle: AccessToggle): string[] {
  return originsOf(TOGGLE_ACCESS_GROUPS[toggle]);
}

export function accessHosts(toggle: AccessToggle): string[] {
  return requestOrigins(toggle).map((origin) => origin.replace(/^[a-z]+:\/\//, "").split("/")[0]);
}

const PRIME_GAMING_GROUPS: readonly AccessGroup[] = [...new Set(
    Object.values(TOGGLE_ACCESS_GROUPS)
        .filter((groups) => (groups as readonly AccessGroup[]).includes("primeGaming"))
        .flat()
)];

// Any Prime Gaming toggle asks for every Prime Gaming store at once, one prompt instead of one per
// option; what each needs stays per store, so a site removed later switches off only its options.
export function requestOrigins(toggle: AccessToggle): string[] {
  const groups: readonly AccessGroup[] = TOGGLE_ACCESS_GROUPS[toggle];
  return originsOf(groups.includes("primeGaming") ? PRIME_GAMING_GROUPS : groups);
}

type OriginPermissions = { origins?: string[] };

export type PermissionsApi = {
  contains(permissions: OriginPermissions): Promise<boolean>;
  request(permissions: OriginPermissions): Promise<boolean>;
};

// Read fresh each time rather than cached: the user can revoke a host from the
// browser's own extension settings at any moment.
export async function readGrantedAccessGroups(
    permissions: Pick<PermissionsApi, "contains">
): Promise<Set<AccessGroup>> {
  const groups = Object.keys(ACCESS_GROUP_ORIGINS) as AccessGroup[];
  const verdicts = await Promise.all(
      groups.map((group) => permissions.contains({ origins: [...ACCESS_GROUP_ORIGINS[group]] }))
  );
  return new Set(groups.filter((_, index) => verdicts[index]));
}

// "failed": the browser refused to make the request at all (e.g. an origin the manifest doesn't
// declare); "notReady": a click before the popup knew what is granted.
export type AccessRequestOutcome = "off" | "granted" | "denied" | "failed" | "notReady";

// The one request the popup may not live to see answered: the background finishes it.
export type PendingAccessRequest = { toggle: AccessToggle; requestedAt: string };
export const PENDING_ACCESS_REQUEST_KEY = "pendingAccessRequest";
// A prompt is answered within moments; an older request is more likely one denied while the popup
// closed, which a grant made some other way (e.g. Firefox's add-on settings) must not revive.
export const PENDING_ACCESS_REQUEST_TTL_MS = 2 * 60 * 1000;

// The wheel needs IndieGala's hosts anyway, and most users would never find and turn it on themselves.
export const TOGGLES_ENABLED_WITH: Partial<Record<AccessToggle, readonly AccessToggle[]>> = {
  indieGalaCheck: ["indieGalaWheelCheck"],
};

// Call it synchronously, first thing, in the change handler: Firefox prompts only inside the gesture.
// The flag goes on only once granted: set early, a denied request would take effect when another
// feature gets the same hosts. Firefox may close the popup on its prompt, so the background finishes
// a remembered request. Turning off only clears the flag: groups are shared. Granted groups are never
// requested (Chrome throws for one a content script grants), so with `granted` unread (null) a click
// does nothing.
export function toggleWithAccess(
    toggle: AccessToggle,
    checked: boolean,
    setFlag: (value: boolean) => void,
    permissions: Pick<PermissionsApi, "request">,
    rememberRequest: (request: PendingAccessRequest | null) => void,
    granted: ReadonlySet<AccessGroup> | null = new Set()
): Promise<AccessRequestOutcome> {
  if (!checked) {
    setFlag(false);
    return Promise.resolve("off");
  }
  if (granted === null) return Promise.resolve("notReady");
  if (hasAccessFor(toggle, granted)) {
    setFlag(true);
    return Promise.resolve("granted");
  }

  let request: Promise<boolean>;
  try {
    request = permissions.request({ origins: requestOrigins(toggle) });
  } catch (e) {
    request = Promise.reject(e);
  }
  rememberRequest({ toggle, requestedAt: new Date().toISOString() });
  return request.then(
      (isGranted): AccessRequestOutcome => {
        if (isGranted) setFlag(true);
        rememberRequest(null);
        return isGranted ? "granted" : "denied";
      },
      (e): AccessRequestOutcome => {
        console.error(`Requesting host access for ${toggle} failed:`, e);
        rememberRequest(null);
        return "failed";
      }
  );
}

function isAccessToggle(value: unknown): value is AccessToggle {
  return typeof value === "string" && Object.hasOwn(TOGGLE_ACCESS_GROUPS, value);
}

// A newer request replaces the remembered one, so a later grant for a different toggle can't revive
// a denied request.
export function toggleToCompleteAfterGrant(
    pending: unknown,
    granted: ReadonlySet<AccessGroup>,
    now: Date,
    ttlMs = PENDING_ACCESS_REQUEST_TTL_MS
): AccessToggle | null {
  if (typeof pending !== "object" || pending === null) return null;
  const { toggle, requestedAt } = pending as Record<string, unknown>;
  if (!isAccessToggle(toggle) || typeof requestedAt !== "string") return null;
  const ageMs = now.getTime() - new Date(requestedAt).getTime();
  if (!(ageMs >= 0 && ageMs <= ttlMs)) return null;
  return hasAccessFor(toggle, granted) ? toggle : null;
}

type ManifestPermissions = {
  host_permissions?: string[];
  optional_host_permissions?: string[];
  optional_permissions?: string[];
};

// WXT adds runtime content scripts' matches to host_permissions, so they come out. This hook runs
// before WXT's MV2 conversion drops optional_host_permissions, so MV2 gets optional_permissions.
export function withOptionalHostAccess(
    manifest: Readonly<ManifestPermissions>,
    manifestVersion: 2 | 3,
    runtimeMatches: readonly string[]
): ManifestPermissions {
  const removed = new Set([...OPTIONAL_ORIGINS, ...runtimeMatches]);
  const hostPermissions = (manifest.host_permissions ?? []).filter((host) => !removed.has(host));
  const optionalKey = manifestVersion === 3 ? "optional_host_permissions" : "optional_permissions";
  const declared = manifestVersion === 3 ? OPTIONAL_ORIGINS.filter((origin) => !MV2_ONLY_ORIGINS.has(origin)) : OPTIONAL_ORIGINS;
  return {
    host_permissions: hostPermissions,
    [optionalKey]: [...new Set([...(manifest[optionalKey] ?? []), ...declared])],
  };
}
