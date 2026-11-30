// Every host beyond the two 2.6.1 shipped with is an optional permission, asked
// for from the popup when the user turns on the feature that needs it. Chrome
// disables an extension on update until the user approves any new install-time
// host warning, so adding these as required hosts would switch the extension
// off for every existing user.
//
// wxt.config.ts imports this module while the config loads, outside Vite, so it
// must stay free of runtime imports (no `browser`, no `@/` alias): the browser
// APIs are passed in by the caller instead.

// Amazon sends a visitor from luna.amazon.com to their country's Luna site,
// by IP (a French one lands on luna.amazon.fr; confirmed Nov 2026). These are
// the sites that answered a foreign IP with that geo redirect (`?g=s`).
export const LUNA_REGIONAL_HOSTS = [
  "luna.amazon.fr", "luna.amazon.de", "luna.amazon.co.uk", "luna.amazon.it", "luna.amazon.es",
  "luna.amazon.ca", "luna.amazon.nl", "luna.amazon.com.be", "luna.amazon.pl", "luna.amazon.se",
] as const;

export type LunaRegionalHost = typeof LUNA_REGIONAL_HOSTS[number];

// Each regional Luna site is a group of its own, named by its host: a user
// only ever needs the one Amazon sends them to, so that's all they're asked
// for (from the popup, once a check has found it). No toggle requires one.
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
  // The account.microsoft.com redeem page embeds the actual redeem form as a
  // cross-origin iframe on this separate host — confirmed live.
  microsoft: ["https://account.microsoft.com/*", "https://www.microsoft.com/store/purchase/buynowui/*"],
  legacyGames: ["https://legacygames.com/*", "https://promo.legacygames.com/*"],
  // The background's store search (/graphql, see epicStoreSearch.ts). Chrome
  // grants it through epic.content.ts's static match, so only Firefox asks
  // for it (see MV2_ONLY_GROUPS).
  epicStore: ["https://store.epicgames.com/*"],
  // Epic's mobile store data (see epicMobileGiveaways.ts).
  epicMobile: ["https://egs-platform-service.store.epicgames.com/*"],
  ...LUNA_REGIONAL_ORIGINS,
};

export const OPTIONAL_ORIGINS: readonly string[] = [...new Set(Object.values(ACCESS_GROUP_ORIGINS).flat())];

// Declared optional for Firefox (MV2) only. Chrome counts a static
// content-script match as a granted host, but contains() stops counting it
// once the same origin is also declared optional (confirmed live, Nov 2026),
// so there the group is granted by its content script and never requested.
const MV2_ONLY_GROUPS: readonly AccessGroup[] = ["epicStore"];
const MV2_ONLY_ORIGINS: ReadonlySet<string> = new Set(MV2_ONLY_GROUPS.flatMap((group) => ACCESS_GROUP_ORIGINS[group]));

// Storage toggle -> the groups it can't work without. A store-linked Prime
// Gaming toggle also needs that store's group: its code is redeemed by our
// content script on the store's own page (GOG's by gog.content.ts), and
// claiming without it would reveal the code and then lose it on an un-scripted
// page. Epic and Amazon Games App offers are redeemed with no script of ours.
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

// The single rule everywhere (background and popup): a feature is effective
// only when its flag is on AND this holds. The flag alone is never enough —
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

// The sites behind requestOrigins, as the popup names them ("store.epicgames.com").
export function accessHosts(toggle: AccessToggle): string[] {
  return requestOrigins(toggle).map((origin) => origin.replace(/^[a-z]+:\/\//, "").split("/")[0]);
}

// Every group some Prime Gaming toggle needs (Amazon's own hosts plus each
// store a Prime code is redeemed on).
const PRIME_GAMING_GROUPS: readonly AccessGroup[] = [...new Set(
    Object.values(TOGGLE_ACCESS_GROUPS)
        .filter((groups) => (groups as readonly AccessGroup[]).includes("primeGaming"))
        .flat()
)];

// What turning a toggle on asks for. Any Prime Gaming toggle asks for every
// Prime Gaming store at once, so enabling it is one prompt rather than one per
// store option. What each toggle *needs* stays per store (hasAccessFor), so a
// site removed later in the browser's settings switches off only the options
// that depend on it.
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

// What became of turning a toggle on (or off), for the popup to explain a
// failure: "failed" is a request the browser refused to make at all, e.g.
// Chrome asked for an origin the manifest doesn't declare; "notReady", a
// click before the popup knew what is granted.
export type AccessRequestOutcome = "off" | "granted" | "denied" | "failed" | "notReady";

// The one request the popup may not live to see answered — see
// toggleWithAccess and toggleToCompleteAfterGrant.
export type PendingAccessRequest = { toggle: AccessToggle; requestedAt: string };
export const PENDING_ACCESS_REQUEST_KEY = "pendingAccessRequest";
// A grant this long after the request is no longer taken as its answer: a
// prompt is answered within moments, and an older request is more likely one
// denied while the popup was closing, which a grant made some other way (e.g.
// Firefox's add-on settings) must not revive.
export const PENDING_ACCESS_REQUEST_TTL_MS = 2 * 60 * 1000;

// Toggles switched on together with another once its access is granted —
// the wheel needs IndieGala's hosts anyway, and most users would never find
// and enable it on their own. The popup's IndieGala handler does the same.
export const TOGGLES_ENABLED_WITH: Partial<Record<AccessToggle, readonly AccessToggle[]>> = {
  indieGalaCheck: ["indieGalaWheelCheck"],
};

// Must be called synchronously, first thing, from the checkbox's change
// handler: Firefox only prompts for a request made inside the user gesture,
// i.e. before anything awaits. The flag is set only once access is granted:
// set ahead of the answer, a denied request would leave it on, and it would
// silently take effect the next time the same hosts are granted for another
// feature. Firefox may close the popup when its prompt appears, so the
// promise can go unanswered — the request is remembered for the background to
// finish (see toggleToCompleteAfterGrant). Turning a toggle off only clears
// its flag: groups are shared (GOG and GOG-linked Prime offers), so removing
// one could break another feature. Groups already granted need no request:
// one Chrome grants through a content script (MV2_ONLY_GROUPS) isn't
// declared optional there, and requesting it would throw. So with `granted`
// not read yet (null), turning one on does nothing: the switch stays as it
// shows, and the user clicks again a moment later.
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

// For the background's permissions.onAdded: the toggle whose remembered
// request this grant answered, if its hosts are now all granted. A newer
// request replaces the remembered one, so a denied request can't be revived
// by a later grant made for a different toggle.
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

// For WXT's build:manifestGenerated hook. WXT adds each runtime content
// script's matches to host_permissions; those and every group origin come out,
// and the group origins are declared optional instead (on MV3, all but
// MV2_ONLY_GROUPS'). The hook runs before
// WXT converts the manifest to MV2, a step that drops optional_host_permissions,
// so MV2 (Firefox) gets them in optional_permissions directly.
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
