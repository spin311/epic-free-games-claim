import { pickFreeOffer, readsAsFabListing, type FabLicenseSlug, type FabOffer } from "./fabLicense";
import type { FabPageRequest, FabPageResponse } from "./fabPageRequest";
import type { FabCheckoutEnd } from "./fabCheckout";

// "terms": the account hasn't accepted Fab's licence agreement, which Fab asks for before a first claim, and accepting it
// for the account didn't work. "changed" and "unfinished": the checkout of a -100% sale (fabCheckout.ts), with its note.
export type FabClaimOutcome = "claimed" | "owned" | "signed-out" | "not-free" | "failed" | "action" | "terms" | "changed" | "unfinished";

export interface FabAsset {
  uid: string;
  title: string;
  link: string;
}

export interface FabAssetResult extends FabAsset {
  outcome: FabClaimOutcome;
  step?: "states" | "listing" | "add" | "confirm" | "agreement" | "accept" | "account" | "checkout";
  status?: number;
  // The checkout's steps (fabCheckout.ts): Fab's and Epic's labels and seconds, never a price.
  note?: string;
}

export interface FabClaimRun {
  signedIn: boolean | null;
  results: FabAssetResult[];
  // This run accepted Fab's licence agreement for the account.
  acceptedAgreement?: boolean;
}

type Hold = "terms" | "action" | "signed-out";
interface AgreementAnswer {
  hold: Hold | null;
  step?: FabAssetResult["step"];
  status?: number;
}
type BeforeAdd = () => Promise<AgreementAnswer>;

type Request = (request: FabPageRequest) => Promise<FabPageResponse>;
type Pause = (ms: number) => Promise<void>;
// A -100% sale's checkout in the claim tab: the checkout's own end, Cloudflare's check on the listing's page
// ("action"), or Epic's sign-in page where the tab landed ("signed-out").
export type FabCheckoutAnswer = FabCheckoutEnd | { kind: "action" } | { kind: "signed-out" };
export type FabCheckout = (asset: FabAsset, offer: FabOffer) => Promise<FabCheckoutAnswer>;

const FAB_CALL_SPACING_MS = 1000;
// Fab's library read can lag its add-to-library answer, so a confirm that doesn't say acquired is read once more.
const CONFIRM_WAITS_MS = [FAB_CALL_SPACING_MS, 3000];
// After a checkout Fab still has to finalize the order with Epic before its library says acquired.
const ORDER_CONFIRM_WAITS_MS = [2000, 5000, 10_000];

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
  checkout: FabCheckout,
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
  const agreement = toClaim.length > 0 ? await readAgreement(request, pause) : null;
  if (agreement === "action" || agreement === "signed-out") {
    const results = assets.map((asset): FabAssetResult => ({ ...asset, outcome: toClaim.includes(asset) ? agreement : "owned" }));
    return { signedIn: agreement === "signed-out" ? false : null, results };
  }

  // Accepted once, right before the first add, so an account isn't signed up to it for an asset that turns out not free.
  let accepting: Promise<AgreementAnswer> | null = null;
  let acceptedAgreement = false;
  const beforeAdd: BeforeAdd = () => {
    if (agreement !== "needed") return Promise.resolve({ hold: null });
    accepting ??= acceptAgreement(request, pause).then((answer) => {
      acceptedAgreement = answer.hold === null;
      return answer;
    });
    return accepting;
  };

  const results: FabAssetResult[] = [];
  let halted: Hold | null = null;
  // An unsolved captcha would only come back on the next checkout, which would wait for it as long.
  let isCaptchaUnsolved = false;
  const checkoutUnlessCaptcha: FabCheckout = (asset, offer) => isCaptchaUnsolved
      ? Promise.resolve({ kind: "unfinished", note: "after an unsolved captcha" })
      : checkout(asset, offer).then((answer) => {
        isCaptchaUnsolved = answer.kind === "captcha";
        return answer;
      });
  for (const asset of assets) {
    if (owned.get(asset.uid.toLowerCase())) {
      results.push({ ...asset, outcome: "owned" });
      continue;
    }
    if (halted) {
      results.push({ ...asset, outcome: halted });
      continue;
    }
    const result = await claimOne(asset, preferred, { request, pause, beforeAdd, checkout: checkoutUnlessCaptcha });
    if (result.outcome === "signed-out" || result.outcome === "action" || result.outcome === "terms") halted = result.outcome;
    results.push(result);
  }
  const signedIn = results.some((result) => result.outcome === "signed-out") ? false : true;
  return acceptedAgreement ? { signedIn, results, acceptedAgreement } : { signedIn, results };
}

function agreementState(response: FabPageResponse): "accepted" | "needed" | null {
  if (response.status !== 200 || !response.body || typeof response.body !== "object") return null;
  const terms = (response.body as { hasAcceptedBuyerTos?: unknown }).hasAcceptedBuyerTos;
  if (typeof terms !== "string") return null;
  return terms === "accepted" ? "accepted" : "needed";
}

// Fab's own "Add to library" shows its licence agreement first while `hasAcceptedBuyerTos` isn't "accepted", and an add
// sent without it answers 400. An answer without that field (Fab changed it, an outage) holds nothing back.
async function readAgreement(request: Request, pause: Pause): Promise<"accepted" | "needed" | "action" | "signed-out" | null> {
  await pause(FAB_CALL_SPACING_MS);
  const account = await request({ kind: "account" });
  return stoppedBy(account) ?? agreementState(account);
}

// The calls Fab's agreement dialog makes once its box is ticked: the current version, then accepting it (its newsletter
// box is left out). The account is read again and decides, so an accept Fab ignored ends here, not in an add that
// answers 400.
async function acceptAgreement(request: Request, pause: Pause): Promise<AgreementAnswer> {
  await pause(FAB_CALL_SPACING_MS);
  const agreement = await request({ kind: "agreement" });
  const agreementStop = stoppedBy(agreement);
  if (agreementStop) return { hold: agreementStop };
  const version = agreement.status === 200 ? agreementVersion(agreement.body) : null;
  if (version === null) return { hold: "terms", step: "agreement", status: agreement.status };

  await pause(FAB_CALL_SPACING_MS);
  const accepted = await request({ kind: "acceptAgreement", version });
  const acceptStop = stoppedBy(accepted);
  if (acceptStop) return { hold: acceptStop };
  const isAcceptOk = accepted.status >= 200 && accepted.status <= 299;

  // Read whatever the accept answered: the call is unverified live, and a redirect reads as status 0.
  await pause(FAB_CALL_SPACING_MS);
  const account = await request({ kind: "account" });
  const accountStop = stoppedBy(account);
  if (accountStop) return { hold: accountStop };
  const state = agreementState(account);
  if (state === "accepted" || (state === null && isAcceptOk)) return { hold: null };
  return isAcceptOk ? { hold: "terms", step: "account", status: account.status } : { hold: "terms", step: "accept", status: accepted.status };
}

function agreementVersion(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const version = (body as { version?: unknown }).version;
  const text = typeof version === "number" && Number.isInteger(version) && version >= 0 ? String(version) : version;
  return typeof text === "string" && /^[0-9A-Za-z._-]{1,40}$/.test(text) ? text : null;
}

interface ClaimCalls {
  request: Request;
  pause: Pause;
  beforeAdd: BeforeAdd;
  checkout: FabCheckout;
}

async function claimOne(asset: FabAsset, preferred: FabLicenseSlug, calls: ClaimCalls): Promise<FabAssetResult> {
  const { request, pause, beforeAdd } = calls;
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

  const agreement = await beforeAdd();
  if (agreement.hold) return { ...asset, outcome: agreement.hold, step: agreement.step, status: agreement.status };
  if (!offer.isListedFree) return checkOut(asset, offer, calls);

  await pause(FAB_CALL_SPACING_MS);
  const added = await request({ kind: "add", uid: asset.uid, offerId: offer.offerId });
  if (added.status < 200 || added.status > 299) return fail("add", added);

  const confirmed = await confirmAcquired(asset, CONFIRM_WAITS_MS, calls);
  return confirmed ?? { ...asset, outcome: "failed", step: "confirm", status: 200 };
}

// Fab's own page sells a -100% sale through Epic's checkout, and its add-to-library answers 400 "Not free." for one.
// An order may have gone through whatever the checkout's end, so Fab's library decides, except where nothing was
// ordered.
async function checkOut(asset: FabAsset, offer: FabOffer, calls: ClaimCalls): Promise<FabAssetResult> {
  const end = await calls.checkout(asset, offer);
  if (end.kind === "action" || end.kind === "signed-out") return { ...asset, outcome: end.kind };
  const checkoutResult = (outcome: FabClaimOutcome): FabAssetResult => ({ ...asset, outcome, step: "checkout", note: end.note });
  // Neither clicked the order.
  if (end.kind === "notFree") return checkoutResult("not-free");
  if (end.kind === "captured") return checkoutResult("unfinished");
  // A checkout that read as changed may have ordered first (a paid label after "Add to library"): the library decides.
  const confirmed = await confirmAcquired(asset, end.kind === "ordered" ? ORDER_CONFIRM_WAITS_MS : [FAB_CALL_SPACING_MS], calls);
  if (confirmed) return confirmed.outcome === "claimed" ? confirmed : { ...confirmed, note: end.note };
  if (end.kind === "changed") return checkoutResult("changed");
  // An order Fab's library doesn't show yet is tried again, when an owned asset's checkout is never opened.
  return end.kind === "ordered" ? { ...asset, outcome: "unfinished", step: "confirm", note: end.note } : checkoutResult("unfinished");
}

// "claimed", the stop or failure of a confirm call, or null while the library still doesn't say acquired.
async function confirmAcquired(asset: FabAsset, waitsMs: readonly number[], calls: ClaimCalls): Promise<FabAssetResult | null> {
  for (const waitMs of waitsMs) {
    await calls.pause(waitMs);
    const confirm = await calls.request({ kind: "states", uids: [asset.uid] });
    if (confirm.status !== 200) {
      const stop = stoppedBy(confirm);
      return stop ? { ...asset, outcome: stop } : { ...asset, outcome: "failed", step: "confirm", status: confirm.status };
    }
    if (acquiredByUid(confirm.body)?.get(asset.uid.toLowerCase())) return { ...asset, outcome: "claimed" };
  }
  return null;
}

export type FabClaimStage = "ok" | "changed" | "action" | "terms" | "notFree" | "unfinished";

// The agreement comes first: an asset owned from before would otherwise hide that the rest wait for the user.
export function fabClaimStage(results: readonly FabAssetResult[]): FabClaimStage | null {
  if (results.some((result) => result.outcome === "terms")) return "terms";
  if (results.some((result) => result.outcome === "claimed" || result.outcome === "owned")) return "ok";
  if (results.some((result) => result.outcome === "action")) return "action";
  if (fabChangedResult(results)) return "changed";
  if (fabCheckoutResult(results, "not-free")) return "notFree";
  return fabCheckoutResult(results, "unfinished") ? "unfinished" : null;
}

// A failure Fab answered (not an outage or no answer at all), or a page or checkout that no longer reads as it did:
// the claim path itself no longer works.
export function fabChangedResult(results: readonly FabAssetResult[]): FabAssetResult | undefined {
  const answeredWrong = (status: number) => status > 0 && status !== 407 && status !== 429 && status < 500;
  return results.find((result) => result.outcome === "changed" || (result.outcome === "failed" && answeredWrong(result.status ?? 0)));
}

// A listing's price that ended its sale is no warning; Epic's checkout pricing what Fab listed as free is.
export function fabCheckoutResult(results: readonly FabAssetResult[], outcome: "not-free" | "unfinished"): FabAssetResult | undefined {
  return results.find((result) => result.outcome === outcome && (outcome === "unfinished" || result.step === "checkout"));
}
