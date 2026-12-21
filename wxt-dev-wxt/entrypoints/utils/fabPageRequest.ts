export type FabPageRequest =
  | { kind: "blade" }
  | { kind: "account" }
  | { kind: "agreement" }
  | { kind: "acceptAgreement"; version: string }
  | { kind: "states"; uids: string[] }
  | { kind: "listing"; uid: string }
  | { kind: "add"; uid: string; offerId: string };

// status 0 means no answer: a refused input, a network error or a redirect that was not followed.
export interface FabPageResponse {
  status: number;
  body: unknown;
  challenged: boolean;
}

// Runs in fab.com's MAIN world, so the calls go out as the page's own (origin, cookies).
// It is serialised, so it must stay self-contained (no references to module scope).
export async function fabRequestInMainWorld(request: FabPageRequest): Promise<FabPageResponse> {
  const noAnswer = { status: 0, body: null, challenged: false };
  // A tab sent elsewhere (a sign-in page, a redirect) would send the calls with another site's origin and cookies.
  if (location.origin !== "https://www.fab.com") return noAnswer;
  const uidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const offerPattern = /^[0-9a-f]{32}$/i;
  const versionPattern = /^[0-9A-Za-z._-]{1,40}$/;

  let path: string;
  let init: RequestInit = { cache: "no-store" };
  if (request.kind === "blade") {
    path = "/i/blades/free_content_blade";
  } else if (request.kind === "account") {
    path = "/i/users/me";
  } else if (request.kind === "agreement") {
    path = "/i/eula/fab_eula";
  } else if (request.kind === "acceptAgreement") {
    if (!versionPattern.test(request.version)) return noAnswer;
    path = "/i/eula/fab_eula/accept";
    init = { method: "POST", body: new URLSearchParams({ version: request.version }), redirect: "manual" };
  } else if (request.kind === "states") {
    if (request.uids.length === 0 || !request.uids.every((uid) => uidPattern.test(uid))) return noAnswer;
    path = `/i/users/me/listings-states?${request.uids.map((uid) => `listing_ids=${uid}`).join("&")}`;
  } else if (request.kind === "listing") {
    if (!uidPattern.test(request.uid)) return noAnswer;
    path = `/i/listings/${request.uid}`;
  } else if (request.kind === "add") {
    if (!uidPattern.test(request.uid) || !offerPattern.test(request.offerId)) return noAnswer;
    path = `/i/listings/${request.uid}/add-to-library`;
    init = { method: "POST", body: new URLSearchParams({ offer_id: request.offerId }), redirect: "manual" };
  } else {
    return noAnswer;
  }

  const csrf = /(?:^|;\s*)fab_csrftoken=([^;]*)/.exec(document.cookie)?.[1];
  const headers: Record<string, string> = { accept: "application/json", "x-requested-with": "XMLHttpRequest" };
  if (csrf) headers["x-csrftoken"] = csrf;

  try {
    const response = await fetch(path, { ...init, credentials: "same-origin", headers, signal: AbortSignal.timeout(30_000) });
    if (response.type === "opaqueredirect") return noAnswer;
    const challenged = response.headers.get("cf-mitigated") === "challenge";
    let body: unknown = null;
    if ((response.headers.get("content-type") ?? "").includes("json")) {
      try {
        body = await response.json();
      } catch {
        body = null;
      }
    }
    // The account answer names the user, and the agreement's carries its whole text and the visitor's country: only
    // the one field the claim reads leaves the page.
    const isRecord = !!body && typeof body === "object" && !Array.isArray(body);
    if (request.kind === "account") {
      const terms = isRecord ? (body as { hasAcceptedBuyerTos?: unknown }).hasAcceptedBuyerTos : undefined;
      body = typeof terms === "string" ? { hasAcceptedBuyerTos: terms } : null;
    } else if (request.kind === "agreement") {
      const version = isRecord ? (body as { version?: unknown }).version : undefined;
      body = typeof version === "string" || typeof version === "number" ? { version } : null;
    } else if (request.kind === "acceptAgreement") {
      body = null;
    }
    return { status: response.status, body, challenged };
  } catch {
    return noAnswer;
  }
}

export function parseFabPageResponse(value: unknown): FabPageResponse {
  const noAnswer = { status: 0, body: null, challenged: false };
  if (!value || typeof value !== "object") return noAnswer;
  const { status, body, challenged } = value as { status?: unknown; body?: unknown; challenged?: unknown };
  if (typeof status !== "number" || !Number.isInteger(status)) return noAnswer;
  return { status, body: body ?? null, challenged: challenged === true };
}
