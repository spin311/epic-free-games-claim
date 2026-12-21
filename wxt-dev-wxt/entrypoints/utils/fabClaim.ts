import { pickFreeOffer, readsAsFabListing, type FabLicenseSlug } from "./fabLicense";
import type { FabPageRequest, FabPageResponse } from "./fabPageRequest";

// "terms": the account hasn't accepted Fab's licence agreement, which Fab asks for before a first claim.
export type FabClaimOutcome = "claimed" | "owned" | "signed-out" | "not-free" | "failed" | "action" | "terms";

export interface FabAsset {
  uid: string;
  title: string;
  link: string;
}

export interface FabAssetResult extends FabAsset {
  outcome: FabClaimOutcome;
  step?: "states" | "listing" | "add" | "confirm";
  status?: number;
}

export interface FabClaimRun {
  signedIn: boolean | null;
  results: FabAssetResult[];
}

type Request = (request: FabPageRequest) => Promise<FabPageResponse>;
type Pause = (ms: number) => Promise<void>;

const FAB_CALL_SPACING_MS = 1000;
// Fab's library read can lag its add-to-library answer, so a confirm that doesn't say acquired is read once more.
const CONFIRM_WAITS_MS = [FAB_CALL_SPACING_MS, 3000];

function acquiredByUid(body: unknown): Map<string, boolean> | null {
  let items: unknown = body;
  if (!Array.isArray(items) && body && typeof body === "object") items = (body as { results?: unknown }).results;
  if (!Array.isArray(items)) return null;
  const acquired = new Map<string, boolean>();
  for (const item of items) {
    if (item && typeof item === "object" && typeof (item as { uid?: unknown }).uid === "string") {
      acquired.set((item as { uid: string }).uid.toLowerCase(), (item as { acquired?: unknown }).acquired === true);
    }
  }
  return acquired;
}

// A challenge or a 401 ends the asset's calls, and the run's, with an outcome of its own; anything else not 2xx is a failure.
function stoppedBy(response: FabPageResponse): "action" | "signed-out" | null {
  if (response.challenged) return "action";
  return response.status === 401 ? "signed-out" : null;
}

export async function claimFabAssets(
  assets: readonly FabAsset[],
  preferred: FabLicenseSlug,
  request: Request,
  pause: Pause,
): Promise<FabClaimRun> {
  if (assets.length === 0) return { signedIn: null, results: [] };

  const all = (outcome: FabClaimOutcome, extra: Partial<FabAssetResult> = {}): FabAssetResult[] =>
    assets.map((asset) => ({ ...asset, outcome, ...extra }));

  const first = await request({ kind: "states", uids: assets.map((asset) => asset.uid) });
  const firstStop = stoppedBy(first);
  if (firstStop) return { signedIn: firstStop === "signed-out" ? false : null, results: all(firstStop) };
  const owned = first.status === 200 ? acquiredByUid(first.body) : null;
  if (!owned) return { signedIn: null, results: all("failed", { step: "states", status: first.status }) };

  const toClaim = assets.filter((asset) => !owned.get(asset.uid.toLowerCase()));
  const held = toClaim.length > 0 ? await accountHold(request, pause) : null;
  if (held) {
    const results = assets.map((asset): FabAssetResult => ({ ...asset, outcome: toClaim.includes(asset) ? held : "owned" }));
    return { signedIn: held === "signed-out" ? false : held === "action" ? null : true, results };
  }

  const results: FabAssetResult[] = [];
  let halted: "action" | "signed-out" | null = null;
  for (const asset of assets) {
    if (owned.get(asset.uid.toLowerCase())) {
      results.push({ ...asset, outcome: "owned" });
      continue;
    }
    if (halted) {
      results.push({ ...asset, outcome: halted });
      continue;
    }
    const result = await claimOne(asset, preferred, request, pause);
    if (result.outcome === "signed-out" || result.outcome === "action") halted = result.outcome;
    results.push(result);
  }
  return { signedIn: results.some((result) => result.outcome === "signed-out") ? false : true, results };
}

// Fab's own "Add to library" shows its licence agreement first while `hasAcceptedBuyerTos` isn't "accepted", and an add
// sent without it answers 400. An answer without that field (Fab changed it, an outage) holds nothing back.
async function accountHold(request: Request, pause: Pause): Promise<"terms" | "action" | "signed-out" | null> {
  await pause(FAB_CALL_SPACING_MS);
  const account = await request({ kind: "account" });
  const stop = stoppedBy(account);
  if (stop) return stop;
  if (account.status !== 200 || !account.body || typeof account.body !== "object") return null;
  const terms = (account.body as { hasAcceptedBuyerTos?: unknown }).hasAcceptedBuyerTos;
  return typeof terms === "string" && terms !== "accepted" ? "terms" : null;
}

async function claimOne(asset: FabAsset, preferred: FabLicenseSlug, request: Request, pause: Pause): Promise<FabAssetResult> {
  const fail = (step: NonNullable<FabAssetResult["step"]>, response: FabPageResponse): FabAssetResult => {
    const stop = stoppedBy(response);
    return stop ? { ...asset, outcome: stop } : { ...asset, outcome: "failed", step, status: response.status };
  };

  await pause(FAB_CALL_SPACING_MS);
  const listing = await request({ kind: "listing", uid: asset.uid });
  if (listing.status !== 200) return fail("listing", listing);

  if (!readsAsFabListing(listing.body, asset.uid)) return { ...asset, outcome: "failed", step: "listing", status: listing.status };

  // The price is read from this fetch only: no zero, no POST.
  const offer = pickFreeOffer(listing.body, preferred);
  if (!offer) return { ...asset, outcome: "not-free" };

  await pause(FAB_CALL_SPACING_MS);
  const added = await request({ kind: "add", uid: asset.uid, offerId: offer.offerId });
  if (added.status < 200 || added.status > 299) return fail("add", added);

  for (const waitMs of CONFIRM_WAITS_MS) {
    await pause(waitMs);
    const confirm = await request({ kind: "states", uids: [asset.uid] });
    if (confirm.status !== 200) return fail("confirm", confirm);
    if (acquiredByUid(confirm.body)?.get(asset.uid.toLowerCase())) return { ...asset, outcome: "claimed" };
  }
  return { ...asset, outcome: "failed", step: "confirm", status: 200 };
}

// The agreement comes first: an asset owned from before would otherwise hide that the rest wait for the user.
export function fabClaimStage(results: readonly FabAssetResult[]): "ok" | "changed" | "action" | "terms" | null {
  if (results.some((result) => result.outcome === "terms")) return "terms";
  if (results.some((result) => result.outcome === "claimed" || result.outcome === "owned")) return "ok";
  if (results.some((result) => result.outcome === "action")) return "action";
  return fabChangedResult(results) ? "changed" : null;
}

// A failure Fab answered (not an outage or no answer at all): the claim path itself no longer works.
export function fabChangedResult(results: readonly FabAssetResult[]): FabAssetResult | undefined {
  const answeredWrong = (status: number) => status > 0 && status !== 407 && status !== 429 && status < 500;
  return results.find((result) => result.outcome === "failed" && answeredWrong(result.status ?? 0));
}
