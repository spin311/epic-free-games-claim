import { FreeGame } from "@/entrypoints/types/freeGame.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { appendRedeemParams } from "@/entrypoints/utils/redeemCode.ts";
import { assertStoreOk, StoreChangedError } from "@/entrypoints/utils/network.ts";
import type { LoginState } from "@/entrypoints/utils/loginState.ts";

// GOG's store client calls these two for its giveaway button: the status
// (whether this account has claimed it) and the claim itself.
export const GOG_HOME_URL = "https://www.gog.com/";
export const GOG_STATUS_URL = "https://www.gog.com/giveaway/status";
export const GOG_CLAIM_URL = "https://www.gog.com/giveaway/claim";
// Pinned to English for gog.content.ts, which finds the form's buttons by
// label. Confirmed live (Nov 2026): a bare /redeem follows the gog_lc
// cookie (fr-FR, zh-Hans, pt-BR, ...), /en/redeem serves en-US whatever it
// says and leaves the cookie alone.
export const GOG_REDEEM_URL = "https://www.gog.com/en/redeem";
// Confirmed live: same-origin, answers {"owned": number[]} for the signed-in
// account — the one positive signal that a redeem actually landed.
export const GOG_OWNED_GAMES_URL = "https://www.gog.com/user/data/games";

// The extCode handoff (appended here, read back out by gog.content.ts) is
// shared with microsoft.content.ts's redeem flow — see redeemCode.ts.
export { extractRedeemCodeParam } from "@/entrypoints/utils/redeemCode.ts";

export function buildRedeemUrl(code: string, title?: string): string {
    return appendRedeemParams(GOG_REDEEM_URL, code, title);
}

const FALLBACK_IMAGE = "/icon/128.png";

// Confirmed live (Nov 30 2026, the Dead Age 2 giveaway): the server-rendered
// homepage embeds its section data as JSON. A page-config entry lists the
// sections; the GIVEAWAY_SECTION one points at an entry holding the product.
// GOG's sections API serves the same data, but only to www.gog.com (CORS),
// and its host is outside the extension's GOG access.
export const GOG_HOMEPAGE_URL = "https://www.gog.com/en/";
const STORE_STATE_PATTERN = /<script id="gogcom-store-state" type="application\/json">([\s\S]*?)<\/script>/;
const GIVEAWAY_SECTION_TYPE = "GIVEAWAY_SECTION";

export type GiveawayLookup = {
    // Callers must interpret this themselves: from the background service worker
    // a 401 is ambiguous (the session cookie may simply not have been attached),
    // while from a gog.com page it definitively means "signed out".
    unauthorized: boolean;
    // The running giveaway, from the public homepage: known even signed out.
    game: FreeGame | null;
    // This account already has it. False when signed out (unknown).
    isClaimed: boolean;
};

export type ClaimOutcome = "claimed" | "already-claimed" | "unauthorized" | "failed";

function asRecord(value: unknown): Record<string, unknown> | null {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    return value as Record<string, unknown>;
}

function readString(source: Record<string, unknown>, keys: string[]): string {
    for (const key of keys) {
        const value = source[key];
        if (typeof value === "string" && value.trim()) return value.trim();
    }
    return "";
}

// "knytt_classic" -> "Knytt Classic". Only used when the product has a slug
// but no title, so the popup still shows something a human recognises.
export function titleFromSlug(slug: string): string {
    return slug
        .split(/[_-]+/)
        .filter(Boolean)
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(" ");
}

function entryBody(entry: unknown): Record<string, unknown> | null {
    return asRecord(asRecord(entry)?.body);
}

// A store-state key's path, without its query string.
function keyPath(key: string): string {
    return key.split("?")[0];
}

// The page config: the entry keyed by the page itself (".../v1/pages/<page>"),
// whose body lists the sections. Null when there's none at all: the page no
// longer looks the way this expects.
function findPageSections(state: Record<string, unknown>): Record<string, unknown>[] | null {
    for (const [key, entry] of Object.entries(state)) {
        if (!/\/v1\/pages\/[^/]+$/.test(keyPath(key))) continue;
        const sections = entryBody(entry)?.sections;
        if (Array.isArray(sections)) {
            return sections.map(asRecord).filter((s): s is Record<string, unknown> => s !== null);
        }
    }
    return null;
}

function findSectionProperties(state: Record<string, unknown>, sectionId: string): Record<string, unknown> | null {
    const key = Object.keys(state).find((k) => keyPath(k).endsWith(`/sections/${sectionId}`));
    return key ? asRecord(entryBody(state[key])?.properties) : null;
}

function toIsoDate(value: string): string | undefined {
    const time = Date.parse(value);
    return Number.isNaN(time) ? undefined : new Date(time).toISOString();
}

// The running giveaway, or null when there is none (no giveaway section, no
// product in it, or past its end). Throws StoreChangedError when the page
// doesn't carry the store state this reads, or lists a giveaway section
// whose data it doesn't embed.
export function parseGiveawayFromHomepage(html: string, now: Date = new Date()): FreeGame | null {
    const match = STORE_STATE_PATTERN.exec(html);
    if (!match) throw new StoreChangedError("GOG's homepage has no store state");
    const state = asRecord(JSON.parse(match[1]));
    const sections = state ? findPageSections(state) : null;
    if (!state || !sections) throw new StoreChangedError("GOG's homepage lists no page sections");

    const sectionId = sections.find((s) => s.sectionType === GIVEAWAY_SECTION_TYPE)?.sectionId;
    if (typeof sectionId !== "string") return null;
    // Listed but not embedded: the page changed, and reading that as "no
    // giveaway" would silently bring back #50.
    const properties = findSectionProperties(state, sectionId);
    if (!properties) throw new StoreChangedError("GOG's homepage lists a giveaway section without its data");
    // Not observed between giveaways, so read as none rather than an error.
    const product = asRecord(properties.product);
    if (!product) return null;

    const endDate = toIsoDate(readString(properties, ["endDate"]));
    if (endDate && Date.parse(endDate) <= now.getTime()) return null;

    const slug = readString(product, ["slug"]);
    const title = readString(product, ["title"]) || titleFromSlug(slug);
    if (!title) return null;

    return {
        title,
        platform: Platforms.GOG,
        link: slug ? `https://www.gog.com/en/game/${slug}` : GOG_HOME_URL,
        img: readString(product, ["coverHorizontal", "image"]) || FALLBACK_IMAGE,
        ...(endDate ? { endDate } : {}),
    };
}

function parseJsonBody(body: string): unknown {
    const trimmed = body.trim();
    if (!trimmed) return {};
    return JSON.parse(trimmed);
}

const JSON_REQUEST: RequestInit = { credentials: "include", headers: { Accept: "application/json" } };

// The running giveaway (from the homepage) and whether this account has it
// (from /giveaway/status, which says nothing else: confirmed live, Nov 2026,
// signed in it answers {"isClaimed":false}). Throws on transport/server
// failures so the background can fall back to a real gog.com tab; a 401/403
// is reported rather than thrown because it is an expected, actionable state.
// Confirmed live: the status 404s while no giveaway is running.
export async function fetchGiveaway(fetchImpl: typeof fetch = fetch): Promise<GiveawayLookup> {
    const home = assertStoreOk(await fetchImpl(GOG_HOMEPAGE_URL, { credentials: "include" }), "GOG's homepage");
    const game = parseGiveawayFromHomepage(await home.text());

    const status = await fetchImpl(GOG_STATUS_URL, JSON_REQUEST);
    if (status.status === 401 || status.status === 403) {
        return { unauthorized: true, game, isClaimed: false };
    }
    if (status.status === 404) {
        return { unauthorized: false, game, isClaimed: false };
    }
    assertStoreOk(status, "GOG's giveaway status");

    const isClaimed = asRecord(parseJsonBody(await status.text()))?.isClaimed === true;
    return { unauthorized: false, game: game ? { ...game, claimed: isClaimed } : null, isClaimed };
}

// Asked from a gog.com page, where the status answers 401 only when signed out
// (404 while no giveaway runs). Anything else tells nothing.
export async function readGogSession(fetchImpl: typeof fetch = fetch): Promise<LoginState> {
    try {
        const status = await fetchImpl(GOG_STATUS_URL, JSON_REQUEST);
        if (status.status === 401 || status.status === 403) return false;
        return status.ok || status.status === 404 ? true : null;
    } catch {
        return null;
    }
}

// Claims via GET: GOG answers POST with 403 (its CSRF guard rejects a token-less
// request before auth), while GET reaches the auth check and is the path a plain
// browser navigation to /giveaway/claim takes. Never throws — a failed claim must
// not abort the surrounding claim run.
export async function claimGiveaway(fetchImpl: typeof fetch = fetch): Promise<ClaimOutcome> {
    try {
        const response = await fetchImpl(GOG_CLAIM_URL, {
            method: "GET",
            credentials: "include",
            headers: { Accept: "application/json" },
        });

        if (response.status === 401 || response.status === 403) return "unauthorized";
        if (!response.ok) {
            console.error(`[gog] claim responded ${response.status}`);
            return "failed";
        }

        const body = parseJsonBody(await response.text());
        const record = asRecord(body);
        // A successful claim returns an empty object.
        if (!record || Object.keys(record).length === 0) return "claimed";

        const message = readString(record, ["message"]);
        if (/already\s+claimed/i.test(message)) return "already-claimed";

        console.warn(`[gog] unexpected claim response: ${message || JSON.stringify(record)}`);
        return "failed";
    } catch (error: unknown) {
        console.error("[gog] claim request failed:", error);
        return "failed";
    }
}

// Never throws: null means "couldn't tell" (signed out, transport error, or an
// unexpected payload), which callers must treat as unverified, not as owned.
export async function fetchOwnedGameIds(fetchImpl: typeof fetch = fetch): Promise<Set<number> | null> {
    try {
        const response = await fetchImpl(GOG_OWNED_GAMES_URL, {
            credentials: "include",
            headers: { Accept: "application/json" },
        });
        if (!response.ok) {
            console.warn(`[gog] owned-games lookup responded ${response.status}`);
            return null;
        }
        const owned = asRecord(parseJsonBody(await response.text()))?.owned;
        if (!Array.isArray(owned)) return null;
        return new Set(owned.filter((id): id is number => typeof id === "number"));
    } catch (error: unknown) {
        console.warn("[gog] owned-games lookup failed:", error);
        return null;
    }
}

// Confirmed live (redeem bundle + rendered page): GOG's success step renders
// a .success-message header ("Code redeemed successfully!"). Matched by
// markup rather than text so it works whatever the account's UI language.
export function hasRedeemSuccessScreen(root: Document | HTMLElement): boolean {
    return root.querySelector(".success-message") !== null;
}

// Confirmed live: neither the "Continue" button vanishing nor the URL change
// means anything was redeemed — both happen on the way to a second "Redeem"
// step. So success needs a positive signal: GOG's own success screen, or the
// library gaining a product it didn't have before (a fallback for a success
// screen we fail to recognise). The library alone isn't enough: GOG redeems
// asynchronously and warns it "might take a little longer to appear".
export async function waitForRedeemConfirmation(
    before: ReadonlySet<number> | null,
    fetchOwned: () => Promise<Set<number> | null>,
    isSuccessShown: () => boolean,
    waitFn: (ms: number) => Promise<void>,
    timeoutMs = 15000,
    pollIntervalMs = 1500
): Promise<boolean> {
    const maxAttempts = Math.max(1, Math.ceil(timeoutMs / pollIntervalMs));
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (isSuccessShown()) return true;
        // No baseline means a diff can't tell new from already-owned.
        if (before) {
            const owned = await fetchOwned();
            if (owned && [...owned].some((id) => !before.has(id))) return true;
        }
        if (attempt < maxAttempts - 1) await waitFn(pollIntervalMs);
    }
    return false;
}
