// Every host beyond the two shipped at install is an optional permission, requested from the popup
// when the feature is turned on. Chrome disables an extension on update until the user approves a
// new install-time host, so required hosts would switch it off for every existing user.
//
// wxt.config.ts imports this module outside Vite, so it must have no runtime imports (no
// `browser`, no `@/` alias): browser APIs are passed in.

// Amazon geo-redirects luna.amazon.com by IP. These sites answered a foreign IP with that
// redirect (`?g=s`).
export const LUNA_REGIONAL_HOSTS = [
  "luna.amazon.fr", "luna.amazon.de", "luna.amazon.co.uk", "luna.amazon.it", "luna.amazon.es",
  "luna.amazon.ca", "luna.amazon.nl", "luna.amazon.com.be", "luna.amazon.pl", "luna.amazon.se",
] as const;

export type LunaRegionalHost = typeof LUNA_REGIONAL_HOSTS[number];

// Each regional Luna site is its own group: a user needs only the one Amazon sends them to.
// No toggle requires one.
export type AccessGroup =
    | "gog" | "indieGala" | "primeGaming" | "microsoft" | "legacyGames" | "epicStore" | "epicMobile"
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
  // The account page embeds the redeem form as a cross-origin iframe on this host.
  microsoft: ["https://account.microsoft.com/*", "https://www.microsoft.com/store/purchase/buynowui/*"],
  legacyGames: ["https://legacygames.com/*", "https://promo.legacygames.com/*"],
  // The /graphql search. Chrome grants it via epic.content.ts's static match, so only Firefox asks.
  epicStore: ["https://store.epicgames.com/*"],
  epicMobile: ["https://egs-platform-service.store.epicgames.com/*"],
  ...LUNA_REGIONAL_ORIGINS,
};

export const OPTIONAL_ORIGINS: readonly string[] = [...new Set(Object.values(ACCESS_GROUP_ORIGINS).flat())];

// Firefox (MV2) only. In Chrome, permissions.contains stops counting a static content-script
// match once the same origin is also optional, so the content script grants it.
const MV2_ONLY_GROUPS: readonly AccessGroup[] = ["epicStore"];
const MV2_ONLY_ORIGINS: ReadonlySet<string> = new Set(MV2_ONLY_GROUPS.flatMap((group) => ACCESS_GROUP_ORIGINS[group]));

// A Prime toggle tied to a store also needs that store's group: our content script redeems the
// code on the store's page, and claiming without it would reveal the code and then lose it.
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
} as const satisfies Record<string, readonly AccessGroup[]>;

export type AccessToggle = keyof typeof TOGGLE_ACCESS_GROUPS;

// A feature is effective only when its flag is on AND this holds: an update keeps stored flags
// but grants no hosts.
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

// Any Prime Gaming toggle asks for every Prime store at once, so it is one prompt. What a toggle
// needs stays per store (hasAccessFor), so removing one site switches off only its options.
export function requestOrigins(toggle: AccessToggle): string[] {
  const groups: readonly AccessGroup[] = TOGGLE_ACCESS_GROUPS[toggle];
  return originsOf(groups.includes("primeGaming") ? PRIME_GAMING_GROUPS : groups);
}

type OriginPermissions = { origins?: string[] };

export type PermissionsApi = {
  contains(permissions: OriginPermissions): Promise<boolean>;
  request(permissions: OriginPermissions): Promise<boolean>;
};

// Read fresh: the user can revoke a host in the browser's settings at any time.
export async function readGrantedAccessGroups(
    permissions: Pick<PermissionsApi, "contains">
): Promise<Set<AccessGroup>> {
  const groups = Object.keys(ACCESS_GROUP_ORIGINS) as AccessGroup[];
  const verdicts = await Promise.all(
      groups.map((group) => permissions.contains({ origins: [...ACCESS_GROUP_ORIGINS[group]] }))
  );
  return new Set(groups.filter((_, index) => verdicts[index]));
}

// "failed": the browser refused to make the request (Chrome, undeclared origin). "notReady": a
// click before the granted set was read.
export type AccessRequestOutcome = "off" | "granted" | "denied" | "failed" | "notReady";

// The one request the popup may not live to see answered.
export type PendingAccessRequest = { toggle: AccessToggle; requestedAt: string };
export const PENDING_ACCESS_REQUEST_KEY = "pendingAccessRequest";
// A grant later than this is not the request's answer: a prompt is answered within moments, and a
// request denied while the popup closed must not be revived by a grant made another way.
export const PENDING_ACCESS_REQUEST_TTL_MS = 2 * 60 * 1000;

// The wheel needs IndieGala's hosts anyway, and users would rarely find it on their own.
export const TOGGLES_ENABLED_WITH: Partial<Record<AccessToggle, readonly AccessToggle[]>> = {
  indieGalaCheck: ["indieGalaWheelCheck"],
};

// Call synchronously from the change handler: Firefox prompts only inside the user gesture.
// The flag is set only after the grant, or a denied request would leave it on and it would take
// effect when the same hosts are granted for another feature. Firefox may close the popup at the
// prompt, so the request is remembered for the background to finish. Turning off only clears the
// flag: groups are shared, so removing one could break another feature. A group Chrome grants
// through a content script (MV2_ONLY_GROUPS) isn't declared optional there and requesting it
// throws; with `granted` still null, turning on does nothing.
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

// A newer request replaces the remembered one, so a denied request can't be revived by a grant
// made for another toggle.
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

// Runs before WXT converts the manifest to MV2, which drops optional_host_permissions, so MV2
// (Firefox) gets the origins in optional_permissions directly.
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
