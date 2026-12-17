# Epic claims: let Epic decide what is free, in any wording or language

Date: 16 Dec 2026. Status: design, approach chosen by Svit (B below); ships as 4.3.2, the claim fix only. Related:
PR #257, issues #231, #189, #193.

## Why

- The order guard added in 4.3.0 refused free Epic checkouts twice in two days: in 4.3.0 because Epic's React splits
  text into many nodes, in 4.3.1 because the checkout's hidden security check shows the visitor's IP address, and one
  ending in two digits ("…168.73") reads as a price (PR #257). Both came from one design: the guard reads every
  price-like text in the checkout and clicks only when all of it reads zero. 28 reports show it refusing free games.
  None shows it catching a paid checkout, and 149 earlier traces never showed a paid order button.
- Signed-in users can get Epic's pages in their account's language even with `?lang=en-US` (#189 pt-BR "Obter",
  #193 ru). The claim matches English text at every step ("Get", "Continue", "Add to library", "I accept", the
  confirmation), so for those accounts it stops.
- From late December Epic gives a free game every day, each free for 24 hours. A claim that stops, or a day's run that
  falls outside a game's window, loses that game for good.

## Goals

1. A free Epic game is claimed whatever wording or language Epic's pages use.
2. No paid order is ever placed.
3. When a claim still stops, one report says what was on screen, so the next Epic change can be fixed from it.

**Priority (Svit, 16 Dec 2026):** no free Epic game may be skipped because of a guard, even when something on Epic's
pages changes: most users come now, and a free game every day. So a guard may hold a claim back, never drop a game.
Goal 2 still wins over goal 1 at the one point where they meet, the click that places the order (part 3).

## Non-goals

- Other stores' claim flows, the listing sources (curated feed, store search, mobile shelf), Fab and Hide (4.4.0).
- The schedule (when checks run). 4.3.2 is only the claim fix; the daily-unlock rule goes in 4.4.0.
- Solving captchas or content gates for the user.

## Anti-goals

- Clicking a button we can't identify as Epic's own free-order button.
- A game dropped for its whole listing because of one reading of a page.
- Shipping a change to the claim without a whole live claim through the built extension.

## What Epic itself tells us

Read from Epic's code and pages on 16 Dec 2026 unless noted.

1. **Product page:** the buy button says "Get" only for FreeToPlay and DiscountedToFree offers, worked out for the
   signed-in account; a priced offer says "Buy Now" (store bundle, read 30 Nov 2026). The claim clicks only "Get".
   "Get" must stay a positive match: after it Epic may finish the order at once (point 2), with no checkout for the
   claim to check, so clicking an unrecognised buy button could place an order nothing looked at.
2. **Quick purchase:** after "Get", Epic tries a quick purchase. Most claims finish there (the "launcher prompt"
   traces) and never open a checkout. The checkout frame opens only when Epic sends the claim there.
3. **Checkout button:** Epic's checkout app (`payment-web-node`, chunk `index.epic-web-purchase-node-v3.*.js` on
   `static-assets-prod.epicgames.com`) picks the order button's message key like this: adding funds →
   `add.funds.with.price`; a subscription → subscription keys; Apple Pay or Google Pay selected → their confirm keys;
   a campaign's payment change → `confirm.selection`; otherwise `purchasePricing.isTotalPriceZero` →
   `add.to.library`, else `pay.now`. `isTotalPriceZero` comes from the server's answer to the checkout's initialize
   call. So "Add to library" is Epic's server saying the total is zero.
4. **Security check:** when the total is zero the checkout loads Epic's security check in its free flow
   (`checkout_free_prod`); its hidden markup holds the visitor's IP address and a session id (PR #257's captures).
5. **Messages in the page:** both apps embed their texts.
   - Store page: key and value pairs in an inline script, escaped, e.g. `\"epic.purchase.action.get\",\"Get\"`
     (seen in a saved product page).
   - Checkout: the app reads `window.i18n.messageProperties`, which an inline script sets. Its exact shape is not
     seen yet: the capture build empties scripts.
   - Keys the claim needs: store `epic.purchase.action.get`, `.in_library`, `.buy_now`, `epic.common.action.loading`,
     `epic.purchase.compatibility.a11y.title` ("Device not supported") and its Continue key; checkout
     `add.to.library`, `pay.now`, `subscribe.now`, `subscribe.and.pay.later`,
     `purchase.order.summary.button.confirm.applepay`, `.googlepay`, `confirm.selection`, `i.accept` (EU right of
     withdrawal), `order.summary.total`, `all.yours`.

## Approaches

- **A. Harden the text reader** (merge #257, read only visible text in the order summary). Keeps "click only when we
  can read zero". Rejected: every Epic copy change can stop claims again, as it did twice in two days.
- **B. Epic's own signals decide; page text can only stop a claim.** Chosen by Svit on 16 Dec 2026.
- **C. B plus a catalog price check for the account's country.** Rejected: one more Epic request that can break
  (Cloudflare, query shape, unknown account country), repeating what "Get" already says.
- Also rejected as a free signal: the security check's free-flow name, or "the only button in the checkout". They are
  Epic's internal details, not meant to say "free", so clicking on them would be a guess.

## Design

### 1. Epic's messages, read from the page (new `epicMessages.ts`)

- `readEpicMessages(doc, keys)` returns the texts it finds for the given keys, from inline `<script>` elements (no
  `src`). It accepts a key followed by its value in both shapes, `"key":"value"` and `"key","value"`, with or
  without one level of backslash escaping, and decodes JSON escapes. A key that is missing is left out. The result is
  cached per document.
- For each meaning the claim matches, the label set is: the English label, the built-in translations we already ship
  (`helpers.ts`, 16 store languages for In Library, Loading, Buy Now), and the page's own message. The page's message
  is what keeps a claim working when Epic rewords a label or shows the account's language.
- Labels compare with `normalizeEpicLabel`. A message with a placeholder (`add.funds.with.price`: "Add funds {price}")
  matches as a prefix up to the placeholder.
- In the store page's list a key can be followed straight by the next key, with no text of its own
  (`epic.purchase.compatibility.title` is followed by `epic.purchase.experience_dependency.a11y.purchasing`). A value
  that is itself a message key means the key has no text there.
- Content scripts can read an inline script's text from the DOM, but not the page's `window` (isolated world). If
  the live capture (Testing, live step 1) shows the checkout's messages are not in an inline script, the checkout
  uses English plus built-in translations, and reading its messages becomes a follow-up. (Builder's note, my call:
  the price scan's removal ships either way; see Release.)

### 2. Every step that matches text

| Step | Where | Epic key | Built-in fallback |
|---|---|---|---|
| Free and not owned | product page buy button | `epic.purchase.action.get` | "Get", plus its 16 translations (new) |
| Owned | buy button | `epic.purchase.action.in_library` | existing list |
| Loading | buy button | `epic.common.action.loading` | existing list |
| Priced | buy button | `epic.purchase.action.buy_now` | existing list |
| Device not supported | dialog and its Continue | `epic.purchase.compatibility.a11y.title`, `epic.purchase.compatibility.message`, `epic.common.action.continue` | today's regex and "Continue" |
| Free order | checkout button | `add.to.library` | "Add to library" |
| Paid order | checkout buttons | `pay.now`, subscription keys, Apple Pay and Google Pay confirm keys, `confirm.selection`, `add.funds.with.price` | today's `PAID_ORDER_LABEL` |
| Consent (EU) | checkout | `i.accept` | "I accept" |
| Total row | checkout | `order.summary.total` | "Total", "Order total" |
| Done | checkout | `all.yours` and any other confirmation key | today's `CONFIRMATION_TEXT` |
| Region gate | product page | `epic.pdp.content_gate.region.title` | today's regex |

"Get" was English only because the checkout was read in English. Once the checkout follows Epic's messages, "Get"
gets every language too.

### 3. The order decision

The claim clicks the free-order button when all of these hold:

1. It clicked "Get" on the product page (unchanged: the checkout loop runs only after it).
2. A button in the checkout reads a free-order label and is enabled.
3. No button in the checkout reads a paid-order label, disabled ones included.
4. No Total row in the checkout reads a non-zero price. A Total row it can't read doesn't block.

"The checkout" is the document or documents the checkout renders in: a same-origin frame whose path starts with
`/checkout` or `/purchase`, or any document holding the checkout's messages. If no frame is at either path, every
other frame that loaded a page is read. The product page is never scanned for
checkout labels, so an edition's or add-on's button there can't block a claim. (Builder's note, my call.)

All four are checked again right before the click, as `isStillFreeOrder` does now. After the click, a paid-order
button showing up still ends the claim, as now.

**Nothing ends the checkout early but the click.** Epic's code shows "Pay Now" until its pricing call answers, and
the summary may show a price meanwhile, so a paid label or a non-zero Total seen early proves nothing. The claim keeps
reading until the checkout's deadline (60 s from "Get", at least 30 s after its last click, as now) and clicks the
moment the four hold. Only at the deadline does it say why it didn't:
- a Total row reading a non-zero price: the "not free" warning (Epic's live paid checkout shows one, 14 Dec: "Total
  €3.99" and "Pay Now");
- otherwise: "not clicked", with the labels seen and the page's language, so the report shows what changed.

Either way the game is tried again (part 8); neither marks it unavailable.

- **Never clicked:** a paid-order label (Pay Now, Apple Pay or Google Pay confirm, `confirm.selection`, subscription
  and add-funds keys), and a button that reads neither label. This is the one place goal 2 wins over the priority: a
  wrong click there can charge a saved card. What keeps it from skipping games is that the free label is read in every
  language (parts 1 and 2), not that the claim clicks what it can't read.
- **Removed:** the whole-page price scan (`readPrices`) and the 10 s "no total" refusal it caused.

Why this places no paid order: the claim only reaches a checkout after Epic showed "Get", which Epic shows only on
free offers; it only clicks the button Epic labels from a zero total on its server; it refuses when any paid button or
paid Total row shows; and it checks all of that again right before the click. The one case left is Epic drawing its
free-order label on an order that costs money, which its code does not do today.

### 4. Done detection

`readEpicPurchaseDone` also accepts the checkout's own confirmation messages (`all.yours` and any other confirmation
key found). The launcher dialog ids are unchanged, and the "In Library" count uses the owned label set with the page's
message.

### 5. Diagnostics

The claim's note records the order button's label, whether the label sets came from the page's messages or only the
built-in lists, and the page's language when it isn't English. It never records prices or body text: an IP address or
a display name could be among them.

### 6. Capture build and test pages

- Keep #257's scrubbing (IPv4, UUIDs, hidden inputs) and also scrub IPv6 addresses.
- Tests of the messages reader need a real checkout's messages script. The capture may keep the script that sets
  `window.i18n` (Epic's texts only, nothing about the account); every other script stays emptied.

### 7. PR #257

Merged first as the contributor's PR, with its "Closes" list cut to #231 (Svit, 16 Dec 2026), so its real captured
checkouts and its scrubbing land under their name. This change builds on it and removes the price scan it patched. The
independent review's small points on its reader (an IP followed by a full stop, tests that pass without the fix) no
longer matter once the scan is gone; the IPv6 scrub is in part 6. Merged 16 Dec 2026 as fbf6c8c. The CLAUDE.md
paragraph it added quotes a real-looking address (201.252.…); 4.3.2 rewrites that paragraph and uses the documentation
address 203.0.113.73.

### 8. A held claim drops no game

Today three of the claim's own readings put a game in `epicUnavailable`, so no run tries it again while it is listed:
the region gate, "Buy Now" on the product page (`priced`) and a priced checkout (`notFree`). The last two are our
reading of a page at one moment. A daily game whose tab opens a minute before Epic unlocks it shows "Buy Now", and
would be dropped for its whole day. So:
- Only Epic saying no one here can have it settles a game: the region gate, and the store search's country block
  (`unavailable` in the list). Both stay as they are.
- `priced` and `notFree` hold the claim like any other stop: logged (and `notFree` warned, as now), the attempt
  stands, and the game is tried again.
- The update to 4.3.2 empties `epicUnavailable` once, since it can hold games that 4.3.0 and 4.3.1 dropped on one
  reading. A region-gated game then costs one more tab, which puts it back. (My call.)
- Tried again sooner when time runs out: an attempted Epic game waits a day before the next try, as now, unless its
  free window ends within a day of the attempt; then it waits 3 hours. With the Daily check (the default) nothing
  changes; with hourly, 6-hour or 12-hour checks a daily game gets several tries in its 24 hours. This is the claim's
  retry rule, not the schedule; part "Not in this change" still waits for 4.4.0. (My call; it can move to 4.4.0.)

Left as they are: the signed-out pause (Epic's own header says so, and the popup's sign-in notice shows it) and the
open-tab rule.

### Not in this change: a daily game that unlocks after the day's run

Today a Daily check is due once per calendar day, so a game free for 24 hours from 17:00 CET is missed by a user whose
browser checks at 10:00 one day and next at 19:00 the day after. A rule that makes a check due once a listed upcoming
Epic game has unlocked since the last run goes in 4.4.0 with Fab and Hide, not in this bugfix (Svit, 16 Dec 2026).

## Testing

Unit tests:
- The messages reader: both shapes, escaped and not, JSON escapes, a missing key, and a key mentioned in other text.
- The order decision: free, paid and unknown; a brief "Pay Now" that turns into the free label; a paid button in
  another frame; a disabled paid button; a paid Total row; an unreadable Total row that doesn't block; a non-zero
  Total that turns into the free layout before the deadline is claimed.
- Held claims: `priced` and `notFree` leave `epicUnavailable` alone and keep the attempt; the region gate still adds
  to it; the update empties it once; a game ending within a day is retried after 3 hours, others after a day.

Real pages (`fixtures/epic-checkout`, built with `tests/reactDom.ts` where text is written by hand):
- #257's two captures and the handmade free checkout claim.
- They still claim with noise injected: IP addresses of every shape, a title of only digits, "v1.25", a struck-through
  regular price beside $0.00, an Epic Rewards line, a hidden template.
- A paid checkout (Total and "Pay Now", from the 14 Dec live layout) refuses, with or without the noise.
- A checkout and a product page in another language, built from a captured messages script, claim with that
  language's labels ("Get", "Device not supported", the free-order label, "I accept", the confirmation) and refuse
  its paid label.

Gates: `npm run compile`, `npm test`, `npm run build`, `npm run build:firefox`.

Live, before release:
1. Capture a live checkout's messages script and confirm its shape. This is the first task, before writing the parser.
2. `npm run live-claim` with the test account. The daily games give it an unowned game each day.
3. The same through a NordVPN exit whose IPv4 address ends in 10 to 99.
4. One claim with the test account's language set to another language (Svit changes it by hand), checking that the
   claim's note shows labels read from the page.

## Release

A patch release, 4.3.2, from main, behind the live-claim gate. The work comes in two steps on one branch: first Epic's
label decides and the price scan goes (English and built-in translations), then the page's messages. If the second
step stalls on the checkout's message format, 4.3.2 ships with the first. (My call: the refused free claims are
happening now.) Claim changes roll out at 10% a day unless Svit calls it
critical; the daily games may make it so. Chrome still reviews 4.3.1, and replacing that submission is Svit's call at
release time.

## Left to the builder

- The parser for the checkout's messages script, once its shape is seen live.
- File and function names, including whether `epicOrderTotal.ts` keeps its name.
- Built-in translations of the checkout's labels, if a checkout in other languages can be read; otherwise English plus
  the page's messages.
- Which other confirmation and region-gate keys exist.

## Risks

- Epic stops embedding its messages and changes a label's wording or language at the same time: the claim stops with
  a report naming the label. It does not order.
- Epic draws "Add to library" on an order that costs money: the claim would click it. Covered by the four checks above.
- A wrong parse of the messages script yields a wrong label: a wrong free label can only match Epic's own button text,
  and every paid check still applies.
- A game Epic really sells to this account (`priced`, `notFree`) now gets a tab on every try while listed, and a
  `notFree` warning each time. None has been reported since the guard shipped. A daily game always ends within a
  day, so it is tried again after 3 h: with hourly checks that is up to about 8 tabs a day. A `notFree` tab holds
  the checkout for 60 s after "Get"; a `priced` tab closes once its page has read, within about 15 s.
- An account whose checkout picks Apple Pay or Google Pay before the zero total would never be clicked. Unknown
  whether Epic shows that on a free order; the report would name the label.
