import type { PendingReasonKey } from "@/entrypoints/utils/pendingRedemptions.ts";
import { FreeGame } from "@/entrypoints/types/freeGame.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { assertStoreOk, StoreChangedError } from "@/entrypoints/utils/network.ts";
import type { LoginState } from "@/entrypoints/utils/loginState.ts";
import { updateStorageItem } from "@/entrypoints/utils/storageQueue.ts";

// GOG's store client calls these two for its giveaway button: the status
// (whether this account has claimed it) and the claim itself.
export const GOG_HOME_URL = "https://www.gog.com/";
export const GOG_GAMES_KEY = "gogGames";
export const GOG_STATUS_URL = "https://www.gog.com/giveaway/status";
export const GOG_CLAIM_URL = "https://www.gog.com/giveaway/claim";
// English for gog.content.ts, which finds the form's buttons by label: a bare /redeem follows
// the gog_lc cookie, /en/redeem serves en-US and leaves the cookie alone.
export const GOG_REDEEM_URL = "https://www.gog.com/en/redeem";
// Same-origin; answers {"owned": number[]} for the signed-in account, the one positive
// signal that a redeem actually landed.
export const GOG_OWNED_GAMES_URL = "https://www.gog.com/user/data/games";

const FALLBACK_IMAGE = "/icon/128.png";

// The homepage embeds its section data as JSON, the giveaway's product included. GOG's
// sections API serves the same, but only to www.gog.com (CORS), from a host outside our access.
export const GOG_HOMEPAGE_URL = "https://www.gog.com/en/";
const STORE_STATE_PATTERN = /<script id="gogcom-store-state" type="application\/json">([\s\S]*?)<\/script>/;
const GIVEAWAY_SECTION_TYPE = "GIVEAWAY_SECTION";

export type GiveawayLookup = {
    // From the service worker a 401 is ambiguous (the session cookie may not have been
    // attached); from a gog.com page it means signed out.
    unauthorized: boolean;
    // The running giveaway, from the public homepage: known even signed out.
    game: FreeGame | null;
    // False when signed out, where it's unknown.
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

function keyPath(key: string): string {
    return key.split("?")[0];
}

// The entry keyed by the page itself (".../v1/pages/<page>") lists the sections. Null when
// there's none: the page changed.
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

export function parseGiveawayFromHomepage(html: string, now: Date = new Date()): FreeGame | null {
    const match = STORE_STATE_PATTERN.exec(html);
    if (!match) throw new StoreChangedError("GOG's homepage has no store state");
    const state = asRecord(JSON.parse(match[1]));
    const sections = state ? findPageSections(state) : null;
    if (!state || !sections) throw new StoreChangedError("GOG's homepage lists no page sections");

    const sectionId = sections.find((s) => s.sectionType === GIVEAWAY_SECTION_TYPE)?.sectionId;
    if (typeof sectionId !== "string") return null;
    // Listed but not embedded: the page changed, and reading that as "no giveaway" would
    // silently miss giveaways.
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

// /giveaway/status says only whether this account has the giveaway, and 404s while none runs.
// Throws on transport or server failures so the background can fall back to a gog.com tab.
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

// The game carries `claimed` only when the status answered 200. A 401 (the worker's request may lack the
// cookie) or a 404 tells nothing, so the listed giveaway keeps its mark, a confirmed claim's included. The
// title too, since a giveaway without a slug links to GOG's home page.
export function withKnownGogMark(game: FreeGame | null, listed: unknown): FreeGame | null {
    if (!game || game.claimed !== undefined || !Array.isArray(listed)) return game;
    const wasClaimed = listed.some((entry: FreeGame | null) =>
        entry?.link === game.link && entry.title === game.title && entry.claimed === true);
    return wasClaimed ? { ...game, claimed: true } : game;
}

// The giveaway the homepage lists, with its kept mark; none running clears the last one.
export async function storeGogGiveaway(game: FreeGame | null): Promise<FreeGame | null> {
    const stored = await updateStorageItem<FreeGame[]>(GOG_GAMES_KEY, (listed) => {
        const kept = withKnownGogMark(game, listed);
        return kept ? [kept] : [];
    });
    return stored?.[0] ?? null;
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

// GOG answers 409 for a giveaway the account already has, and a lost answer may hide a claim that went
// through: its own status settles both.
async function hasGiveaway(fetchImpl: typeof fetch): Promise<boolean> {
    try {
        const status = await fetchImpl(GOG_STATUS_URL, JSON_REQUEST);
        return status.ok && asRecord(parseJsonBody(await status.text()))?.isClaimed === true;
    } catch {
        return false;
    }
}

// Never throws: a failed claim must not abort the claim run.
export async function claimGiveaway(fetchImpl: typeof fetch = fetch): Promise<ClaimOutcome> {
    const outcome = await requestClaim(fetchImpl);
    return outcome === "failed" && await hasGiveaway(fetchImpl) ? "already-claimed" : outcome;
}

// GET: GOG's CSRF guard answers a token-less POST with 403 before auth.
async function requestClaim(fetchImpl: typeof fetch): Promise<ClaimOutcome> {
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
        if (response.status === 401 || response.status === 403) {
            console.info("[gog] owned-games lookup: signed out");
            return null;
        }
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

// GOG's success step renders a .success-message header; matched by markup, not text, so it
// works in any UI language.
export function hasRedeemSuccessScreen(root: Document | HTMLElement): boolean {
    return root.querySelector(".success-message") !== null;
}

// GOG's own words, in English because GOG_REDEEM_URL is pinned to /en/. Anything else it says gives no reason.
const REFUSALS: readonly [RegExp, PendingReasonKey][] = [
    [/already (been )?used/i, "pendingReasonGogUsed"],
    [/code (has )?expired/i, "pendingReasonGogExpired"],
    [/cannot be redeemed in your country/i, "pendingReasonGogRegion"],
];

export function readRedeemRefusal(root: Document | HTMLElement): PendingReasonKey | undefined {
    const text = [...root.querySelectorAll(".warning-message, form")].map((element) => element.textContent ?? "").join(" ");
    return REFUSALS.find(([words]) => words.test(text))?.[1];
}

// "Continue" vanishing or the URL changing proves nothing: both lead to a second "Redeem" step.
// The library is only a fallback to the success screen: GOG adds the game asynchronously.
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
