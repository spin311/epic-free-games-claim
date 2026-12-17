# Epic claims follow Epic's own free signal (4.3.2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Epic claims click only Epic's own free-order button, recognised in any wording or language, and no reading of a page drops a free game for its listing.

**Architecture:** Label sets per meaning (English, built-in translations, later the page's own messages) replace every English text match in the claim. The checkout decision reads only the checkout frame: an enabled free-order label, no paid label, no non-zero Total row. Paid signals hold the claim until the deadline instead of ending it, and `priced`/`notFree` no longer settle a game.

**Tech Stack:** WXT WebExtension (Chrome MV3, Firefox MV2), TypeScript, Vitest with WxtVitest and jsdom.

**Spec:** `docs/superpowers/specs/2026-12-16-epic-free-order-signal-design.md` (read it first; part numbers below refer to it).

## Global Constraints

- Never click a paid-order label, or an order button whose label is neither free nor paid (spec part 3).
- "Get" on the product page stays a positive match (spec, What Epic tells us, point 1).
- No new permission, host or content-script match; stored data stays readable (`RELEASING.md`).
- No em dashes in UI text, docs, commits or PR text. Comments only for a non-obvious why, one or two lines.
- Diagnostics never carry prices, body text, IP addresses or names.
- Tests that read Epic's pages build them with `entrypoints/tests/reactDom.ts` (`reactPage`).
- Fixture data uses documentation values only: IPv4 `192.0.2.x` / `203.0.113.x`, IPv6 `2001:db8::…`, name `PlayerName1234`.
- Public text describes a guard only as a guard.
- No new i18n keys in 4.3.2: a held claim keeps `healthEpicOrderUnchecked`, a priced total keeps `healthEpicNotFree`.
- Gates after every task: `npm run compile`, `npm test`; after the last code task also `npm run build` and `npm run build:firefox`. Run from `wxt-dev-wxt/`.
- Version 4.3.2. Pushing, the PR and the release need Svit's OK.

## Review Focus

1. Epic shows "Pay Now" (and maybe a price) for seconds before its pricing call turns it into "Add to library": the claim must click once it turns, not end early. Tests in Task 3 (readings) and Task 4 (`purchaseEndAtDeadline`).
2. The product page behind the checkout shows "Buy Now" for an edition or add-on while the checkout frame shows "Add to library": the claim must click. Tests in Task 3 (`isCheckoutPath`, `readOrder` gets checkout documents only).
3. A daily game whose tab opens a minute before unlock shows "Buy Now": the game must be tried again, not settled. Test in Task 5.
4. Noise in the checkout (hidden security check with IPv4 or IPv6, Epic Rewards line, struck-through price, numeric title or name): the claim must click. Tests in Task 3.
5. After "Add to library", the EU consent in the account's language must be clicked, and a paid label appearing after the click must stop the claim before any consent click. Tests in Task 2 (consent labels) and Task 4 (`orderAfterClick`).

---

### Task 1: The capture build keeps Epic's messages and the frame's path

The live capture of a checkout's messages script is the first live step (spec, Testing, live 1). Task 6 waits for it; Tasks 2 to 5 do not.

**Files:**
- Modify: `wxt-dev-wxt/entrypoints/utils/epicCheckoutCapture.ts`
- Test: `wxt-dev-wxt/entrypoints/utils/epicCheckoutCapture.test.ts`
- Modify: `wxt-dev-wxt/entrypoints/tests/fixtures/epic-checkout/README.md`

**Interfaces:**
- Produces: `CheckoutCapture.frame: string` (the checkout document's own `location.pathname`); `IPV6_PLACEHOLDER = "2001:db8::1"`; `checkoutSnapshot(doc)` keeps the text of an inline script that sets Epic's messages (`window.i18n`), passed through the same scrubbing as text nodes.

- [ ] **Step 1: Write the failing tests** in `epicCheckoutCapture.test.ts`:
  - `keeps the script that sets Epic's messages and empties the others`: a page with `<script>window.i18n={messageProperties:{"add.to.library":"Add to library"}}</script>` and `<script>var t="secret"</script>`; the snapshot contains `add.to.library` and not `secret`.
  - `scrubs IPv6 addresses`: text `IP Address: 2a02:1234:abcd:0:1::5` becomes `IP Address: 2001:db8::1`; a time `12:30` and `::` alone are left.
  - `records the checkout frame's own path`: `saveCheckoutCapture` on a document whose `location.pathname` is `/purchase` stores `frame: "/purchase"` (stub `doc.location` if jsdom's is `about:blank`).
- [ ] **Step 2: Run** `npx vitest run entrypoints/utils/epicCheckoutCapture.test.ts`. Expected: the three new tests FAIL.
- [ ] **Step 3: Implement.** Keep a script whose text mentions `window.i18n` or `messageProperties`; empty every other script. Add an IPv6 pattern (at least two `:`-separated hex groups with a `::` or seven colons) to `scrubbed`. Add `frame`.
- [ ] **Step 4: Run** the file again. Expected: PASS. Then `npm run compile && npm test`.
- [ ] **Step 5: README:** say the capture keeps Epic's messages script and records `frame`, and how to save a capture as `<label>-free.html`.
- [ ] **Step 6: Commit** `feat(capture): keep Epic's messages script and the checkout frame's path`.
- [ ] **Step 7: Hand off to Svit (live step 1).** Ask him to run `npm run build:capture`, load `dist/chrome-mv3-capture` in `~/.fgc-test/chrome-profile`, press Claim now on an unowned game (the capture stops before ordering), and export `checkoutCaptures` as the README says. Record the messages script's shape and the `frame` path in the plan's ledger before Task 6.

### Task 2: Label sets for every step (`epicLabels.ts`)

**Files:**
- Create: `wxt-dev-wxt/entrypoints/utils/epicLabels.ts`, `epicLabels.test.ts`
- Modify: `wxt-dev-wxt/entrypoints/utils/helpers.ts` (move the label lists out; `findEpicGetButton`, `isEpicGameOwned`, `countEpicOwnedButtons`, `findDeviceNotSupportedContinue` take `labels: EpicLabels`), `epicPageState.ts` (`readEpicPage(doc, labels)`, `readEpicPageContent(doc, labels)`, region gate from `labels.regionGate`), `canary/stores.canary.ts` and existing tests (pass `BUILT_IN_EPIC_LABELS`)

**Interfaces:**
- Produces:
  ```ts
  export interface EpicLabels {
      get: ReadonlySet<string>; owned: ReadonlySet<string>; loading: ReadonlySet<string>; buyNow: ReadonlySet<string>;
      deviceNotSupported: readonly string[]; continueLabel: ReadonlySet<string>;
      freeOrder: ReadonlySet<string>; paidOrder: ReadonlySet<string>; consent: ReadonlySet<string>;
      total: ReadonlySet<string>; done: readonly string[]; regionGate: readonly string[];
      fromPage: boolean;
  }
  export const BUILT_IN_EPIC_LABELS: EpicLabels;
  export function hasLabel(labels: ReadonlySet<string>, text: string): boolean;
  export function isPaidOrderLabel(labels: EpicLabels, text: string): boolean;
  export function containsPhrase(phrases: readonly string[], text: string): boolean;
  ```
  Sets hold `normalizeEpicLabel` forms (which moves here and is re-exported from `helpers.ts`). `hasLabel` matches an entry with a `{…}` placeholder as a prefix up to it. `isPaidOrderLabel` is `hasLabel(labels.paidOrder, text)` or today's `PAID_ORDER_LABEL` regex. `containsPhrase` is a case-insensitive substring test on normalised text (dialog text, confirmation, region gate).

- [ ] **Step 1: Read "Get" and the Device-not-supported texts live.** As on 15 Dec, read Epic's messages `epic.purchase.action.get`, `epic.purchase.compatibility.a11y.title`, `epic.purchase.compatibility.message` and `epic.common.action.continue` from a free game's product page in each of Epic's 16 store locales (headed Playwright, as the canary runs; the values sit in an inline script as `\"key\",\"value\"`). If a locale's page can't be read, leave that language out and say so in the comment.
- [ ] **Step 2: Write the failing tests** in `epicLabels.test.ts`:
  - `matches "Get" in Epic's store languages`: `hasLabel(BUILT_IN_EPIC_LABELS.get, 'Obter')` and the ru value read in Step 1 are true; `'Get'` and `'  GET '` true; `'Buy Now'` false.
  - `matches a label with a placeholder as a prefix`: a set built from `'Add funds {price}'` matches `'Add funds $5.00'`.
  - `knows paid labels from the set and from today's pattern`: `'Pay Now'`, `'Pay €3.99'`, `'Place Order'` true; `'Add to library'`, `'Payment methods'` false.
  - `finds phrases in any case and spacing`: `containsPhrase(BUILT_IN_EPIC_LABELS.done, "It's all yours!")` true; the region gate sentence true.
  - Built-in sets: `freeOrder` is `['add to library']`, `consent` is `['i accept']`, `total` holds `total`, `order total`, `total:`; `done` holds today's three `CONFIRMATION_TEXT` phrases (both apostrophes); `fromPage` false.
- [ ] **Step 3: Run** `npx vitest run entrypoints/utils/epicLabels.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 4: Implement** `epicLabels.ts`, move the three 16-language lists from `helpers.ts`, add Step 1's values, and thread `labels` through the helpers and `epicPageState.ts`. `findDeviceNotSupportedContinue` matches a dialog whose text contains a `deviceNotSupported` phrase (keep today's `not supported|not compatible` as English entries) and a button in `continueLabel`.
- [ ] **Step 5: Run** `npm run compile && npm test`. Expected: PASS, existing helper and page-state tests updated only to pass `BUILT_IN_EPIC_LABELS`.
- [ ] **Step 6: Commit** `feat(epic): one label set per claim step, "Get" in Epic's store languages`.

### Task 3: The order decision reads Epic's buttons, not the page's prices

**Files:**
- Modify: `wxt-dev-wxt/entrypoints/utils/epicOrderTotal.ts` (keep the file name: my call), `epicOrderTotal.test.ts`, `entrypoints/tests/epicCheckoutFixtures.test.ts`

**Interfaces:**
- Consumes: `EpicLabels`, `hasLabel`, `isPaidOrderLabel` (Task 2).
- Produces:
  ```ts
  export function isCheckoutPath(pathname: string): boolean;
  export type OrderReading =
      | { kind: "free"; button: HTMLButtonElement }
      | { kind: "notYet"; paidLabel: string | null; paidTotal: string | null };
  export function readOrder(checkout: readonly Document[], labels: EpicLabels): OrderReading;
  export function isStillFreeOrder(checkout: readonly Document[], button: HTMLButtonElement, labels: EpicLabels): boolean;
  export function hasPaidOrderButton(checkout: readonly Document[], labels: EpicLabels): boolean;
  ```
  `parseOrderTotal` stays. Total rows are read with `labels.total` by the existing row logic; a row that doesn't read is ignored. The old functions stay until Task 4 switches the loop over, so this commit compiles.

- [ ] **Step 1: Write the failing tests** (new `describe` blocks; the old ones go in Task 4):
  - `isCheckoutPath`: true for `/checkout` (the frame path every 4.3.1 report of Dec 16-17 shows), `/purchase`, `/en-US/purchase`, `/checkout/abc`; false for `/`, `/p/some-game`, `/en-US/p/purchase-simulator`. (Adjust to the `frame` path Task 1's capture shows, if it differs.)
  - `readOrder` free: `LIVE_FREE_CHECKOUT` → `{ kind: "free" }` with the "Add to library" button.
  - `readOrder` paid: `LIVE_PAID_CHECKOUT` → `{ kind: "notYet", paidLabel: "Pay Now", paidTotal: "€3.99" }`.
  - `"Pay Now" before Epic's pricing answers`: only `<button>Pay Now</button>` and `$0.00` → `notYet`, `paidTotal: null`.
  - `a disabled paid button anywhere in the checkout blocks`: free layout plus `<button disabled>Pay Now</button>` in a second checkout document → `notYet`.
  - `a disabled free button is not clicked`: `<button disabled>Add to library</button>` → `notYet`.
  - `an unknown label is never clicked`: free layout whose button reads `Obtenir` with `BUILT_IN_EPIC_LABELS` → `notYet` with `paidLabel: null`; with a label set whose `freeOrder` holds `obtenir` → `free`.
  - `noise never blocks a free order` (`it.each`): `LIVE_FREE_CHECKOUT` plus each of: hidden `IP Address: 203.0.113.73`, `192.0.2.10.`, `2001:db8::5`, `<s>$19.99</s>`, `Get $0.20 in Epic Rewards.`, `<template><span>$5.99</span></template>`, title `TOP 10`, `Game v1.25`, name `xX_€99_Xx`, the avatar's `aria-hidden` initial `7` or `$` inside `.purchase-avatar` (an account named `7even` or `$teve99`, issue #287), Talon's error text `500` in `#talon_error_message_checkout_free_prod`, and Talon's `TRY AGAIN` button next to "Add to library" (shown in every 4.3.1 report) → `free`.
  - Total rows: `Total` `$0.00` → `free`; `Total` `—` → `free` (unread row ignored); `Total` `MX$129.99` → `notYet` with `paidTotal: "MX$129.99"`; `Subtotal` `$5.99` alone → `free`.
  - `isStillFreeOrder` false when the button left the document, its label changed, a paid button appeared, or a Total row turned paid; true for the same free checkout.
  - `hasPaidOrderButton`: true with a `Pay Now` button (even disabled), false on the free checkout.
  - Fixtures (`epicCheckoutFixtures.test.ts`): every `*-free.html` reads `free` via `readOrder([doc], BUILT_IN_EPIC_LABELS)`, also with the noise above injected into its body; every `*-paid.html` (none yet) reads `notYet`.
- [ ] **Step 2: Run** `npx vitest run entrypoints/utils/epicOrderTotal.test.ts entrypoints/tests/epicCheckoutFixtures.test.ts`. Expected: FAIL (`readOrder` missing).
- [ ] **Step 3: Implement** the interface above. `isStillFreeOrder` gets the new signature under a temporary name (`isStillFreeCheckout`) until Task 4 removes the old one.
- [ ] **Step 4: Run** the two files, then `npm run compile && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(epic): the checkout's own buttons decide a free order, not its prices`.

### Task 4: The claim loop waits for Epic's free label and holds instead of refusing

**Files:**
- Modify: `wxt-dev-wxt/entrypoints/epic.content.ts` (`completePurchase`, `findConfirmButton`, `findDeviceNotSupported`, `readEpicPage` call, capture call), `entrypoints/utils/epicClaimEnd.ts`, `entrypoints/utils/epicPurchaseDone.ts`, `entrypoints/utils/epicCheckoutCapture.ts` (`saveCheckoutCapture(doc)` without a total reading; `CheckoutCapture.total`/`text` dropped)
- Test: `epicClaimEnd.test.ts`, `epicPurchaseDone.test.ts`

**Interfaces:**
- Consumes: Tasks 2 and 3.
- Produces:
  ```ts
  // epicClaimEnd.ts
  export function purchaseEndAtDeadline(last: OrderReading | null, sawCheckout: boolean): EpicPurchaseEnd;
  export function orderAfterClick(checkout: readonly Document[], labels: EpicLabels): "go on" | "stop";
  // epicPurchaseDone.ts
  export function readEpicPurchaseDone(page: Document, roots: readonly Document[], ownedAtGet: number, labels: EpicLabels): EpicPurchaseDone | null;
  ```
  `purchaseEndAtDeadline`: `last` with `paidTotal` → `{ kind: "notFree", total }`; else `sawCheckout` → `{ kind: "refused" }`; else `{ kind: "timeout" }`. `orderAfterClick` is `"stop"` when `hasPaidOrderButton`.

- [ ] **Step 1: Write the failing tests:**
  - `purchaseEndAtDeadline`: paid total → `notFree` with that text; `notYet` without total and a checkout seen → `refused`; no checkout seen → `timeout`; `null` reading with a checkout seen → `refused`.
  - `orderAfterClick`: `"stop"` with `Pay Now` in the checkout after the click, `"go on"` with only the transition's "Add to library" left.
  - `readEpicPurchaseDone` with labels: a checkout reading `Tudo pronto!` counts as `confirmed` when `labels.done` holds it; the "In Library" count uses `labels.owned` (`Na Biblioteca`).
- [ ] **Step 2: Run** the two test files. Expected: FAIL.
- [ ] **Step 3: Implement.** In `completePurchase`:
  - checkout documents: `getSearchRoots().filter((doc) => isCheckoutPath(doc.location.pathname))`; set `sawCheckout` once any exists.
  - each pass: done → captcha → Device not supported (`labels`) → before the free click, `readOrder`; on `free` (capture mode: save and return `refused` with trace `captured, not ordered`) click once with `isStillFreeOrder` as the last check; on `notYet` keep it as `last` and go on. After the free click, `orderAfterClick` `"stop"` returns `refused` with trace `"<label>" after Add to library`; otherwise the consent from `labels.consent`, only after the free click, as now.
  - no early return on a paid label or total; at the deadline return `purchaseEndAtDeadline(last, sawCheckout)`.
  - remove `TOTAL_WAIT_MS` and `unreadSince`. Labels in step 1 are `BUILT_IN_EPIC_LABELS` (Task 6 swaps in the page's).
  - delete what the loop no longer uses, with its tests: `readOrderTotal`'s price scan (`readPrices`, `pricesIn`, `isLonePrice`, `currencyMark`, `IPV4_ADDRESS` and what only they use), `checkoutOrderStep`, `OrderStep`, `findOrderButton`, `FREE_ORDER_LABEL`, the old `isStillFreeOrder` (rename `isStillFreeCheckout` back).
  - the claim's note: the order button's label when one was seen, `labels: built-in` or `labels: page`, and `lang=<code>` when `document.documentElement.lang` isn't English. No prices.
  - fix the comments this changes (`completePurchase`'s header, `EpicPurchaseEnd`'s).
- [ ] **Step 4: Run** `npm run compile && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(epic): a claim waits for Epic's free label and holds the game instead of refusing it`.

### Task 5: A held claim drops no game

**Files:**
- Modify: `wxt-dev-wxt/entrypoints/background.ts` (`epicClaimPriced`, `epicClaimNotFree` handlers; `claimEpicGames`; `handleInstall` update branch; `clearSettledEpicClaimWarning` comment), `entrypoints/utils/primeGamingApi.ts` (`excludeRecentlyAttempted`), `entrypoints/utils/epicGames.ts`
- Test: `epicGames.test.ts`, `primeGamingApi.test.ts`, the background test that covers these handlers (find it with `grep -rln epicClaimNotFree entrypoints --include=*.test.ts`)

**Interfaces:**
- Produces:
  ```ts
  // epicGames.ts
  export const EPIC_SOON_RETRY_MS = 3 * 60 * 60 * 1000;
  export function epicRetryIntervalMs(game: Pick<FreeGame, "endDate">, lastAttempt: Date): number;
  export function shouldResetEpicUnavailable(previousVersion: string | undefined): boolean;
  // primeGamingApi.ts
  export function excludeRecentlyAttempted(games: FreeGame[], attempts: Readonly<ClaimAttempts>, now: Date,
      interval?: number | ((game: FreeGame, lastAttempt: Date) => number)): FreeGame[];
  ```
  `epicRetryIntervalMs`: `EPIC_SOON_RETRY_MS` when `endDate` parses and ends less than `CLAIM_RETRY_INTERVAL_MS` after `lastAttempt`, else `CLAIM_RETRY_INTERVAL_MS`. `shouldResetEpicUnavailable`: true only for `"4.3.0"` and `"4.3.1"`.

- [ ] **Step 1: Write the failing tests:**
  - `epicRetryIntervalMs`: ends in 20 h → 3 h; ends in 30 h → 24 h; no `endDate` or an unparsable one → 24 h.
  - `excludeRecentlyAttempted` with a function: a game attempted 4 h ago whose interval is 3 h is kept; one with 24 h is left out; a number still works as before.
  - `shouldResetEpicUnavailable`: `"4.3.0"`, `"4.3.1"` true; `"4.2.1"`, `"4.3.2"`, `undefined` false.
  - Background: `epicClaimPriced` and `epicClaimNotFree` leave `epicUnavailable` unchanged and log a line saying the game is tried again; `epicClaimUnavailable` still adds the key; an update from `4.3.1` empties `epicUnavailable` and logs it, an update from `4.2.1` doesn't.
  - `claimEpicGames` (Review Focus 3): a listed game that got `epicClaimPriced` is in the next run's claims once its retry interval passed.
- [ ] **Step 2: Run** the touched test files. Expected: FAIL.
- [ ] **Step 3: Implement.** `claimEpicGames` passes `epicRetryIntervalMs`; its wait log says "tried recently" instead of "less than a day ago". The update branch empties `epicUnavailable` through `updateStorageItem` when `shouldResetEpicUnavailable(r.previousVersion)`. No new stored key.
- [ ] **Step 4: Run** `npm run compile && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(epic): only Epic's region block settles a game; a held claim is tried again, sooner when the game ends soon`.

### Task 6: Labels from Epic's own messages (step 2; needs Task 1's live capture)

If the capture shows the checkout's messages are not in an inline script, do the product-page half only and note the checkout half as a follow-up in the PR (spec part 1). If this task stalls, 4.3.2 can ship Tasks 1 to 5 and 7 (spec, Release; Svit's call at release).

**Files:**
- Create: `wxt-dev-wxt/entrypoints/utils/epicMessages.ts`, `epicMessages.test.ts`
- Create: `wxt-dev-wxt/entrypoints/tests/fixtures/epic-checkout/<label>-free.html` from the live capture (scrubbed)
- Modify: `epicLabels.ts` (`epicLabelsFor`), `epicOrderTotal.ts` (`isCheckoutDocument`), `epic.content.ts` (use `epicLabelsFor` on the product page and in `completePurchase`)

**Interfaces:**
- Produces:
  ```ts
  // epicMessages.ts
  export function readEpicMessages(doc: Document, keys: readonly string[]): ReadonlyMap<string, string>;
  // epicLabels.ts
  export const EPIC_MESSAGE_KEYS: { readonly [K in Exclude<keyof EpicLabels, "fromPage">]: readonly string[] };
  export function epicLabelsFor(docs: readonly Document[], base?: EpicLabels): EpicLabels;
  // epicOrderTotal.ts
  export function isCheckoutDocument(doc: Document): boolean; // isCheckoutPath, or the doc holds checkout message keys
  ```
  `EPIC_MESSAGE_KEYS` is the spec's part 2 table. `readEpicMessages` reads inline scripts only (no `src`), accepts `"key":"value"` and `"key","value"` with or without one level of backslash escaping, decodes JSON escapes, skips a value that is itself a message key (the key-as-value trap), and caches per document (`WeakMap`). `epicLabelsFor` adds each found text to its set, sets `fromPage` when any was found, and never removes a built-in entry.

- [ ] **Step 1: Save the capture** as a fixture with its messages script, and write down its exact shape in `epicMessages.ts`'s header comment (one line).
- [ ] **Step 2: Write the failing tests:**
  - both shapes, escaped and not; `é` and `\"` decoded; a missing key left out; `epic.purchase.compatibility.title` followed by `epic.purchase.experience_dependency.a11y.purchasing` yields nothing for the first; a key named in other text (`"see add.to.library"`) without a value yields nothing; a `<script src>` is not read.
  - the captured fixture yields `add.to.library` → `Add to library` and `pay.now`.
  - localized pages (Review Focus 5): the fixture with its message values swapped to pt-BR (`Adicionar à biblioteca`, `Pagar agora`, `Aceito`, `Tudo pronto`) and the button texts to match → `readOrder(docs, epicLabelsFor(docs))` is `free`; the same with `Pagar agora` as the only button → `notYet`; the consent set holds `aceito`. A product page with `\"epic.purchase.action.get\",\"Obter\"` and an `Obter` buy button → `readEpicPage` is `get`.
  - `isCheckoutDocument`: true for a document at `about:blank` that holds the checkout's messages; false for a product page.
- [ ] **Step 3: Run** `npx vitest run entrypoints/utils/epicMessages.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement**, then use `epicLabelsFor([document])` for the product page reads and `epicLabelsFor(checkout)` in `completePurchase` (checkout documents now by `isCheckoutDocument`).
- [ ] **Step 5: Run** `npm run compile && npm test`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(epic): read the claim's labels from Epic's own messages, in the page's language`.

### Task 7: Docs, version, gates and live checks

**Files:**
- Modify: `CLAUDE.md` (the `epicOrderTotal.ts` paragraph: rewrite for the new decision, using `203.0.113.73` instead of the address #257 quoted; `epicPageState.ts`'s "Get is matched in English only" and `priced` → `epicUnavailable` sentences; `health.ts`'s "notFree, whose game is settled the moment it reports"; the retry rule), `wxt-dev-wxt/package.json` version `4.3.2` (and any other place `grep -rn '"4.3.1"' wxt-dev-wxt --include=*.json --include=*.ts` shows)

- [ ] **Step 1: Update the docs and the version.** Check: `grep -c '—'` on every changed doc line is 0.
- [ ] **Step 2: Run the gates:** `npm run compile && npm test && npm run build && npm run build:firefox`. Expected: all pass; `dist/chrome-mv3/manifest.json` has the same permissions and hosts as main's build.
- [ ] **Step 3: Commit** `docs: 4.3.2's Epic claim rules; version 4.3.2`.
- [ ] **Step 4: Live checks (with Svit):**
  1. `npm run live-claim` with the test account on an unowned game. Expected: `live-claim: PASS 4.3.2 build <hash>`.
  2. The same through a NordVPN exit whose IPv4 ends in 10 to 99 (check the exit's address first). Expected: PASS.
  3. Svit sets the test account to another language; one claim; the note shows `labels: page` and the language.
- [ ] **Step 5: Hand over** the branch, the PASS line and the PR text (with "How to test") for Svit's OK to push and open the PR.

### Task 8: A missing buy button is reloaded once and warned about only when it repeats

Added Dec 17 after the live claims. A fresh install's first claims, minutes after a first sign-in, found the signed-in product page without its buy button for the whole 15 s wait (live run, #209, #227): "Store changed" showed, and the retry claimed the same games 30 minutes later. Signed out, the button is in Epic's server HTML. The cause is not reproduced yet; a new test account will try. Nothing here touches the checkout or what is clicked.

**Files:**
- Modify: `wxt-dev-wxt/entrypoints/utils/claimResume.ts` (+ test), `wxt-dev-wxt/entrypoints/epic.content.ts`, `wxt-dev-wxt/entrypoints/utils/epicPageState.ts` (+ test), `wxt-dev-wxt/entrypoints/utils/health.ts` (+ test), `CLAUDE.md` (the `claimResume.ts`, `epicPageState.ts` and `health.ts` sentences)

**Interfaces:**
- Produces: `markButtonReload(storage: Pick<Storage, "setItem">, url: string, now: number): void` and `takeButtonReload(storage: Pick<Storage, "getItem" | "removeItem">, url: string, now: number): boolean` in `claimResume.ts`: key `freeGameClaimer.reloadForButton`, the same product-key and `CLAIM_RESUME_MAX_AGE_MS` rules as `markClaimResume`/`takeClaimResume`, used up when read.
- Produces: `MISSING_BUTTON_GRACE_MS = 2 * 60 * 60 * 1000` in `health.ts`.
- Consumes: `readEpicPage`, `waitForClaimablePage`, `BUY_BUTTON_TIMEOUT_MS`, `LOADING_TIMEOUT_MS`, `recordHealthError`, `activeProblem`.

- [ ] **Step 1: Write the failing tests:**
  - `takeButtonReload` after `markButtonReload` on the same game's page within 15 minutes is true, and false a second time; false on another game's page, after 15 minutes, or with nothing marked. The Cloudflare resume mark and this one don't read each other.
  - `health.ts`: a claim-stage `changed` with `detailKey` `healthEpicGetButtonMissing` is not the active problem when it is the first of its streak, with or without an earlier OK; one recorded 2 hours or more after the first of an unbroken streak of the same detail key is; an OK, or a problem with another detail key, starts the streak over; `unresolvedProblem` still returns it (problem reports list it as not shown yet); every other `changed` stays active at once.
  - `epicPageState.ts`: the note for a page with no buy button says `purchase area: none` when there is no `section[class*="_sidebar_"]`, and otherwise lists up to 4 of its buttons' labels (aria-label, else text) with digits and currency signs removed, each cut to 30 characters (`purchase area: "Add to Cart", "Wishlist"`). A page whose purchase box holds "Get" is still `get`.
- [ ] **Step 2: Run** `npx vitest run entrypoints/utils/claimResume.test.ts entrypoints/utils/health.test.ts entrypoints/utils/epicPageState.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `epic.content.ts`: when the page wait ends `unknown` (no buy button at all; not `otherButton`, not a gate) on a page that was not itself reloaded for this, mark it with `markButtonReload` and `location.reload()`, reporting nothing and leaving the tab open. At script start, `takeButtonReload` resumes the claim the way `takeClaimResume` does, and that page's wait gives an `unknown` page `LOADING_TIMEOUT_MS`. Still `unknown` there: report as today, the note saying `after a reload`. Without sessionStorage, no reload: report as today.
  - `health.ts`: `recordHealthError` keeps a `since` for this detail key's streak as it does for "network"; `activeProblem` hides it while `at - since < MISSING_BUTTON_GRACE_MS`, whether or not the store had an OK.
  - `epicPageState.ts`: the purchase-area summary in `describeEpicPage`'s `unknown` note. No prices, no body text, no account names: labels only, scrubbed with `scrubText`.
- [ ] **Step 4: Run** `npm run compile && npm test && npm run build && npm run build:firefox`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(epic): reload a page without its buy button once, and warn only when it repeats`.
- [ ] **Step 6: Live check (with Svit, a new test account):** in a fresh profile, install the build, sign in for the first time and press Claim now at once. Expected: PASS; if the state shows, the log has `after a reload` or the claim went through after it.
