import { FreeGame } from "@/entrypoints/types/freeGame.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { findButtonByText } from "@/entrypoints/utils/helpers.ts";
import type { AccessToggle } from "@/entrypoints/utils/optionalAccess.ts";

export const PRIME_GAMING_HOME_URL = "https://gaming.amazon.com/home";

// Internal offers claim through a <button data-a-target="FGWPOffer">; external ones use an <a>
// with the same attribute that leads to another store's redeem or link-account flow.
export function isInternalOfferCard(card: Element): boolean {
  return card.querySelector('button[data-a-target="FGWPOffer"]') !== null;
}

// Cards lazy-load images (src is blank until scrolled into view, the real URL is in a data-*
// attribute) and carry only relative URLs, which would break in the popup's origin.
function readOfferImage(card: Element, baseUrl: string): string {
  const img = card.querySelector('img.tw-image');
  const raw =
      img?.getAttribute('src')?.trim() ||
      img?.getAttribute('data-src')?.trim() ||
      img?.getAttribute('data-lazy')?.trim() ||
      '';
  return raw ? new URL(raw, baseUrl).toString() : '/icon/128.png';
}

export function parseOfferCard(card: Element, baseUrl: string): FreeGame | null {
  const title = card.querySelector('.item-card-details__body__primary')?.textContent?.trim();
  const href = card.querySelector('a')?.getAttribute('href');
  if (!title || !href) return null;

  return {
    title,
    platform: Platforms.PrimeGaming,
    // Internal claims have no per-game page: the shared link makes the background's claim loop
    // open one tab per run, and the content script claims every unclaimed offer in that visit.
    link: PRIME_GAMING_HOME_URL,
    img: readOfferImage(card, baseUrl),
  };
}

export function parseInternalOffers(offerList: Element, baseUrl: string): FreeGame[] {
  const cards = Array.from(offerList.querySelectorAll('.item-card__action'));
  const games: FreeGame[] = [];
  for (const card of cards) {
    if (!isInternalOfferCard(card)) continue;
    const game = parseOfferCard(card, baseUrl);
    if (game) games.push(game);
  }
  return games;
}

// Offers are opt-in per platform: claiming most means going to that store's account and, if
// unlinked, its linking flow. AmazonGames is Amazon's own library (claimed in place), and
// Legacy redeems a code on Legacy Games with an email the user sets.
export type ExternalPlatform = "Epic" | "GOG" | "Windows" | "AmazonGames" | "Legacy";

// Typed as access toggles so each key must have an entry in TOGGLE_ACCESS_GROUPS.
export const EXTERNAL_PLATFORM_STORAGE_KEYS: Record<ExternalPlatform, AccessToggle> = {
  Epic: "primeGamingClaimEpic",
  GOG: "primeGamingClaimGog",
  Windows: "primeGamingClaimWindows",
  AmazonGames: "primeGamingClaimAmazonGames",
  Legacy: "primeGamingClaimLegacy",
};

export const EXTERNAL_PLATFORM_STORE_NAMES: Record<ExternalPlatform, string> = {
  Epic: "Epic Games Store",
  GOG: "GOG",
  Windows: "Microsoft Store",
  AmazonGames: "Amazon Games App",
  Legacy: "Legacy Games",
};

// Every listed offer goes to one of these stores, so with none on nothing is claimed. Amazon
// Games App starts on since it needs no other account.
export const EXTERNAL_PLATFORM_DEFAULTS: Record<ExternalPlatform, boolean> = {
  Epic: false,
  GOG: false,
  Windows: false,
  AmazonGames: true,
  Legacy: false,
};

// An unset key (fresh install) reads as that platform's default.
export function readAllowedExternalPlatforms(stored: Record<string, unknown>): Set<ExternalPlatform> {
  const allowed = new Set<ExternalPlatform>();
  for (const [platform, key] of Object.entries(EXTERNAL_PLATFORM_STORAGE_KEYS) as [ExternalPlatform, string][]) {
    if ((stored[key] ?? EXTERNAL_PLATFORM_DEFAULTS[platform]) === true) allowed.add(platform);
  }
  return allowed;
}

// Cards name the redeem platform nowhere; the only signal is the claim slug's suffix, e.g.
// .../claims/drop-duchy-epic/dp/..., -gog, -microsoft, -aga (Amazon Games App), -legacy.
const EXTERNAL_PLATFORM_SLUG_SUFFIXES: [ExternalPlatform, string][] = [
  ["Epic", "-epic"],
  ["GOG", "-gog"],
  ["Windows", "-microsoft"],
  ["AmazonGames", "-aga"],
  ["Legacy", "-legacy"],
];

export function detectExternalPlatform(href: string): ExternalPlatform | null {
  const slug = href.split('/claims/')[1]?.split('/dp/')[0]?.split('?')[0] ?? '';
  for (const [platform, suffix] of EXTERNAL_PLATFORM_SLUG_SUFFIXES) {
    if (slug.endsWith(suffix)) return platform;
  }
  return null;
}

// The toggle whose optional hosts a Prime Gaming claim needs: a store-linked
// offer's own toggle (its redeem store's group too), else Prime Gaming's.
export function primeGameAccessToggle(link: string): AccessToggle {
  const platform = detectExternalPlatform(link);
  return platform ? EXTERNAL_PLATFORM_STORAGE_KEYS[platform] : "primeGamingCheck";
}

// Every external offer has its own claims-page link, resolved against baseUrl since the card
// carries a relative one.
export function parseExternalOfferCard(card: Element, baseUrl: string): FreeGame | null {
  const title = card.querySelector('.item-card-details__body__primary')?.textContent?.trim();
  const href = card.querySelector('a')?.getAttribute('href');
  if (!title || !href) return null;

  return {
    title,
    // Tagged with the source, not the redeem platform, to stay out of the Epic freebies list.
    platform: Platforms.PrimeGaming,
    link: new URL(href, baseUrl).toString(),
    img: readOfferImage(card, baseUrl),
  };
}

export function parseExternalOffers(
  offerList: Element,
  allowedPlatforms: ReadonlySet<ExternalPlatform>,
  baseUrl: string
): FreeGame[] {
  if (allowedPlatforms.size === 0) return [];

  const cards = Array.from(offerList.querySelectorAll('.item-card__action'));
  const games: FreeGame[] = [];
  for (const card of cards) {
    if (isInternalOfferCard(card)) continue;
    const href = card.querySelector('a')?.getAttribute('href');
    const platform = href ? detectExternalPlatform(href) : null;
    if (!platform || !allowedPlatforms.has(platform)) continue;
    const game = parseExternalOfferCard(card, baseUrl);
    if (game) games.push(game);
  }
  return games;
}

export function isOfferDetailsPage(pathname: string): boolean {
  return /\/claims\/[^/]+\/dp\//.test(pathname);
}

// A signed-in non-Prime account is a valid state, not a failure: check this before reading an
// empty offer list as "nothing to claim right now". The "Try Prime" label is translated, its
// data-a-target isn't; the English label is only a fallback.
export function hasPrimeMembership(doc: Document): boolean {
  if (doc.querySelector('[data-a-target="try-prime-button"]')) return false;
  return !Array.from(doc.querySelectorAll('button')).some(
      (btn) => (btn.textContent ?? '').trim().toLowerCase() === 'try prime'
  );
}

export type ClaimOutcome = "claimed" | "already-claimed" | "failed";

// Luna's "Collected" in every language it offers (its string bundles, key
// smc-item-card-claim-status-collected). The card carries no other sign, and no URL parameter
// pins Luna to English.
const COLLECTED_LABELS: ReadonlySet<string> = new Set([
  'collected', // en-US, en-GB
  'eingesammelt', // de-DE
  'obtenido', // es-ES, es-MX
  'récupéré', // fr-FR
  'raccolto', // it-IT
  'geclaimd', // nl-NL
  'zebrane', // pl-PL
  'coletado', // pt-BR
  'recolhido', // pt-PT
  'hämtat', // sv-SE
  'toplandı', // tr-TR
  'تم الحصول عليها', // ar-AE
  '入手済み', // ja-JP
]);

// A collected offer shows a <p> reading "Collected", in the account's Luna language.
export function isCollectedOfferCard(card: Element): boolean {
  return Array.from(card.querySelectorAll('p')).some(
      (p) => COLLECTED_LABELS.has((p.textContent ?? '').trim().toLowerCase())
  );
}

// Keyed by title since FreeGame carries no reference back to its card. A title is dropped only
// when every card carrying it is collected, so a collected twin can't hide an unclaimed offer.
export function excludeCollectedOffers(games: FreeGame[], offerList: Element): FreeGame[] {
  const collectedTitles = new Set<string>();
  const unclaimedTitles = new Set<string>();
  for (const card of Array.from(offerList.querySelectorAll('.item-card__action'))) {
    const title = card.querySelector('.item-card-details__body__primary')?.textContent?.trim();
    if (!title) continue;
    (isCollectedOfferCard(card) ? collectedTitles : unclaimedTitles).add(title);
  }
  return games.filter((game) => !collectedTitles.has(game.title) || unclaimedTitles.has(game.title));
}

// Checked before clicking so a card claimed earlier is "already-claimed", not counted as freshly
// claimed every run. Polls after the click because the DOM update isn't synchronous with it.
export async function claimOfferCard(
    card: Element,
    clickFn: (el: HTMLElement) => void,
    waitFn: (ms: number) => Promise<void>,
    timeoutMs = 5000,
    pollIntervalMs = 250
): Promise<ClaimOutcome> {
  const button = card.querySelector<HTMLButtonElement>('button[data-a-target="FGWPOffer"]');
  if (!button) return "failed";

  const isCollected = () => isCollectedOfferCard(card);

  if (isCollected()) return "already-claimed";

  clickFn(button);

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (isCollected()) return "claimed";
    await waitFn(pollIntervalMs);
  }
  return "failed";
}

// Two shapes. A GOG code is one uppercase alphanumeric string (e.g. "YRXG7D62AF07ADCE5B"); the
// lookaheads need a letter and a digit, which rules out plain words, numbers and the
// lowercase-hex Luna item id on the page. The length bounds are a guess from one example. A
// Windows/Xbox code is five groups of five ("DF3FX-WWG3M-WXJKR-94Q6K-H2RMZ"), a Legacy Games
// code three; the group count is greedy, so a Windows code matches whole. No trailing \b: the
// page runs the code's text into the "Copy code" button ("...H2RMZCopy code"), and \b finds no
// boundary between two word characters.
const REDEEM_CODE_PATTERN = /\b[A-Z0-9]{5}(?:-[A-Z0-9]{5}){2,4}|\b(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*[0-9])[A-Z0-9]{12,24}\b/;

export function extractRedeemCode(root: Document | HTMLElement): string | null {
  // Document.textContent is null, so a Document falls back to .body. Duck-typed to stay
  // realm-agnostic in tests.
  const node = 'body' in root && root.body ? root.body : (root as HTMLElement);
  // The post-claim /details page shows the code only as a readonly <input> value, which
  // textContent omits. Hidden inputs are skipped: one holds a base64 csrf key.
  const inputValues = Array.from(node.querySelectorAll<HTMLInputElement>('input:not([type="hidden"])'))
      .map((input) => input.value);
  for (const text of [...inputValues, node.textContent ?? '']) {
    const match = REDEEM_CODE_PATTERN.exec(text);
    if (match) return match[0];
  }
  return null;
}

// The label is localized but this attribute is the same in every Luna language; the English
// label is only a fallback.
export function findGetGameButton(doc: Document): HTMLButtonElement | null {
  return doc.querySelector<HTMLButtonElement>('button[data-a-target="buy-box_call-to-action"]')
      ?? findButtonByText(doc, 'Get game');
}

function claimPagePath(url: string): string {
  return new URL(url).pathname.replace(/\/$/, '').replace(/\/details$/, '');
}

// The popup's list is written before the claim tabs run, so a claim marks its own entry.
// `claimPageUrl` may be the offer page or its /details success page.
export function markPrimeGameClaimed(games: readonly FreeGame[], claimPageUrl: string): FreeGame[] {
  const path = claimPagePath(claimPageUrl);
  return games.map((game) => (claimPagePath(game.link) === path ? { ...game, claimed: true } : game));
}

// Read before claiming: the success page replaces the h1 with "Success, you received a code...".
export function readOfferTitle(doc: Document): string | undefined {
  return doc.querySelector('h1')?.textContent?.trim() || undefined;
}

export type ExternalClaimOutcome = "claimed" | "already-claimed" | "link-required" | "failed";

// "Get game" either claims in place (account already linked) or navigates to Amazon's
// account-linking flow, whose markup is unknown, so detection is generic: a URL change that is
// not the offer's own /details page means "link-required"; the button vanishing on the same page
// means claimed. Neither may throw: the caller skips an unlinked platform and goes on.
// The button renders ~300ms after the login signal the caller waits on, so it is polled for.
// An already-collected offer renders it disabled.
export async function claimExternalOfferPage(
    findGetGameButton: () => HTMLButtonElement | null,
    clickFn: (el: HTMLElement) => void,
    waitFn: (ms: number) => Promise<void>,
    getUrl: () => string,
    timeoutMs = 8000,
    pollIntervalMs = 250
): Promise<ExternalClaimOutcome> {
  const button = await pollFor(findGetGameButton, waitFn, timeoutMs, pollIntervalMs);
  if (!button) return "failed";
  if (button.disabled) return "already-claimed";

  const startUrl = getUrl();
  clickFn(button);

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const currentUrl = getUrl();
    if (currentUrl !== startUrl) {
      return isClaimSuccessUrl(startUrl, currentUrl) ? "claimed" : "link-required";
    }
    if (!findGetGameButton()) return "claimed";
    await waitFn(pollIntervalMs);
  }
  return "failed";
}

// Attempt-counted, not wall-clock-bounded, so a no-op waitFn in tests still terminates.
export async function pollFor<T>(
    find: () => T | null,
    waitFn: (ms: number) => Promise<void>,
    timeoutMs: number,
    pollIntervalMs: number
): Promise<T | null> {
  const maxAttempts = Math.max(1, Math.ceil(timeoutMs / pollIntervalMs));
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const found = find();
    if (found) return found;
    await waitFn(pollIntervalMs);
  }
  return find();
}

function isClaimSuccessUrl(startUrl: string, currentUrl: string): boolean {
  const startPath = new URL(startUrl).pathname.replace(/\/$/, '');
  return new URL(currentUrl).pathname.replace(/\/$/, '') === `${startPath}/details`;
}
