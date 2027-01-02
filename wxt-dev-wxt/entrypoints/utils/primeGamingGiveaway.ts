import { FreeGame } from "@/entrypoints/types/freeGame.ts";
import { Platforms } from "@/entrypoints/enums/platforms.ts";
import { findButtonByText } from "@/entrypoints/utils/helpers.ts";
import type { AccessToggle } from "@/entrypoints/utils/optionalAccess.ts";

export const PRIME_GAMING_HOME_URL = "https://gaming.amazon.com/home";

// Internal (claim-in-place) offers carry a <button data-a-target="FGWPOffer">; external
// (linked-store) offers carry an <a> with the same target, leading to another site.
export function isInternalOfferCard(card: Element): boolean {
  return card.querySelector('button[data-a-target="FGWPOffer"]') !== null;
}

// Cards lazy-load images (the real URL sits on a data-* attribute until scrolled into
// view) and carry relative srcs, which would resolve against the popup's own origin.
function readOfferImage(card: Element, baseUrl: string): string {
  const img = card.querySelector('img.tw-image');
  const raw =
      img?.getAttribute('src')?.trim() ||
      img?.getAttribute('data-src')?.trim() ||
      img?.getAttribute('data-lazy')?.trim() ||
      '';
  return raw ? new URL(raw, baseUrl).toString() : '/icon/128.png';
}

export function readOfferCardTitle(card: Element): string | undefined {
  return card.querySelector('.item-card-details__body__primary')?.textContent?.trim() || undefined;
}

// Undefined means every offer; a list that doesn't read as titles picks none, so it never claims too much.
export function readPickedTitles(data: unknown): string[] | undefined {
  if (typeof data !== "object" || data === null || !("titles" in data)) return undefined;
  const { titles } = data;
  return Array.isArray(titles) ? titles.filter((title): title is string => typeof title === "string") : [];
}

export function cardsToClaim(cards: readonly HTMLElement[], titles?: readonly string[]): HTMLElement[] {
  const internal = cards.filter(isInternalOfferCard);
  if (titles === undefined) return internal;
  const picked = new Set(titles);
  return internal.filter((card) => picked.has(readOfferCardTitle(card) ?? ""));
}

export function parseOfferCard(card: Element, baseUrl: string): FreeGame | null {
  const title = card.querySelector('.item-card-details__body__primary')?.textContent?.trim();
  const href = card.querySelector('a')?.getAttribute('href');
  if (!title || !href) return null;

  return {
    title,
    platform: Platforms.PrimeGaming,
    // No per-game claim page exists: background.ts dedupes by this shared link to open one
    // tab per run, and the content script claims every unclaimed internal offer there.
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

// AmazonGames is Amazon's own library (claimed in place); Legacy redeems a code on
// Legacy Games with an email the user sets.
export type ExternalPlatform = "Epic" | "GOG" | "Windows" | "AmazonGames" | "Legacy";

// Typed as access toggles so each key must have an entry in
// TOGGLE_ACCESS_GROUPS (the optional hosts it needs).
export const EXTERNAL_PLATFORM_STORAGE_KEYS: Record<ExternalPlatform, AccessToggle> = {
  Epic: "primeGamingClaimEpic",
  GOG: "primeGamingClaimGog",
  Windows: "primeGamingClaimWindows",
  AmazonGames: "primeGamingClaimAmazonGames",
  Legacy: "primeGamingClaimLegacy",
};

// For the popup: where a claimed offer ends up.
export const EXTERNAL_PLATFORM_STORE_NAMES: Record<ExternalPlatform, string> = {
  Epic: "Epic Games Store",
  GOG: "GOG",
  Windows: "Microsoft Store",
  AmazonGames: "Amazon Games App",
  Legacy: "Legacy Games",
};

// Every listed offer goes to one of these stores, so with none on nothing is claimed. Only Amazon
// Games App starts on: the rest go through another store's account and maybe its linking flow.
export const EXTERNAL_PLATFORM_DEFAULTS: Record<ExternalPlatform, boolean> = {
  Epic: false,
  GOG: false,
  Windows: false,
  AmazonGames: true,
  Legacy: false,
};

export function readAllowedExternalPlatforms(stored: Record<string, unknown>): Set<ExternalPlatform> {
  const allowed = new Set<ExternalPlatform>();
  for (const [platform, key] of Object.entries(EXTERNAL_PLATFORM_STORAGE_KEYS) as [ExternalPlatform, string][]) {
    if ((stored[key] ?? EXTERNAL_PLATFORM_DEFAULTS[platform]) === true) allowed.add(platform);
  }
  return allowed;
}

// Nothing on a card names the redeem platform but its claim slug's suffix:
// .../claims/drop-duchy-epic/dp/..., .../claims/wall-world-2-aga/dp/... (Amazon Games App).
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

// Unlike internal offers, each external offer has its own claims page, given as a relative href.
export function parseExternalOfferCard(card: Element, baseUrl: string): FreeGame | null {
  const title = card.querySelector('.item-card-details__body__primary')?.textContent?.trim();
  const href = card.querySelector('a')?.getAttribute('href');
  if (!title || !href) return null;

  return {
    title,
    // Tagged by source, not redeem platform, so it stays out of the popup's Epic Store list.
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

// "<slug>/dp/<item>", the same on every country's Luna site and on the /details success page.
export function primeOfferKey(url: string): string | null {
  try {
    return new URL(url).pathname.match(/^\/claims\/([^/]+\/dp\/[^/]+)/)?.[1] ?? null;
  } catch {
    return null;
  }
}

// Without Prime an empty offer list means "never", not "nothing right now". The "Try Prime"
// label is translated, its data-a-target isn't; the English label is only a fallback.
export function hasPrimeMembership(doc: Document): boolean {
  if (doc.querySelector('[data-a-target="try-prime-button"]')) return false;
  return !Array.from(doc.querySelectorAll('button')).some(
      (btn) => (btn.textContent ?? '').trim().toLowerCase() === 'try prime'
  );
}

export type ClaimOutcome = "claimed" | "already-claimed" | "failed";

// Luna's "Collected" in every language it offers (core.locales.<lang>.js, key
// smc-item-card-claim-status-collected): the card has no other sign, and no URL pins English.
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

export function isCollectedOfferCard(card: Element): boolean {
  return Array.from(card.querySelectorAll('p')).some(
      (p) => COLLECTED_LABELS.has((p.textContent ?? '').trim().toLowerCase())
  );
}

// Keyed by title since FreeGame has no link back to its card. A title is dropped only when every
// card carrying it is collected, so a collected twin can't hide an unclaimed offer.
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

// Checked before clicking so an offer claimed on an earlier run isn't counted as "claimed" again.
// Polled after the click since the card doesn't update synchronously.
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

// Windows/Xbox codes are five hyphenated groups of five, Legacy Games codes three. GOG codes are one
// uppercase run with a letter and a digit (uppercase skips Luna's hex item id; the length is a guess
// around one example). No trailing \b on the grouped form: the page runs the code into "Copy code".
const REDEEM_CODE_PATTERN = /\b[A-Z0-9]{5}(?:-[A-Z0-9]{5}){2,4}|\b(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*[0-9])[A-Z0-9]{12,24}\b/;

export function extractRedeemCode(root: Document | HTMLElement): string | null {
  // A Document's textContent is null; duck-typed rather than `instanceof Document`
  // to stay realm-agnostic in tests.
  const node = 'body' in root && root.body ? root.body : (root as HTMLElement);
  // The /details page shows the code only as a readonly <input>'s value, which textContent
  // skips. Hidden inputs are left out: the page also carries a base64 csrf-key one.
  const inputValues = Array.from(node.querySelectorAll<HTMLInputElement>('input:not([type="hidden"])'))
      .map((input) => input.value);
  for (const text of [...inputValues, node.textContent ?? '']) {
    const match = REDEEM_CODE_PATTERN.exec(text);
    if (match) return match[0];
  }
  return null;
}

// The label is localized, this attribute isn't; the English label is only a fallback.
export function findGetGameButton(doc: Document): HTMLButtonElement | null {
  return doc.querySelector<HTMLButtonElement>('button[data-a-target="buy-box_call-to-action"]')
      ?? findButtonByText(doc, 'Get game');
}

function claimPagePath(url: string): string {
  return new URL(url).pathname.replace(/\/$/, '').replace(/\/details$/, '');
}

// The popup's list is written before the claim tabs run, so each claim marks its own entry.
// `claimPageUrl` may be the offer page or its /details success page.
export function markPrimeGameClaimed(games: readonly FreeGame[], claimPageUrl: string): FreeGame[] {
  const path = claimPagePath(claimPageUrl);
  return games.map((game) => (claimPagePath(game.link) === path ? { ...game, claimed: true } : game));
}

// Read before claiming: the success page a claim routes to replaces the h1
// with "Success, you received a code to redeem {title}."
export function readOfferTitle(doc: Document): string | undefined {
  return doc.querySelector('h1')?.textContent?.trim() || undefined;
}

export type ExternalClaimOutcome = "claimed" | "already-claimed" | "link-required" | "failed";

// "Get game" claims in place (store already linked) or goes to Amazon's account linking, whose markup
// is unknown: so any URL change but to /details is "link-required", and the button vanishing is a claim.
// No outcome throws, so the caller can skip an unlinked platform and claim the rest.
// The button renders ~300 ms after the login signal the caller waits on; disabled means collected.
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

// Attempt-counted rather than wall-clock-bounded so an injected no-op waitFn
// (tests) still terminates promptly instead of spinning until the deadline.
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
