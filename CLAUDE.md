# CLAUDE.md

Guidance for Claude Code when working in this repository.

## What this is

A cross-browser (Chrome + Firefox) **WebExtension** that automatically claims free
games from Epic Games Store, Fab (Epic's asset store, under Epic), GOG, IndieGala, and Prime Gaming, and surfaces free Steam
games. Built with **WXT** (Web Extension Toolkit), **React 19**, and **TypeScript**.

Firefox for Android is supported from 4.2.0 (`gecko_android` in `wxt.config.ts`, min 120). There the popup
opens as a full-screen page: `main.tsx` adds the `phone` class and `style.css` drops the 360 px width and
600 px cap. Checked Dec 12 2026 on an Android 16 emulator with Firefox 162 (`web-ext run -t firefox-android`):
the popup, the Free Games list, GOG's permission prompt and "Claim now" signed out. Claims with signed-in
store accounts were not tried on Android. Android stops Firefox in the background, so a scheduled claim runs
when Firefox is open again. Test UI changes there too (narrow screen, no hover).

## Where the code lives

⚠️ The actual project is in the **`wxt-dev-wxt/`** subdirectory, not the repo root.
Run all commands from there:

```bash
cd wxt-dev-wxt
```

The repo root holds the README, images, `store-assets/` (the
Chrome Web Store and Firefox Add-ons listing images and the scripts that build them; see its README)
and `android/`.

**Android app** (`android/`, see its README; not released): lists the extension's games, checks once a day and claims
in the background, when the user opens the app, or on a tap. It has no store code of its own: `wxt-dev-wxt/android-app/` bundles the extension's fetch and parse code for
QuickJS (`listing.ts`) and wraps the built content scripts for a WebView (`pageShim.ts`, `claimConfig.ts`). So a change to
a content script, a background message it sends, or an exported store function can break the app: run
`npx vitest run android-app`, and `./gradlew testFullDebugUnitTest` in `android/`. A new message from a content script
needs an answer in `PageClaim.kt`, a new extension API one in `pageShim.ts` (the app's build fails without it).
Whole claims on an emulator: `npm run android-claims`.

## Commands (run inside `wxt-dev-wxt/`)

| Task | Command |
|------|---------|
| Install deps | `npm install` |
| Dev (Chrome) | `npm run dev` |
| Dev (Firefox) | `npm run dev:firefox` |
| Build (Chrome) | `npm run build` |
| Build (Firefox) | `npm run build:firefox` |
| Safari app | `npm run safari-app` (needs Xcode; Safari-only behaviour and what is unchecked: [docs/safari.md](docs/safari.md)) |
| Type-check | `npm run compile` (`tsc --noEmit`) — **clean, 0 errors** |
| Test | `npm test` (Vitest, `test:watch` for watch mode) |
| Live store canary | `npm run canary` (needs network + `npx playwright install chromium`; opens a visible browser) |
| Release checks | `npm run release-check` (after both builds; needs network, Chromium and Firefox; see `RELEASING.md`) |
| Offline claims | `npm run offline-claims` (after `npm run build`; needs `npx playwright install chromium`; add `epic`, `steam`, `gog`, `indieGala` or `prime` for one store; Epic's paid order takes 2 minutes) |
| Live claim | `npm run live-claim` (after `npm run build`; plain Google Chrome on the test profile `~/.fgc-test/chrome-profile`, no debugging connection: you load the build, sign in and press Claim now, it reads the result from disk; see `RELEASING.md`). On a pass it prints a `live-claim: PASS <version> build <hash>` line; a pull request that changes the version fails `release-gate.yml` until its description has that line for its own build (`release/buildHash.mjs`) |
| Unattended claim | `npm run unattended-claim -- --profile <dir> --loaded <dir>` (after `npm run build`; a live claim in plain Google Chrome on a signed-in test profile, with nobody at the keyboard; replaces the `--loaded` folder with the build; see `RELEASING.md`) |
| Capture build | `npm run build:capture` (`dist/chrome-mv3-capture`; saves a checkout it reads free, just before the click, and stops without ordering; also a checkout still held at the deadline; for `entrypoints/tests/fixtures/epic-checkout/`, see its README; the production build has none of it) |
| Package zip | `npm run zip` / `npm run zip:firefox` |
| Store images | `npm run store-images` (every language; `-- pl it` for some), see `store-assets/README.md` |

**Verification gates (all must stay green):** `npm run compile` (type-check), `npm test`
(Vitest), and `npm run build` (`wxt build`). No linter is configured. `.github/workflows/checks.yml`
runs them, plus `build:firefox`, on every pull request and push to main, and a second job, `release-checks`,
tries both builds against what current users run (`RELEASING.md`, code in `release/`): no new permission
against the stores' versions, the popup in Chromium and Firefox and in every catalog's language in Chromium
(`release/popupLanguages.release.ts`: nothing cut off or untranslated), and Firefox's update from the store version
with a long-time user's data (`release/userState.ts`). Translators follow
`CONTRIBUTING.md`; a catalog's extra plural keys (`_zero`/`_two`/`_few`/`_many`) are the forms its
language gives whole numbers, which `localeParity.test.ts` asks for and `tPlural` uses.

Tests use WXT's Vitest integration (`WxtVitest`), which mocks `#imports`/`browser`/`storage`.
DOM-dependent suites run under `jsdom`; storage suites use `// @vitest-environment node` to
avoid an esbuild/jsdom `TextEncoder` clash. Test files live next to sources as `*.test.ts`.

**Offline claims:** `release/offline/` runs whole claims, from the popup's "Claim now" to the order, with the built
extension in Chromium. Every address resolves to a local server with a stand-in for each store (`epicStore.ts`,
`steamStore.ts`, `gogStore.ts`, `indieGalaStore.ts`, `primeStore.ts`, and `redeemStores.ts` for the GOG, Microsoft and
Legacy Games pages that take a Prime Gaming code), so no store is contacted and no captcha comes up. Epic's
checkout is a page captured live (its `translated` scenario puts Swedish texts in it, the EU consent included); the other pages are written by hand with what the extension reads. A request a
stand-in doesn't know fails the test. Prime Gaming's pages
show what the extension reads, not what Luna serves today: the answer for an account without Prime, the account-linking
page and Microsoft's redeem form are assumed. Firefox isn't covered. When claim code or a store's page
changes, change the stand-in and its scenarios too.

**Testing claims, in this order.** Claude runs steps 1 to 3 itself, without asking the user to open a browser, load a
build or confirm each command, and reports what passed:
1. `npm run offline-claims` for every change to claiming (one store while working, all of them before the pull request).
2. `npm run release-check` for the popup, the manifest and updates.
3. `npm run canary` for whether the live stores still look as expected.
4. A live claim only for a release, once per build. It orders with a test account, so ask once before the first one of a
   release, then run it to the end: `npm run unattended-claim`, on a Chrome test profile that is already signed in,
   never on the user's own (see `RELEASING.md`). `npm run live-claim`, where the user presses Claim now, is only for
   the release gate's PASS line. In Firefox the user does the live claim.

Run the browser suites (steps 1 to 3) one after another: together they open so many browsers that claims time out.

Stop and ask the user only when a captcha or security check shows, when a store wants a sign-in or an e-mailed code, or
when a test needs an account or a purchase nobody has set up. Don't retry past a check, and don't use a solver.

**Which browser tool:** the scripts above first. For anything else in the popup or on stand-in pages, `playwright-cli`
or `chrome-devtools` on a throwaway profile. Neither may have a live store open during a claim: Epic's checks catch the
debugging connection. Claude in Chrome isn't for testing this extension: it works in the user's own Chrome, with their
own store accounts, and can't open another extension's popup or `chrome://extensions`.

**Store canary:** `canary/stores.canary.ts` checks, signed out and against the live stores, what
the extension depends on (Epic's API and product-page "Get" button, Epic's store search and mobile
store — both fetched from a store.epicgames.com page, since they answer anything but a browser with
403 — Steam's search page (and the tag ids, country and row prices the extension reads), Steam's GetItems AI
disclosure, GOG's 401 contract, IndieGala's freebies, Prime Gaming's lookup, Fab's blade parsed with the extension's parser, its listings read with the claim's own checks (`readsAsFabListing`, `pickFreeOffer`), and `listings-states` answering exactly 401 signed out), using
the extension's own parsers. It runs
daily in `.github/workflows/canary.yml` (headed Chromium under `xvfb-run`: Epic answers headless
browsers with 403). A failure means a store changed; a check a store blocks from CI is skipped with
a warning annotation. When a store's markup or API changes, update the canary along with the code.

**Scam comments:** bots answer new issues within a minute with a "fix" to paste into PowerShell
(#136, #138, #140, Dec 13 2026). `.github/workflows/scam-comments.yml` runs
`.github/scripts/scamCommentGuard.mjs` on every new or edited comment from someone without write
access: a download-and-run command (`scamCommand.mjs`'s rules, matched on the command, not the
wording) gets the comment deleted and the issue one warning from `github-actions[bot]`. GitHub has
already emailed the comment to the reporter, hence the warning, and the problem-report template and
README say the same. Blocking the account stays manual. Tests: `node --test .github/scripts/*.test.mjs`
from the repo root (in `checks.yml`).

**Problem report watch:** `.github/workflows/problem-report-watch.yml` runs `.github/scripts/problemReportWatch.mjs`
on each opened or edited problem report. When 3 reports opened within 48 hours show the same active problem (store,
check or claim, problem, detail key) on the same `Extension:` version, it opens one `report-alert` issue; later ones
join it as a comment. Reports without diagnostics don't count. Fixtures: the 4.3.0 reports in `.github/scripts/fixtures/`.

> Note: npm is the package manager. `wxt-dev-wxt/package-lock.json` is the only lockfile
> (CI runs `npm ci` against it); don't add a pnpm or yarn lockfile alongside it.

## Project structure (`wxt-dev-wxt/entrypoints/`)

- `background.ts` — service worker: Epic/Steam/Fab/GOG/IndieGala/Prime Gaming fetching,
  alarms-based scheduling, claim logic. `runFreeGamesChecks` runs two tracks together: Epic's, and
  `runOtherStores`, which does Steam, Fab, GOG, IndieGala's wheel, IndieGala and Prime Gaming in that order. The run
  ends when both end, each track's error is logged and never stops the other, and the run's log line lists stores
  in `RUN_STORE_RANK` order (Epic, Steam, Fab, GOG, IndieGala, Prime Gaming). **List-only mode** (`utils/listOnly.ts`, storage `listOnly`,
  default off): `runFreeGamesChecks` still lists every store that's on (Epic with its effective
  extras) but passes `shouldClaim` false to each, so no claim tab, wheel spin or Prime Gaming claim;
  "Try again" (`retryEpicClaim`) only lists, and a store page's `claimFreeGames` (fallback tabs) is
  logged, not claimed; the run's log line says `list only`. Listing needs no sign-in, so a recorded sign-out is no
  warning there (`listOnly.ts`' `isSignOutShown`): no `SignInNotice` line, no "!" (`storeNeedsYou`), and Settings'
  "Log in" link keeps its place without the warning colour. A card's Claim needs the sign-in, so for a day after one
  (`cardClaimAt`, per store, stamped by `claimPick`) that store's sign-out warns as outside the mode. The schedule switch reads "Auto-check"
  (`autoCheckSwitch`), as "Claim now" reads "Check now". Switched on during a run (an Epic claim run can take
  minutes), it stops the claims still to come: `claimGames` opens no more claim tabs (logged "stopped because
  list-only mode was switched on"; the first game of a list asks only about list-only, as "Claim now" always has)
  and the stores after it only list; a card's pick is still claimed. The popup's card "Claim" sends
  `claimListedGame`: `claimListedGame` takes only a game in that store's stored list
  (`PICKABLE_GAME_LISTS`: Epic, Steam, Fab, GOG, IndieGala; never Prime Gaming, whose claims page claims
  every offer at once), from a store that's on with its access (`pickablePlatforms`). In list-only mode runs open no claim tab, so a pick takes no run lock and "Check
  now" can list alongside one (an Epic pick lasts until its tab closes, see `claimPacing.ts`). Outside list-only
  mode (4.3) a pick is taken for any listed game too (one a run tried less than a day ago, a rule skips, Epic doesn't
  sell here, or the first run still waits for), but not while a run is going, and a run's Epic claims wait for a pick
  still going (`claimGames` awaits `pickQueue`; the other stores' claims don't), while the checkout slot (see
  `claimPacing.ts`) keeps a pick's and a run's Epic checkouts apart. Picks queue
  (`pickQueue`), one tab after another, and are answered at once (`answerMessage`);
  `recordListedClaim` holds each store's rules (already claimed, Epic's open tab) and stamps its
  attempt record (Epic, Steam, Fab, IndieGala, GOG), then `claimGames([game], …, { pickedByUser: true })`
  opens the run's claim tab (no once-a-day limit, signed-out pause, skip rules or run
  tab count); a Fab pick goes to `runFabClaimTab` instead. Never via
  `claimEpicGames` / `claimIndieGalaFreebies` / `claimFabFreebies`: they prune the claimed records to the games given.
- **Fab** (fab.com, Epic's asset store; 4.4, spec `docs/superpowers/specs/2026-12-16-fab-assets-and-hidden-games-design.md`).
  Its own store (`Platforms.Fab`, chip, health, sign-in state, `fabGames` list) but only under Epic: it is effective
  while `epicCheck !== false && fabCheck === true` (`resolvePlatformToggles`' `claimFab`) and the `fab` access group
  (`https://www.fab.com/*`, optional only, requested when `fabCheck` goes on) is granted. No content script and no
  install-time host: the checkout's script (`fabCheckoutTab.ts`, a WXT unlisted script, `/fabCheckoutTab.js`) is added
  with `scripting.executeScript` to the extension's own claim tab only. Verified signed in on 20 Dec 2026 in Chrome 159 and Firefox 162 with `release/fabProbe.js` (a
  probe pasted into DevTools on fab.com; it claims one permanently free asset into the account it runs in): the CSRF
  cookie is readable, `add-to-library` answers 204, `listings-states` answers 401 signed out, and a Cloudflare
  challenge (`cf-mitigated`) was never seen, so that header is Cloudflare's documented one, unverified here.
  - `utils/fabGiveaway.ts`: the public blade `/i/blades/free_content_blade` (fetched without credentials, through
    `fetchStore`). Listings are kept only when a licence's `priceTier.discountedPrice` is the number 0. A licence
    with `discountedPrice: null` beside a numeric `price` isn't discounted (a sale that ended, a permanently free
    listing), so it is read but not free; a listing with no readable price at all (`hasReadablePrice`) throws
    `StoreChangedError`. Uids are lower-cased everywhere
    (`fabListingUid`) so claim records match. A response without `tiles`, or a listing without uid, title or
    licences, throws `StoreChangedError` too; an empty `tiles` is a valid empty period. Storage: `fabGames` (the
    popup's list, with claimed marks), `fabClaimed` (uids, pruned to what is listed), `fabClaimAttempts`.
  - `utils/fabLicense.ts`: `fabLicense` (storage; `professional` default, or `personal`). `pickFreeOffer` takes the
    chosen licence only if its `discountedPrice === 0`, else any other free licence of that listing (some listings are
    free in one licence only), else null. `readsAsFabListing`: a listing that doesn't read as one (its uid, and a
    licence with a readable price, `hasReadablePrice`, the blade parser's rule too) is a changed page, not a sale
    that ended; a sale that ended reads as one and ends `not-free`.
  - `utils/fabPageRequest.ts`: `fabRequestInMainWorld`, run with `scripting.executeScript` in `world: "MAIN"` on both
    browsers, so the calls go out as the page's own. It is serialised, so it must stay self-contained (no module
    references). `add` is form-encoded (`offer_id`, not JSON), `redirect: "manual"` (a redirect counts as no answer,
    status 0), `cache: "no-store"`; the `x-csrftoken` header comes from the `fab_csrftoken` cookie, with
    `x-requested-with: XMLHttpRequest`. A page not on `https://www.fab.com` gets no call (status 0).
    `parseFabPageResponse` checks what comes back from the tab; a failed `executeScript` (a closed tab, one that left
    fab.com) is no answer, logged with `logError`. `account` reads `/i/users/me` and hands back only
    `hasAcceptedBuyerTos`, and only when it is text (the answer names the user). `agreement` reads `/i/eula/fab_eula`
    and hands back only its `version` (signed out on Dec 21 2026: `"1"`, beside the agreement's text, locale and the
    visitor's country); `acceptAgreement` posts that version, form-encoded, to `/i/eula/fab_eula/accept`, the call Fab's
    own agreement dialog makes (its newsletter box, a separate call, is never sent).
  - `utils/fabClaim.ts`: `claimFabAssets` calls `listings-states` for all assets, then, when one isn't owned, the
    account. Fab's own "Add to library" shows its licence agreement first while `hasAcceptedBuyerTos` is text other
    than `"accepted"`, and an `add` without it answers 400 (a fresh Fab account, Dec 21 2026, read "changed" before).
    In that state the claim accepts the agreement for the account, as the user asked (Dec 21 2026): once per run,
    right before the first `add` of an asset that read free (`agreement`, `acceptAgreement`, then the account again),
    and the run carries `acceptedAgreement`, logged as "accepted Fab's licence agreement for the account". When that
    fails (no version, the accept not 2xx, the account still not accepted) no `add` is sent and the assets end `terms`.
    An account answer without that field holds nothing back. Then per asset (one second apart)
    the listing, `add`, and `listings-states` again to confirm (read once more 3 s later when it doesn't say acquired
    yet, since the library read can lag). Outcomes: `claimed`, `owned` (already acquired, never
    sent again), `signed-out`, `not-free`, `failed` (with step and status, never the body), `action` and `terms`. A 401 or a
    challenge stops the rest of the run. `fabClaimStage` gives the claim health: `terms` first (an owned asset would
    hide it), ok when any asset ended claimed or owned, "action" for a challenge, "changed" only when a failure was Fab's own answer; 407, 429, 5xx and status 0
    are outage-like and give null, so a failed asset next to one that worked (a listing not sold in the account's
    region) only logs.
  - **-100% sales go through Epic's checkout** (Dec 21 2026): Fab's own page shows "Add to library" only for a licence
    whose list price (`priceTier.price`) is 0, and answers `add` for any other with 400 "Not free.". The weekly batch is
    discounted to 0 from a list price, so `pickFreeOffer`'s `isListedFree` sends those to the `checkout` call
    (`claimFabAssets`' fifth argument) instead of `add`. The background's `checkoutFabAsset` takes Epic's checkout slot
    (`waitForEpicTurn`, the same 15 s spacing and order window: a Fab order is an Epic order and sends
    `epicOrderPlaced`), opens the listing's page in the claim tab and waits until the tab shows that listing, loaded (`tabs.update` can
    leave the last page "complete" for a moment), waits out Cloudflare's check (`action` otherwise), adds the script and
    waits for its `fabCheckoutEnd` with the keep-alive tab poll. The wait also ends when the tab lands on Epic's sign-in
    page (`signed-out`) or off fab.com, when the script hasn't asked for its task within 20 s, or when its page was
    replaced (a reload or another page: the background reads the page's `FAB_CHECKOUT_FLAG` with `executeScript`), each
    `unfinished`; past 25 minutes, or with no script, the tab goes to `about:blank` first, so no checkout goes on without
    the slot. The script asks `fabCheckoutTask` for its uid and licence (answered only to the tab's top frame on that
    listing; its later messages count only from a tab that asked) and runs `utils/fabCheckout.ts`' `runFabCheckout`:
    it picks the licence in `#license-select`'s menu by the name the listing gave (the page's language), clicks the buy
    box's main button (found by its place in `<aside>`, not its label), and drives Epic's checkout, a same-origin frame
    at `/payment/web/purchase` (`epicOrderTotal.ts`' checkout path), with Epic's own guard: `readOrder`, `isStillFreeOrder`
    before the click, `purchaseEndAtDeadline`, 120 s from Buy and 30 s more after each click, 10 minutes for a captcha
    (`fabCheckoutCaptcha` records Fab's "captcha" with `healthEpicCaptcha` and brings the tab forward). Epic's
    `epicPurchase.requestClose` message to the page (`readCloseReason`) ends it: `WasSuccessful` is ordered, any other
    reason unfinished. An ordered asset is confirmed in `listings-states` like an added one, and so is every end but `notFree` and the
    capture build's, which click no order: the library decides whether an order went through. Outcomes: `notFree` →
    `not-free`, `changed`, and a captcha or unconfirmed order → `unfinished`; after an unsolved captcha the run's later
    checkouts end `unfinished` without opening. `fabClaimStage` gives "notFree" (`healthEpicNotFree`) and "unfinished"
    (`healthEpicCheckoutUnfinished`), with the checkout's note (steps and seconds, never a price) in the detail. Fab's
    "unfinished" help (`healthFabUnfinishedHelp`) names "Claim now", since Fab has no "Try again". The capture build
    saves the checkout where it reads free and orders nothing. The page's markup was read signed out on Dec 21 2026 (en,
    de). Run whole the same day in Chrome, licence Professional: three -100% assets ordered at €0.00 and confirmed in
    the library, and Fab's licence agreement accepted by the claim.
  - **Price guard:** `add` is sent only for an offer whose licence's `priceTier.discountedPrice` read as the number 0
    in the listing fetched just before, in the same tab. No price read means no POST. A checkout clicks only Epic's
    free order label, as an Epic claim does.
  - `background.ts`, the claim flow: `getFabGamesList` runs in `runOtherStores` right after Steam and stores the list
    (an empty period too). A 403 on the blade is Cloudflare refusing the worker, so `readFabPeriodInTab` reads it from
    a fab.com tab, claims in the same tab, and throws `StoreNeedsUserError` (health "action", detail
    `healthFabSecurityCheck`) when the check never passes. Otherwise `claimFabFreebies` → `selectFabClaims` →
    `runFabClaimTab`: one inactive tab on `/limited-time-free` (`withFabTab`, always removed) runs every call, since
    the calls don't need an asset's own page. Skipped while Fab is recorded signed out (unless `claimFabFreebies`'
    `recheckFabSignIn`, a worker `listings-states` read, answers 200 first; the 403 fallback tab doesn't ask) and for an
    asset tried less than a day ago (`fabClaimAttempts`, stamped in `selectFabClaims`); "Claim now" skips both; list-only mode claims nothing
    and stamps nothing. A tab that doesn't open or load is a `NetworkError`. `runFabClaimTab` logs it and the assets
    are tried again in a day; in `readFabPeriodInTab` it reaches `runStoreCheck` as the store's check failure.
    `waitForFabPage` gives Cloudflare's "Just a moment..." check 60 s (`FAB_CHALLENGE_WAIT_MS`), polling the tab title,
    which also keeps the worker awake; an unreadable title counts as the check only after the check was seen (else it
    may be Chrome's error page), and the page loads again once the check clears. A page still checked gets no call:
    every asset reports `action`. `fabPageRequest` runs its own keep-alive, since a pending `executeScript` doesn't
    keep Chrome's worker awake and a call may take 30 s.
  - `background.ts`, what a run records (`recordFabClaimRun`): the sign-in state, `fabClaimed`, the list's claimed
    marks, `recordConfirmedClaim` (so `claimHistory` and the counter) for `claimed` only, one log line per asset, and
    the claim health. `signed-out` clears all attempts and shows the badge. `terms` (accepting failed) keeps them, so a
    scheduled run tries again once a day (a sign-out has its own gate; this has none), and records "action" with
    `healthFabTerms` and the badge. Its dialog help (`healthFabTermsHelp`, `healthFabTermsHelpListOnly`) says to add
    one free asset on fab.com and accept the agreement Fab shows, its main button opens the free page
    (`healthOpenFab`) and reporting is the line under it. Its log line names the failed call (`accept 403`).
  - Sign-in: `recheckLogins` asks `listings-states` (`recheckFabSignIn`) for one listed asset, or with nothing listed
    one from `claimHistory`, else (a fresh install, #541) `/i/users/me`, and records only a 200 (`true`): the request skips the cache and doesn't follow a
    redirect (`opaqueredirect`, status 0), like the tab's calls. Fab's
    problem report section adds `licence professional|personal` to its line. `handleFabSwitchOn` (from
    `storage.onChanged`, since Firefox's popup closes on the permission prompt) adds Fab to `visiblePlatforms` and
    `claimedVisiblePlatforms` when a user has saved either list, which would otherwise hide Fab's games.
  - Popup: `EpicSettings.tsx` has Fab's switch under the iOS one (health and login status while on) and, while on, the
    licence select (no hint line). `ALL_PLATFORMS` puts Fab right after Epic, so its chip sits next to Epic's. Fab's
    "Needs you" dialog has its own help (`healthFabActionHelp`, `healthFabActionHelpListOnly`): open fab.com, let the
    check finish, press "Claim now" ("Check now"); its tab is closed and there is no "Try again". Epic's switch going
    off sets Fab's warnings aside too.
- `epic.content.ts` / `steam.content.ts` / `gog.content.ts` / `indiegala.content.ts` /
  `primegaming.content.ts` — content scripts injected on store pages
- `microsoft.content.ts` / `legacygames.content.ts` — redeem a Prime Gaming code on that
  store's own page (GOG's lives in `gog.content.ts`); anything that doesn't confirm lands in
  the popup's pending-redemptions list (`PendingRedemptions`, live; its dismiss removes one entry through the background; it sits above the tabs, next to `SignInNotice`)
  A redeem page acts only on a code the extension handed over (`utils/redeemHandoff.ts`), since any website can link to
  one: `primegaming.content.ts` puts the code in the pending list first, with a link that carries a random id
  (`?extRedeem=<id>`), and opens that; `readRedeemCode` gives a page only a code listed for its store under that id
  (or, for entries saved until 4.4.1, under `?extCode=`). A redeemed code leaves the list before the claim is confirmed. Microsoft's form is in a
  cross-origin frame, so the background stashes its code with the tab's id and gives it once, to that tab's frame only
  (`utils/microsoftRedeemStash.ts`): until 4.4.1 any redeem page open at that moment could take it, and two could submit it
- Messages and links from store pages: `background.ts`' `POPUP_ACTIONS` are refused from a web page (by the sender's
  address, since Firefox for Android opens the popup as a tab), and a listed game's link must be on its store's own host
  (`utils/storeLinks.ts`), so a store that moves to a new host needs it added there
- `popup/` — React popup UI (`App.tsx`, `main.tsx`)
- `components/` — React components (Settings, GamesList, GameCard, FrequencySelect, `WelcomeCard`, …).
  Settings' first group: `AutoClaimSwitch` (with `ManualClaimBtn`, "Check now" in list-only mode,
  `popupText.ts`'s `manualRunLabel`), `ListOnlySwitch` under it and `NotifySwitch` ("Notify about new games",
  `utils/newGameNotice.ts`, storage `notifyNewGames`, default off). That one asks for the optional `notifications`
  permission (`optional_permissions` in `wxt.config.ts`, both browsers) when turned on and counts as on only with it
  granted (`hooks/useNotificationsPermission.ts`, live); Firefox may close the popup on the prompt, so the background
  finishes a fresh remembered request (`pendingNotificationsRequest`, `completePendingNotificationsRequest`). At the
  end of every run (`getFreeGamesList`), `notifyNewGames` shows one notification naming the games listed that no
  notice named before (`notifiedGames`, by `gameKey`, capped at 300): free now, available here, not skipped, from
  stores that are on (the Free Games chips don't count), claimed ones included; title "3 new free games", up to five "Title (Store)" lines. The record
  starts from what is listed when the switch goes on (`handleNotifySwitch`, from `storage.onChanged`; during a run,
  whose lists change store by store, the run's end starts it) and goes when it goes off, so switching on
  never names games listed meanwhile; a missing record is started silently. With the switch on but the permission
  taken back, the record still follows the lists and nothing is shown; it is written after the notice, so one the
  browser refused is tried again on the next check. Verified
  Dec 13 2026 in Chromium with the permission granted in a test copy (Chrome's prompt is native): one notice for the
  new games, none on the next check. `GameCard` and Claimed's rows share one
  layout: the title's link covers the whole card (`.game-link::after`), Hide (`HideButton`, a crossed-out eye; an eye
  for Unhide) is always top right, and bottom right holds the game's state ("In library", Prime Gaming: "Claimed") or
  its buttons, a Claimed row's date. "New" comes before the store's name. No store description (4.4): the two lines that
  fit said little. In list-only mode "Open" (the store's page, a link styled as a button, for users who claim there
  themselves; `canOpenFromCard`: current, not claimed, any store, Prime Gaming too) sits beside "Claim"
  (`hooks/useCardClaims.ts` → `canClaimFromCard`: current, not claimed, a pickable store, list-only or not); a click
  shows "Started" and never waits. A skipped game's reason line says why in amber
  ("Skipped: mature content", `popupText.ts`'s `skipLabel`). A card has no region line: `useCurrentGames` drops
  region-blocked Epic games that are not claimed (`withoutRegionBlocked`, Dec 19 2026), so a card's Claim never reaches them.
  In list-only mode the health dialog has no "Try again" (`canRetryClaim`) and its help points to the card.
  `Icon.tsx` holds the SVG icons (warning / heart / close, in the text colour): no emoji or glyph
  icons in components. `GamesList` shows "Coming next" (upcoming games) as its own section under the
  current ones; the `showFutureGames` setting shows or hides it (it is no filter chip any more). "In library" cards
  sort last in each section (`platformFilter.ts`' `withClaimedLast`). A card's meta is the store over the date, a line
  each (`platformLabel`, short store names from `utils/platformFilter.ts`' `shortStoreName`, and `gameDateLabel`).
  No "·" separator anywhere a user sees it (it reads as machine-made): spacing, a translated template
  (`lastCheckSummary`) or brackets instead. Free Games, "Coming next" and the "new" count show only stores that are on
  (`hooks/useEnabledStores.ts`: the switch and its site access, the background's rule; `useCurrentGames`,
  `useUpcomingGames`), though the background still lists Epic and Steam while they're off. Until 4.3.1 every stored
  list showed, so a store switched off still filled the list (Discussions #194). The store chips (`visiblePlatforms`)
  pick among those stores: only stores with a listed game, and none for one store that is shown (`platformsWithGames`,
  `showsStoreChips`); a hidden store stays hidden and keeps its chip, the only way to show it again (4.3.0 showed
  every game while one store had games). Claimed lists every store's claims; its chips (`claimedVisiblePlatforms`)
  follow the same rule.
  **Hide** (4.4; `utils/hiddenGames.ts`, `hooks/useHiddenGames.ts`, storage `hiddenGames`: `{platform, link, title}`,
  capped at 2000): display only, a hidden game is still claimed, notified (the background never reads the list) and exported. The claim counter and the Claimed chip totals count it too, but the "new" count in the last-check line and on the tab does not (`popup/App.tsx` passes `useNewGames` what `shownInFreeGames` gives, the list GamesList shows). Only the popup reads
  or writes it (writes go through `updateStorageItem`, so two quick clicks lose nothing); the background never does.
  One list for both tabs: hiding a game in one hides it in the other. Entries match by platform and link (Prime
  Gaming offers share a link, so there the title too; no link on either side matches by title). Every current Free Games
  card and every Claimed row has "Hide" (Coming next has none, but a game hidden earlier stays hidden there); hidden ones leave the list and sit in a folded
  "Hidden (N)" section (`FoldedSection.tsx`) with "Unhide", after Coming next and after the month groups. The
  chips and Claimed's search apply to that section, the CSV export counts every record, and
  its info tip says "Hidden games are still claimed." so nobody reads it as skipped.
  Game titles and store names carry `translate="no"` (cards, Claimed, chips, pending codes, the store checkboxes'
  `isName`): Firefox's page translation renamed them on Android ("Vapor", "Cuerno", #167).
  Settings explain with `InfoTip` (an "i" whose text shows on hover, tap or focus, spanning its row: Firefox for
  Android has no hover), not hint lines: the Legacy Games email has one. Turning Prime
  Gaming on also ticks its Epic and GOG offers when those stores are on (`platformToggles.ts`' `togglesEnabledWith`,
  in the popup and in the background's `completePendingAccessRequest`); later changes on either side are left alone.
  **Claimed tab** (#148, 4.3; `ClaimedList.tsx`, `utils/claimHistory.ts`): every claim a tab confirmed, and every
  game the lists mark claimed, one the store's library already held included (`addListedClaims`, after each run and
  each Epic tab's `epicClaimed`: a fresh install whose account owned the week's games showed Free Games all claimed
  and Claimed empty, Dec 14 2026; the header's count stays claims the extension made), newest first, by month, the date in the card's right column, with store chips that carry each store's total, a title
  search from 20 entries (`CLAIMED_SEARCH_MIN`, `matchesTitleSearch`: any part, case and accents ignored) and "Export
  CSV" (a blob link; a title a
  spreadsheet would read as a formula is written as text). The header's "N games claimed" opens it. Claim tabs no
  longer raise `counter` themselves: they send `claimConfirmed` (`utils/claimReport.ts`' `reportClaimConfirmed`,
  with a title where the address can't name the game: Prime Gaming's claims page and redeemed codes), and the
  background (`utils/confirmedClaims.ts`' `recordConfirmedClaim`; the Steam key flow calls it directly) finds the
  game in that store's list (`findClaimedGame`: by title, else by `pageIdentity`, the address without locale,
  query or what follows the game's id), adds it to `claimHistory` (a listed game once; a claim no listed game
  matched, such as a redeem page's "GOG game", every time; capped at 2000), marks a Steam or GOG game `claimed` in
  its list (`markListedClaim`, by the tab's address: Steam's app id, GOG's `pageIdentity`), since those marks otherwise
  come only from the store's lookup at the next run (#426), and then raises `counter` through
  `updateStorageItem`: last, so a failed history write can't make the tab count it again, and queued, so two tabs
  confirming at once no longer lose a count. Without the background's `true` the tab counts the claim itself. The
  update to 4.3 seeds the list once from the games the lists mark claimed (`startClaimHistory`); older claims
  aren't there, which the tab says when the count is higher.
  `App` reads the current games once for both tabs (`hooks/useCurrentGames.ts`). `hooks/useNewGames.ts`
  tags a card "New" when the popup hadn't shown that game before it opened (`seenGames`, written by the
  popup only, read once as it opens; games are added, never dropped for leaving the list, capped at 300;
  with no record yet nothing is tagged; upcoming games never are; stores that are off or hidden by the chips aren't counted). The tag is plain text before the store's name, and on
  the Settings tab the Free Games tab shows the count the same way (no pills). `LastCheckLine` ("Checked just now, 2
  new games", atop the Free Games tab) reads `lastCheckAt`, which every run that
  reached a store stamps, "Claim now" and "Check now" included (`lastOpened` is the schedule's only). Under Check now
  it has `showNext` and `checkTimesLabel` words the last and the next check ("Checked just now, next at
  18:00"): `useNextCheck` reads the alarms live and `scheduling.ts`'s `nextCheck` works out the first time the
  schedule is really due, the offline-retry or unlock alarm, or the first-claim time, "next when the browser starts" for that
  frequency, and nothing while Auto-claim is off.
  Card images: `utils/cardImage.ts` asks Epic's CDN for a 320 px image (about 14 KB instead of the
  feed's ~700 KB key art); a card falls back to the store's own address, then the extension's icon, and
  pulses until its image loads. `hooks/usePreloadImages.ts` starts the downloads as the popup opens.
  `SignInNotice`, above the tabs so it shows on either tab: one line per enabled store
  (`platformToggles.ts`' `enabledStores`, the switch and its site access) recorded signed out
  (`signedOutStores`, only a stored `false`), with the store's Log in link from `utils/loginUrls.ts`. Under Epic's
  line, once a recorded Epic sign-in turned into a sign-out on two different days (UTC) within 14 days (`utils/epicSignOuts.ts`, storage
  `epicSignOuts`, written by the background's storage listener when `epicLoggedIn` goes from `true` to `false`; the
  12-hour recheck's `null` doesn't count), an offer to switch on `epicAccountSelect` (below), or once it is on what is left
  to the user, with a "Why?" link to the website's FAQ (`#epic-sign-in`). Most reports of Epic signed out after a browser start (#430, #444) show it on several days
  (Dec 21 2026). Problem reports add the 14-day count to Epic's line. `PendingRedemptions` sits right after it, also above the tabs
- `hooks/useStorage.ts` — typed wrapper over `browser.storage`. `useStorage` (settings the popup edits) and
  `useStorageValue` (read-only, which `useCurrentGames` uses for every game list so it updates while the install
  listing finishes) are both live; only `useStorage`'s setter writes (never what it read, so opening the popup
  can't put an older value over a newer one), and a first read that finishes after a click or a change seen
  meanwhile is dropped (PR #107's findings, fixed Dec 2026). Every popup default matches the background's own
  default for that key, since nothing writes the default to storage; `hooks/useOptionalAccess.ts` — granted
  optional-host groups, live, plus the request-on-enable toggle helper
- `types/` — shared TypeScript types
- `enums/` — `claimFrequency`, `platforms`, `activeTabs`, `storageValues`
- `utils/` — `helpers.ts`, `oncePerPageRun.ts`, `contentMessaging.ts`, `badge.ts`,
  `runResult.ts` (the toolbar badge: "…" during a run. At its end (`showRunResult`), and when a claim
  confirmed after it raises `counter` (`handleCounterChange`, from `storage.onChanged`; only Epic's tabs
  are waited for), `runResultBadge` works it out from storage, as the popup reads it: "!" when an
  enabled store needs the user (`storeNeedsYou`: a warning `activeProblem` shows, or a recorded
  sign-out; also Prime Gaming's regional site without access; also a waiting code, `hasPendingRedemptions`, which keeps the "!" until the user clears it), else the games claimed since the popup
  was last opened (`counter` minus `badgeSeenCounter`, green), else in list-only mode the games left to
  claim (`waitingGames`, blue), else a green "✓". The popup's `markBadgeSeen` clears it and stores
  `badgeSeenCounter`; an update stores it when unset, so claims from before don't count. After an update the "!" replaces the update text when a store needs the user (`showUpdateBadge`). A claim tab
  reporting a problem, or Epic or IndieGala signed out, shows "!" at once; one reporting OK outside a run works the
  badge out again (it confirms its claim before the OK, so a card's pick after a warning kept "!" until 4.3.3). Until 4.2.0 the badge kept
  the last store's count of claim tabs, which read as claimed),
  `loginState.ts`, `steamReviews.ts`, `skipRules.ts` (#152: the Settings group "Skip games",
  `SkipRulesSettings.tsx`, folded by default, under Steam while Steam is on, since only its games carry traits. Rules: a generative AI disclosure
  (`skipAiDisclosed`, effective only with the `steamApi` group), mature content (`skipMature`: any of
  Steam's content descriptors 1 to 5), the minimum rating (`steamMinPositivePercent`, moved here from Steam's
  settings) and a short list of Steam tags (`skipTags`, `SKIP_TAGS` with Steam's ids). `skipReason` reads a
  game's `traits`, what the store told: none or unknown never skips. Only Steam games carry traits so far:
  `parseSteamFreeGames` reads each search row's `data-ds-tagids` and `data-ds-descids` (missing descids means
  none), and `steamTraits.ts`' `withSteamTraits` adds, while a rule needs it, the rating (the store page's
  score, as before, now at listing time and through `fetchStore`) and the AI disclosure (one batched
  `IStoreBrowseService/GetItems` request with `include_extra_details`; `content_survey_ai_notes` is the
  developer's text; it needs `country_code`, read from the search page's `#application_config`, or it
  answers empty). A disclosure is kept while the game stays listed, a rating for a day (`ratingAt`), as the
  old gate asked at each day's claim; a failed lookup is logged and skips nothing. A Steam search tab
  (`runStoreCheck`'s fallback) sends its rows' ids and the country and no longer writes `steamGames`: the
  background stores its list with the same lookups (`storeSteamPageList`) and claims it through the same rules.
  `claimSteamGames` leaves skipped games out before stamping attempts (`withoutSkipped`, which logs "1 game
  skipped by your rules (mature content)" once a day while the line stays the same, `logActivityUnlessRecent`),
  "Claim now" too; the badge's list-only count leaves them out; problem reports
  have a `Skip rules:` line and "skipped: <rule>" per game), `background.checkSteam` (Steam is asked only while its switch is on; a 403 on the search page stores `steamRefusedAt`, opens no tab and pauses scheduled checks for 23 hours, `steamPausedUntil`; "Claim now" still asks once, and an answer ends the pause), `steamFreeLicense.ts` (how a Steam claim tab adds a free-to-keep game: the background sends the page's own free-license form with fetch in the page's MAIN world (only to the action it resolves to on `https://store.steampowered.com/freelicense/`, else "no-form"; the function is sent as source, so it stays self-contained) and answers "sent", "signed-out", "no-form" or "failed"; the tab closes only after that, and reports the claim's health. A "failed" request, or an `executeScript` that threw because its page was gone ("Frame with ID 0 was removed", #404, #423, #427: the game was added all the same), is answered "sent" when the ownership list has the game (`isSteamGameOwned`, read again after 3 s), and logged. `claimSteamGames` claims every listed game the account doesn't own (the in-library mark from `dynamicstore/userdata`, read with `cache: "no-store"`: Steam serves it with `max-age=3600`, and a cached copy kept a claimed game's card on "Claim" for up to an hour, #419, #435; a confirmed Steam claim also marks its card, `confirmedClaims.ts`' `markListedClaim`; an empty `rgOwnedApps`, Steam's answer without the session, keeps the last known marks by app id on show only, `withShownSteamMarks`, as a search tab's listing does, which has no ownership answer: an account that owns nothing answers the same, so those games are still claimed as before; an answer that lists apps decides, so a refund still takes a mark away, #426), at most once a day per game (`steamClaimAttempts`, in problem reports too) and not while Steam is recorded signed out; "Claim now" skips both. A run stops opening Steam tabs once one records Steam signed out during it (its page header). A search row whose own price is above zero (`isPricedSearchRow`, its `data-price-final`; one that doesn't read stays) is neither listed nor claimed: Steam's free search also returns a game whose free package is sold on another app's page (Train Simulator Classic for The Holiday Express's, #350, Dec 18 2026). A claim tab that finds no -100% offer on its page sends `steamClaimNoFreeOffer`, which only logs it (a sale that ended looks the same). Before 4.1.6 a game already in the stored list was never claimed again by a scheduled run. Steam's "Add to Account" submits that form and navigates, so a tab closed right after it cancelled the request (seen live Dec 10 2026, fixed in 4.1.6). `steamAgeCheck.ts` (#116): when Steam sends a claim tab to its age check (`/agecheck/app/<id>/`) instead of the game's page, the tab marks itself in sessionStorage and asks the background (`steamPassAgeCheck`) to fill `#ageDay`/`#ageMonth`/`#ageYear` with an adult's date and press `#view_product_page_btn` in the page's MAIN world; Steam then opens the game's page, whose script finds the mark and claims. Shown again, or no game page within 30 s, it reports "changed" and closes. Steam showed no age check to this machine, so the markup comes from other claimers; verified Dec 11 2026 against stand-in pages in Chromium with the built extension, not on Steam itself)), `epicGames.ts` (the curated `freeGamesPromotions` feed, product
  keys, `mergeEpicGames`), `epicStoreSearch.ts` (the store's own `/graphql` search for publishers'
  -100% sales, issue #16: full games and bundles that normally cost something; never an Android or
  iOS product, told apart only by its page slug's `-android-`/`-ios-` + 6-hex ending
  (`isEpicMobileSlug`, which the canary checks on each week's giveaways), since mobile games come
  only from the mobile source while their switch is on, #99. Epic's catalog service behind it failing with 401, 403,
  429 or 5xx (in the GraphQL error's text) is "network"; a 403 there was "changed" until 4.3.3 (#352). It also asks each offer's `countriesBlacklist`; the
  source fetches the visitor's country alongside (`epicRegion.ts`: a `HEAD` of the store's front page, whose
  `x-egs-edge-ip-country` header Epic's edge sets from the IP address; at most 5 s, never rejects, null when
  missing), and a sale blocked there is listed with `unavailable: true` (#153: Pinlody Midnight Gold, blocked in
  BR, DE, RU, AU and KR). Verified Dec 13 2026 in Chromium through German and Brazilian exits: Pinlody Midnight Gold
  and Wondering Heart (#160) were marked, and from Slovenia neither was. `mergeEpicGames` carries the mark to the curated entry of a game both list) and
  `epicMobileGiveaways.ts` (the weekly free mobile games from the mobile store's discover page, one
  offer per platform, titled "(Android)" / "(iOS)"; iOS is EU-only, so a claim tab finding no "Get"
  on an iOS giveaway logs it instead of reporting "changed") — both merged into Epic's list while
  effective (`resolveEpicExtras`) by `epicExtras.ts`: each source (the search, each mobile platform)
  on its own, within 15 s, alongside the curated feed, which is stored first, with the last listing's games still on by
  their end date (`storedGamesStillOn`), since this week's list was mostly the search's and the curated list alone hid
  them during every check; a failed one never costs the curated list or the other sources, keeps its own last games on
  show (`keptFromFailedSources`: the search's carry `epicSale`, a mobile store's its `mobilePlatform`; never claimed on
  that run's word, and every source's when its settings can't be read), and is thrown afterwards, named, so Epic's health shows it,
  `gogGiveaway.ts` (only the giveaway status's 200 decides the listed game's `claimed` mark: a 401, which the worker's
  request can get without the cookie, or a 404 keeps the mark the list had for the same link and title, a confirmed
  claim's included (`withKnownGogMark`; `getGogGamesList` and `gog.content.ts` both write the list through
  `storeGogGiveaway`, an `updateStorageItem`); a game marked claimed gets no claim tab),
  `indieGalaGiveaway.ts` (IndieGala claims like Epic's: `indieGalaGames` is only the
  popup's list. A freebie is done once its claim tab reports `ok` or `added` (`indieGalaClaimResult` →
  `indieGalaClaimed`, by slug, pruned to what's listed), which also marks it `claimed` ("In Library") in
  `indieGalaGames` when the list is written and when its tab reports (`withIndieGalaClaimStatus`; only a mark,
  never read for claims). Any other listed freebie is claimed again at most
  once a day (`indieGalaClaimAttempts`), and none while IndieGala is recorded signed out. IndieGala's
  `login` answer (HTTP 200 `{"status":"login"}`) records signed out, stops the run's remaining tabs
  (`claimGames`' `shouldContinue`) and clears all attempts, so the first run after signing in claims them
  all; "Claim now" skips the day and the signed-out gate. Every outcome goes to the activity log. Once
  the account is known signed in, the background lists the freebies without its cookie: IndieGala's IP check
  locked accounts over that request (#557). Its
  freebies page answering 404 is "network" (the site down, as on Dec 9 2026), not "changed", so no
  fallback tab opens; a 404 anywhere else stays "changed". Before
  4.1.4 the popup's list also decided claims and was written before claiming, so a freebie listed while
  signed out, or whose claim failed, was never claimed),
  `primeClaimChecks.ts` (Prime Gaming's claim warnings. A claim tab reports its own end (`primegaming.content.ts`'
  `reportHealth`, with the offer's address, since Amazon moves the tab): OK, "unfinished", or "action" with
  `healthPrimeLinkAccount` on Amazon's linking page. The run reports what a tab can't: an offer still unclaimed
  5 minutes or more after its try, and one whose lookup says `missingRequiredAccountLink`, which a scheduled run then
  leaves alone; "Claim now" opens it, since the user links the account on that page. A GOG offer waits while GOG is on
  and recorded signed out, unless it ends within 3 days or has no end date: then its code goes to the pending list.
  A warning's `game` is `<slug>/dp/<item>` (`primeOfferKey`); each try gets one report at most
  (`primeGamingClaimReports`), a link warning the user dismissed stays away for that offer, and an OK resolves only its
  own offer's warning (`recordHealthOk`'s `onlyFor`).
  Only `false` was ever seen live for `missingRequiredAccountLink`),
  `primeGamingGiveaway.ts`, `primeGamingApi.ts` (background Luna GraphQL lookup: Prime Gaming is
  checked without opening a tab, signed-out / no-Prime accounts included; the claims-page tab
  is only a fallback. A signed-out answer still carries the offers, without claim state, and they are
  listed, so list-only mode shows them; the canary checks that), `legacyGamesRedeem.ts` (Legacy Games promo-form helpers),
  `optionalAccess.ts` / `runtimeContentScripts.ts` (optional host access — see `wxt.config.ts` below),
  `network.ts` (`fetchWithRetry`: every background store request goes through `background.fetchStore`, which gives it 60 s, retries included, when the caller sets no limit of its own: a request that never answered held a run open for good, #134. `assertStoreOk` reads 429, 5xx, 407 (a proxy on the user's side asking for its login, #381) and 403 as "network": a 403 is a rate limit or bot check refusing this browser for now (Steam's search page and IndieGala's freebies page, #166, #168), so it waits out the grace (`StoreRefusedError`, a `NetworkError`), but unlike other network errors still opens the store's fallback tab, which a real browser may get through (once that tab lists games, `settleRefusedCheck` records the check OK, #495); only Luna's GraphQL keeps 403 as "changed", since there it means the Origin rule failed),
  GOG codes: `gog.content.ts` redeems a handed-over code; signed out, it keeps the code with a reason and goes on once the
  session is there (10 minutes), and after a code GOG didn't take it watches for the user finishing by hand.
  `readRedeemRefusal` reads GOG's English refusals (used, expired, country). The Android app runs the same script (`CodeRedeem.kt`),
  `storageQueue.ts` (`updateStorageItem`: one key's read-modify-write, one at a time per key. Every shared
  list changes only through it, in the background: `epicClaimed` (an Epic claim tab sends `epicClaimed`),
  `epicUnavailable`, the claim attempts, `indieGalaClaimed`, `indieGalaGames`' marks and `pendingRedemptions`
  (content scripts and the popup call `addPendingRedemption` / `removePendingRedemption`, which send
  `pendingRedemption`; the background uses `savePendingRedemption` / `dropPendingRedemption`; a script writes
  itself only when the background doesn't answer). Overlapping writes from tabs and runs lost claims and codes
  before; PRs #109 and #110 found them, fixed Dec 2026),
  `health.ts` (per-store last-check health shown in the popup's `HealthStatus` and as a red "!" badge:
  "network", "changed" — a store no longer matches the extension — "captcha", "action" (Epic's
  content gate or Cloudflare's check waits for the user, see `epicPageState.ts`), or "notFree" (an
  Epic checkout's total cost something, see `epicOrderTotal.ts`); throw
  `StoreChangedError` where a response has an unexpected shape, never fail silently. `activeProblem`
  is the one rule for what is shown, in the popup's warning, the "!" (after a run, or on a claim
  tab's report) and a problem report's active problem: every problem at once, except "network",
  shown only once the store has been failing with network errors for `NETWORK_PROBLEM_GRACE_MS`
  (20 h, so a daily run failing two days in a row shows it on the second), or never had an OK (one
  run's timeout and IndieGala down for 8 h on Dec 9 2026 were reported as problems), and a claim tab's
  missing buy button ("changed", `healthEpicGetButtonMissing`, sent for no buy button or one with an unknown
  label), shown only once its streak has lasted `MISSING_BUTTON_GRACE_MS` (2 h), whether or not the store ever
  had an OK (a fresh install's first claims, minutes after a first sign-in, found no buy button and claimed fine
  half an hour later, #209, #227), and a list check's "changed" from a store that worked before, shown only once it has
  lasted `ODD_ANSWER_GRACE_MS` (2 h): GOG and Steam served one odd page minutes after a good one (#474, #475, #485).
  A claim tab's "changed" still shows at once. Such an error's `since` is when its streak began (its `at` for records saved
  without `since`, as 4.3.1's were). For "network", `recordHealthError` keeps the stored one while the last error
  is an unresolved "network", and starts over after an OK or another problem. A missing buy button keeps it at any
  age while the last error is an unresolved missing buy button (if Epic's markup changes for good, every claim fails
  and no OK comes). After an OK it keeps it only while that missing buy button is less than `MISSING_BUTTON_STREAK_MS`
  (72 h) old: other games' claims record OKs, and a game is tried again a day later. A `since` after its `at` (the
  clock set back) is shown at once. A problem report still lists one not
  shown yet ("not shown yet: network at …, failing since …"; "never OK; not shown yet: …" without an OK), and one set aside ("set aside at … (dismissed)"; the other reasons read "game no longer listed", "update", "store off"). Every health write goes through `updateStorageItem`. A claim error from a claim tab stores its `game` (`claimGameKey`: Epic's product key or Steam's app id, from the tab's address). Epic's
  "captcha" dialog offers "Try again", the background's forced Epic-only `retryEpicClaim`; so does
  "unfinished", a claim tab that did not get to the end: `popupText.ts`'s `canRetryClaim` covers
  captcha, action and unfinished, and the dialog adds a "Keeps happening? Report it" line under
  the buttons; other warnings lead with "Report a problem". The dialog closes from a × beside its title, and its two
  buttons share one row in equal halves (a third, "Close", wrapped onto a row of its own at 360 px). A claim-stage warning clears when a later
  claim tab reports OK, is set aside (below), or (`clearSettledEpicClaimWarning`, #99) when an Epic run whose sources all
  answered finds every listed game in `epicClaimed` or `epicUnavailable` and no Epic product tab open: then no tab will
  ever report, so it records the claim stage OK and logs it; only a warning that is up is cleared, and never
  "notFree", which stays until a claim tab reports OK, another problem replaces it (from 4.3.2 that can be a
  missing buy button, which its grace keeps hidden, so no warning shows meanwhile) or it is set aside. A listed game Epic sells (`priced`, or `notFree` at the
  checkout) is never settled, so while it is listed an older "unfinished" or "changed" warning also stays until a
  claim tab reports OK or it is set aside. A warning can also be set aside: the record gets `dismissedAt` and `dismissedWhy`
  (`dismissed`, `gameGone`, `update` or `storeOff`), and `activeProblem` hides an error recorded at or before
  `dismissedAt`, so one recorded later shows at once; `recordHealthError` drops both fields, so a clock set back
  can't hide a new error. Set aside is never an OK: it leaves `lastOkAt` and the
  network and missing-button streaks alone. Records without these fields read as before. `setAsideHealth`'s
  `onlyIf` is asked about the error stored at the key's turn in the queue, so an error recorded after a rule or
  Dismiss decided stays shown. Four rules do it, each
  logging a line when it set something aside; all but the update rule then work the badge out again outside a run. After each Epic or Steam listing, list-only runs included,
  `setAsideStaleClaimWarning` sets aside a claim warning whose `game` is no longer listed or is settled (Epic:
  claimed, in `epicUnavailable` or marked `unavailable` by the search, `epicListingKeys`; Steam: claimed), only while
  the stored warning still names that game, and logs the game; it skips a game whose Epic tab is open, a warning without a
  `game`, and a listing where an Epic source failed, and a failure of its own is logged, never thrown. After an
  update (a reload of an unpacked build too), `setAsideClaimWarningsAfterUpdate` sets aside Epic's, Steam's and Fab's
  claim warnings. When a store's switch
  goes off, `handleStoreSwitchOff` sets aside both stages of that store. The dialog's "Dismiss" button
  (`dismissHealthWarning`) sets aside both stages of its store, up to the time of the warning it showed),
  `scheduling.ts` (the check rule: `isCheckDue` is true when `isScheduleDue` says so or an upcoming Epic game's start
  has passed since `lastOpened`, counted from its start + 1 minute (`hasEpicGameUnlockedSince`). A periodic frequency is due
  `PERIODIC_CHECK_SLACK_MINUTES` (5) short of its period, since the alarm fires seconds early and an exact
  comparison skipped about one check in three (#384). The unlock check: `scheduleUnlockCheck` (background, after every
  run, at every service-worker start in `initializeAlarms`, and on Auto-claim and frequency changes) sets the one-shot `EPIC_UNLOCK_ALARM` (`epicUnlock`) from `nextUnlockCheckAt`, at the
  soonest upcoming `startDate` + 1 minute + a random 0 to 5 minutes, so browsers don't all ask Epic at once; a game
  still listed as upcoming after its start (a lagging feed) is asked again 15 minutes later, up to 1 hour after
  `startDate`. It never moves a pending future alarm later, and is cleared with Auto-claim off, on browser-start
  frequency, with Epic claiming off (Epic is listed even then) or with nothing upcoming. `handleUnlockAlarm` takes
  the same lock as a scheduled check and retries in 5 minutes when a run (Claim now included) is going. It runs a
  check only while an upcoming Epic game is in its unlock window (`isEpicUnlockWindowOpen`: from 1 minute to 1 hour
  after `startDate`); otherwise a run already listed the game or Epic is off, and it only sets the next alarm or
  clears it. A scheduled check never starts
  while one is (#346). Also the first-claim wait: a fresh install claims nothing for
  `FIRST_CLAIM_DELAY_MINUTES` (30), so the user can sign in to the stores first. `handleInstall` stores
  `firstClaimAt`, sets `welcomePending` and creates the one-shot `FIRST_CLAIM_ALARM`; `checkAndClaimIfDue`
  returns while `isFirstClaimWaiting` (no `lastOpened`, `firstClaimAt` in the future; a corrupt value
  never blocks). `handleFirstClaimAlarm` retries in 5 minutes while a run is going. Otherwise it clears
  `firstClaimAt` and runs `checkIfActiveAndDue`, so with Auto-claim off it ends the wait and claims
  nothing until the switch goes on. `initializeAlarms` re-creates a lost alarm while `lastOpened` is
  unset and `firstClaimAt` is a valid date: at that time, or a minute from now when it has passed
  (Firefox keeps no alarms). Any run that reached a store, "Claim now" included, ends the wait through
  `endFirstClaimWait`: it clears `firstClaimAt`, `welcomePending` and the alarm, and stamps `lastOpened`
  only if unset. It does nothing unless a wait is on (`firstClaimAt` set, or `welcomePending` still
  true after the alarm cleared `firstClaimAt`), so existing users' runs change nothing. Install stores
  `epicSalesCheck` false unless a choice is stored (4.4.2: a new user gets only Epic's own free games; with nothing stored it stays on, as for
  everyone who installed earlier). It only
  lists Epic's games, extras included (`listGamesAfterInstall`, never claims): Steam is left to the first run),
  `welcome.ts` (`WELCOME_URL`, the website's setup page with `?welcome=1` that install opens in a tab, and only that tab carries the flag; `SETUP_URL`, the same section without it, for the popup card's "How it works" link; `welcomePending`,
  which the popup's `WelcomeCard` — chosen before every other prompt by `sponsorPrompt.ts`'s
  `choosePrompt` — shows until answered or the first run; `popupText.ts`'s `firstClaimLabel` words when
  the first claim runs),
  `recheckLogins` (a background message the popup sends on opening, in `background.ts`: sign-in only,
  for GOG, IndieGala and Prime Gaming that are effective and not yet known signed in, since IndieGala's
  and Prime Gaming's store pages have no content script that sees a session on every page, and GOG's
  sees it only once the user visits gog.com: `gog.content.ts` asks `readGogSession` on every gog.com page
  load and records the answer (the status from gog.com itself: 401 or 403 signed out, 200 or 404, no
  giveaway, signed in; anything else nothing), so the popup's "Log in" link settles GOG (#120, verified
  live Dec 12 2026 in Chromium, signed in and out). It records only `true`, because a
  worker's request may lack the cookie and a negative proves nothing; Prime Gaming also records its
  membership, `true` when the lookup finds Prime and `false` for a signed-in account without it. It
  writes no game list, health or `lastOpened`, opens no claim tab and claims nothing; it is throttled to once
  per 2 minutes (`loginRecheckAt`) and skipped during a run. For 10 minutes after a popup "Log in" link opens
  (`SignInNotice`, `LoginStatus`: `loginState.ts`' `markLoginLinkOpened`, storage `loginLinkOpened`, `{platform, at}`)
  every opening rechecks that store alone, until it is recorded signed in: a sign-in takes less than 2 minutes, and
  Fab's "Log in" stayed after one, Dec 21 2026). Prime Gaming is rechecked while recorded signed in
  without Prime too, since the user may have switched to an account with it (#185). Its Prime part (`recheckPrimeLogin`) stores the
  country's Luna site when Amazon sends the lookup on to one without access (`missingLunaRegionalHost`, whose
  hidden tab opens at most once a day), so the popup asks for it before any run (#164, #158). A lookup that fails
  while a site without access is stored offers that site again with no tab: the failure is most likely the redirect
  to it, and a fetch that sees no redirect proves nothing. A `luna.amazon.com` answer that says signed out while such
  a site is stored, in a run's check or this recheck, records no sign-out and runs the same daily tab
  (`dropLunaSiteIfNotRedirected`, the shared `primeGamingRegionCheckedAt` stamp): when it stays on `luna.amazon.com`
  after a 5 s settle (`findLunaLandingHost`, `LUNA_LANDING_SETTLE_MS`), Amazon no longer sends this browser there, so
  the site goes, with its "Allow access" prompt and "!", and the activity log says so; a Luna site of a country the user has
  open in a tab answers it first (`recheckOnOpenLunaSite`, from a signed-out or failed `luna.amazon.com` lookup: after
  "Log in" the session is there, #454, #459, #470); switching Prime
  Gaming on runs it at once (`handlePrimeSwitchOn`, from `storage.onChanged`, outside the throttle), and so does
  allowing the stored country's site (`handleLunaSiteGranted`, from `permissions.onAdded`, after a recheck still
  going; #405). `primegaming.content.ts` records a sign-in its page shows on any visit (`recordSignInFromPage`,
  only `true`: a luna.amazon.com page shows signed out while the session is on the country's site). Verified Dec 14 2026 in Chromium and Firefox 162 through a German exit, signed
  out: "Allow access" for luna.amazon.de showed about 20 s after the switch; 4.2.0 showed nothing. A store's "Log in" link only opens its
  sign-in page, never starts a claim; `popupText.ts`'s `loginDisplay` has an `unchecked` state (no
  answer yet, worded without alarm) apart from `signedOut`,
  `uninstallPage.ts` + `lifecycleUrls.ts` (`setUninstallPage` sets the uninstall address on install, update and browser start, since Firefox forgets it on restart: `svitspindler.com/uninstall?extension=Free+Game+Claimer&v=…&browser=…&lang=…&installed=…`. `installedOn` (UTC date) is saved at install in `storage.local`; an updating user has none, so `installed` is left out. The Firefox build sends only `extension`, `v` and `browser` (Mozilla's technical-data consent rule). A refused address is logged, never thrown; its `lang` is the browser's UI language, which the uninstall stats read),
  `siteLanguage.ts` (`withSiteLanguage`: every other svitspindler.com link the extension opens (welcome tab, How it works, What's new, Donate, Contact, the milestone card) gets `lang=<catalog>`, the popup's catalog as BCP 47 (`zh-CN`, `es-419`), so the website opens in the popup's language. Applied where the link is used, not in the constants, since it reads `browser.i18n`. Left out on Firefox (the same consent rule) and for the English catalog, which is the fallback for untranslated languages: the website then reads the browser's language. Existing parameters stay first, a `#section` stays last),
  `epicAccountSelect.ts` (#567, the setting "Sign in automatically", default off, needs the `epicSignIn` group). Epic's
  tokens last 8 hours and are renewed only while its `EPIC_SESSION_AP` cookie exists; some sign-ins get it as a session
  cookie, gone when the browser closes, while the account stays remembered for 13 months. Epic's sign-in page then shows
  "Welcome back", and a click on the account signs in without a password or captcha (seen live Dec 30 2026, Chrome and Firefox).
  A run with a game to claim, or a card's Claim, that finds Epic signed out calls `signInToEpicAgain`: one background tab
  at `EPIC_LOGIN_URL`, where `epicSignIn.content.ts` clicks the account, only in that tab (`epicSignInTask`, by tab id).
  The store page it returns to records the sign-in, which ends the wait, and the run claims what is left. A store page
  that finds no sign-in sets Epic's `EPIC_AUTH_SKIP` cookie for 30 s, and until it expires the store looks for none
  (read live Dec 30 2026); the claim tab that found the sign-out has just set it, so the sign-in tab's store page is
  loaded once more after 32 s (`waitForEpicSignIn`; the offline store does the same). When
  Cloudflare's check covers that page, the claim tab reads the sign-in instead, or shows the user the check there. Live on
  Dec 30 2026 that check came after every sign-in in a background tab (3 in Chrome, 1 in Firefox, and once in Chrome
  without the extension) and after none in a tab in front (4, without the extension), all in driven browsers. How often
  users get it is unknown; the extension doesn't work around it.
  One sign-in per run; a claim tab that still finds a sign-out counts as a failed try. A sign-in tab in front stays open. With several
  accounts it takes the one the user last clicked on that page (`epicChosenAccount`), never a guess. Not after the user
  signed out themself (`epicUserSignedOut`, seen on `/id/logout`), and a failed try waits 12 hours
  (`epicSelectFailedAt`) unless the user started the run. The extension never handles a password; account ids stay in
  storage and are in no log or problem report. Switching it off clears
  the chosen account and the failed try; only a sign-in clears the user's own sign-out,
  `captchaNotice.ts` (while a captcha waits, epic.content.ts shows a banner at the page's top edge
  and marks the tab title; both go when the captcha does or the script gives up),
  `epicPageState.ts` (what an Epic claim tab shows: "Get", "In Library", a signed-out store (the
  header's `isloggedin="false"`, read before any gate: there "Get" only leads to Epic's sign-in page,
  which ends the script, and the date-of-birth gate is the signed-out one, so the tab sends
  `epicClaimSignedOut` and closes; the background records Epic signed out and drops that game's
  `epicClaimAttempts` entry so the first run after sign-in claims it; a run stamps each game's attempt only as its tab opens (`claimGames`' `beforeOpen`), so the games after a signed-out tab, never opened, aren't held for a day either. A scheduled run opens no Epic tab while Epic is recorded signed out, except one claim tab every 12 hours (`EPIC_SIGN_IN_RECHECK_MS`, only when a game is left to claim). As that tab opens (`beforeOpen`) the run stamps `epicSignInRecheckAt` and clears the stored sign-out, so the tab's own header decides whether the run goes on, and a run that list-only mode stops before any tab opens spends no check: Epic's store tokens last 8 hours and a page load renews a "remember me" session (seen Dec 20 2026 on a copy of the test profile, whose tokens had expired a day before: new ones 2 s into the first page, recorded signed in), so a stale sign-out kept Epic unclaimed until the user visited Epic (#430, #436). What records that first sign-out is unknown), one of Epic's full-screen
  content gates — date of birth, age verification, parental PIN; `#btn_age_continue` is gone —
  Cloudflare's "Just a moment..." check, another buy-button label, or nothing; Cloudflare's check goes to
  the user and holds Epic's track, as a captcha does, and the claim goes on once "Get" shows. A content gate
  (not the region gate) leaves the track: the tab sends `epicGateWaiting`, the run's wait for it returns
  "released" (the slot is given back, no spacing stamp) and the next game goes on. Once the user passes the
  gate, the tab asks for its turn (`epicCheckoutTurn`) before clicking "Get", under a banner (`epicTurnNotice`:
  the claim goes on by itself); with no answer, an error or after 15 minutes it clicks anyway, since no free game
  is skipped for pacing. While a gate tab holds the slot, `watchGateCheckout` watches it with the keep-alive tab
  wait (15 minutes, renewed for each turn). A tab at a gate sends `epicGateWaiting` again every 20 s
  (`GATE_HEARTBEAT_MS`), which keeps the worker awake and lets a restarted one learn its gate tabs again. Each
  report says whether the tab has been visible, whether an answer said it was shown (`wasShown`; the answer's
  `place` is "shown" or "queued"), when the gate was first reported (`since`) and the warning's note. A restarted
  worker brings a tab forward only if it was never shown and never visible: Chrome slows a hidden tab's timers to
  about one a minute, so the worker can stop between two reports. A report also records the gate's "action"
  warning again when a later game's OK cleared it (`keepGateWarning`, health's `recordWaitingWarningAgain`), never
  over a newer error, shown or in its grace, and never one the user set aside that covered `since`: Dismiss covers
  gates that began by the warning its dialog showed (the popup sends its `at`), the store's switch going off all
  gates until then, and a rule's set-aside is about another game's warning and covers none. Over a resolved missing
  buy button it keeps that error as `coveredError`, so the button's 72 h streak goes on. Dismiss and the switch going
  off also put the gate tabs they covered in `gateWarningsSetAside` (by each tab's `since`, `gateWarningSince`): the
  answer then says `isWarningSetAside` and the tab stops sending `since`, so neither a later error nor a restarted
  worker brings the warning back. One Epic tab that needs the user is in front at a time, the others queue
  (`tabInFront`, `tabsToShow`, changed one at a time through `changeFront`, whose tab calls give up after 5 s so a
  hung one can't hold up the rest): a gate tab at its gate, or a claim tab that asked `bringTabToFront` for a
  captcha or Cloudflare's check (`tabsAtCheck`, with the host and path of the page it asked from). The next is shown
  when the one in front stops needing the user: a gate tab asks for its turn or leaves its page (`epicGateLeft`), or
  a check tab closes. A check tab the user took to another page says nothing (no `epicClaimPageLeft` while a captcha
  waits or before "Get"), so whenever the tab in front holds up another, and before a queued tab is shown,
  `isStillWaitingForUser` reads its address: closed, no longer waiting, no answer in 5 s, or (a check tab) on another
  host and path, it is passed over. Host and path, not a page load, since Cloudflare's check reloads its own page.
  A queued gate tab's 10 minutes start when it is first visible, at most 30 minutes from its gate; a queued
  captcha's 10 minutes may pass unseen and end in the "captcha" warning with "Try again". `showStalledCheckout` answers "left" while the selected tab waits for the
  user; anything else is reported with
  `describeEpicPage`'s note, never the page's body text (with the page's language when it isn't English). A page with
  no buy button at all (`unknown`) is reloaded once (`claimResume.ts`), with nothing reported and the tab left open
  (never a page Cloudflare's check just reloaded: that one reports, so a check between reloads can't loop). A reload
  that throws, or leaves the script running for 30 s, reports as before with `reload did not happen`. The reloaded
  page waits `LOADING_TIMEOUT_MS` (45 s) and, still without one, reports "changed" with `after a reload` in its note;
  every other health report it sends carries it too (an OK for a game already in the library, a gate or Cloudflare's check, a captcha), a checkout's after its labels, where a long trace can't push it out
  (`…; labels: built-in; after a reload`). The no-buy-button note also lists the purchase box's
  (`section[class*="_sidebar_"]`) button labels, up to 4, without digits or currency signs
  (`purchase area: "Add to Cart", "Wishlist"`, or `none`). The buy
  button's "Get", "In Library", "Loading" and "Buy Now" (and the Device-not-supported dialog's text and "Continue") are
  matched in Epic's 16 store languages (`epicLabels.ts`, one set per claim step, Epic's own messages read Dec 15 and
  17 2026): a signed-in account's page can come in its language despite `?lang=en-US` (#189, #193; unverified why).
  So is the checkout's "Add to library" (`freeOrder`, Epic's `epic.purchase.action.add_to_library`, read Dec 18 2026;
  the checkout writes it in lower case; a Turkish one read as "changed" until 4.3.3, #391). The checkout's other built-in labels
  (the EU consent's "I accept", "Total", the paid ones) are English. `epicPageLabels.ts`' `withCheckoutLabels` adds what
  the checkout names itself, in any language, on each pass of Epic's and Fab's claims: its inline script carries
  `add.to.library`, `pay.now` and `i.accept` (read Dec 24 2026 in two saved checkouts). A text that is also a paid label
  is never taken for the free order or the consent. "Total" and the done text stay built in: a "Total" read off another
  row could hold a free game back, and Epic's purchase also ends on the launcher dialog or "In Library". "Buy Now" is
  `priced` (a sale that ended, #186): the tab sends `epicClaimPriced`: no warning, and the game is not settled (only the region gate settles a game), so it is tried again after its retry interval (a day, or 3 hours when it ends within a day of the attempt: `epicRetryIntervalMs`). Epic's region gate ("This content is currently
  unavailable in your platform or region.", #103/#106, read from the gate's label and text in Epic's 16 store
  languages, read Dec 18 2026: a signed-in account's page can come in its language, and a Portuguese one was
  handed to the user as a gate until 4.3.3, #302) is `unavailable`, not a gate: no one can pass it, so the tab sends
  `epicClaimUnavailable` and closes, with no banner, no tab brought forward and no warning. The background
  adds the tab's product key to `epicUnavailable` (`EPIC_UNAVAILABLE_KEY`, pruned to what's listed after every complete Epic listing, list-only runs too (`tidyEpicListing`); nothing else writes it, and the update from 4.3.0 or 4.3.1 empties it once, `shouldResetEpicUnavailable`, since their checkout reader refused free orders);
  `claimEpicGames` skips those games and those the search marked (logged once a day, "not sold in this region by
  Epic's list"), "Claim now" and "Try again" too, and the popup does not list them:
  Epic's list follows the IP address, and whether the gate follows it or the account's
  country is unverified. The popup leaves such a game out of Free Games unless it is claimed (`withoutRegionBlocked`),
  and a problem report says "not available here" (`withEpicClaimStatus`; a confirmed claim wins). A claim tab Epic sent to a `/site/` page
  (`isEpicSitePage`) is `notFound`: `readEpicLoginState` reads nothing there, since one such page said signed out
  between two claims that went through (#159), and the tab only sends `epicClaimNoProductPage` for the activity log,
  so the game keeps its attempt and is tried again tomorrow, not marked unavailable on one sighting. Epic's error page ("This content is currently unavailable.", `epic.pdp.content_gate.error.title`, matched as a whole message in its 16 store languages, since the region message starts with the same words in some) is `pageError`: it went away within minutes (#336, #386), so the tab reloads once (the buy-button reload's mark; not a page Cloudflare's check just reloaded) and, still there, sends `epicClaimPageError` for the activity log and closes, with no warning; the game keeps its attempt, so it is tried again after its retry interval. Until 4.3.3 it was handed to the user as a gate ("Back to Store")), `epicCheckoutTrace.ts` (the steps a claim
  took after "Get" — dialogs dismissed, buttons clicked, captcha, with seconds — and, when it stalls,
  what's in front: open dialogs, their buttons, the first part of the checkout frame's path, a count
  of Epic's alerts (never their text: it could name the account); sent as the
  claim's note, OK or "unfinished", also when the script throws. A page left mid-checkout sends its steps as
  `epicClaimPageLeft`, and the background reads where the tab went (`readLandedTab`, at most 10 s): Epic's sign-in
  page (`loginUrls.ts`' `isEpicSignInPage`: "Get" with a session Epic no longer accepts goes to
  store.epicgames.com/login, which redirects to www.epicgames.com/id/login, seen Dec 19 2026) is a sign-out, handled
  as `epicClaimSignedOut` (`recordEpicClaimSignedOut`), and the tab closes; anywhere else is "unfinished" with
  `landed on <host/path>`, or `tab closed`. About 28 reports since 4.0.1 ended `Get 0s > page left`, with no way
  to tell where), `epicOrderTotal.ts` (the paid-order guard, so a claim never completes an order that isn't free: `readOrder` reads only the checkout's own documents (`checkoutDocuments`): the frame at `/checkout` or `/purchase`, or, if Epic moves that path, every other frame that loaded a page (a free order read there adds `checkout at /<path>` to the claim's note), never the product page. Epic's own label decides. Epic draws "Add to library" only when its server priced the order at zero, so the order is free when an enabled button has a free label, no paid-labelled button shows anywhere in the checkout (a disabled one counts: "Pay Now" on an account without a saved payment method) and no readable "Total" row is non-zero. A "Total" row that doesn't read is ignored. Nothing outside a "Total" row is read as a price, so the security check's "IP Address: 203.0.113.73", an avatar initial or a game title can't block a claim (4.3.0 and 4.3.1 scanned every price, and an address ending in two digits read as a paid amount). A button with an unknown label is never clicked. `isStillFreeOrder` reads the order again right before the click. A "Total" row holds one price and nothing else, read a line per run between elements, not per text node:
  Epic's server-rendered React writes each value in a sentence as its own text node between `<!-- -->` marks, which
  HTML test fixtures never have (re-parsed text merges); tests of code that reads Epic's pages build them with
  `entrypoints/tests/reactDom.ts`, which cuts the text the same way. Epic shows "Pay Now" until its pricing call answers, so `completePurchase` holds the claim on a paid or unread order until the existing deadline (120 s from "Get", at least 30 s after each click) instead of refusing it. At the deadline a non-zero "Total" ends the claim with nothing ordered and the "notFree" warning (`epicClaimNotFree`); a checkout that drew only buttons it doesn't know (a reworded label, a language it lacks) is "changed" (`healthEpicOrderUnchecked`); a free click already made, a captcha waiting, a checkout still showing "Pay Now" without a paid total, or a checkout frame that drew no button with text (`isCheckoutDrawn`; a background tab's frame on Edge loaded empty, #386) is a timeout ("unfinished", with Try again). Until 4.3.3 the last two were "changed". Neither settles the game: it is tried again after its retry interval. After the free click, a paid label stops the claim, and "I accept" (the EU consent) is clicked only after that click and only while no paid label shows. The claim's note carries the order button's label with prices removed, `labels: built-in` or `labels: page`, and `lang=` when the page isn't English, and never a price. The capture build (`MODE=capture`) saves a checkout it reads free, and stops before ordering, or one held at the deadline; the captured fixtures are the tests' real pages (`ar-usd-weekly-free-security-check-free.html`). Checked live Dec 14
  2026 in Chrome, signed in to a test account in Slovenia, without ordering: Celeste's checkout read paid
  (€3.99, "Pay Now"); a publisher's -100% sale and Skull and Bones Deluxe Edition (the
  week's free game) free (€0.00, "Add to library"). A whole claim with the build wasn't run),
  `epicCheckoutMessage.ts` (Epic's own messages inside the checkout: the region message settles the game like the page's gate; "unable to download any more free games" (#523, English only) ends the claim with `healthEpicFreeGameLimit`, no "Try again", and stops the run's other Epic claims; a checkout ending on "Continue browsing" is unfinished, not changed. "TRY AGAIN" is the captcha's own button and always in the page), `epicPurchaseDone.ts` (when a claim counts as done, from Epic's purchase bundle: the
  checkout frame's confirmation text, Epic's post-purchase launcher dialog — "Get" is a quick
  purchase, and when Epic completes it at once it goes straight to "Is Epic Games Launcher
  installed?", with no checkout frame and no "It's all yours" — or the buy button saying "In
  Library"; the checkout gets 120 s from "Get" and at least 30 s after each click on its buttons. Firefox and Edge slow
  a background tab's checkout: "Add to library" took 37 and 56 s there, and some never showed in 61 s, so 4.3.2's
  daily claims there ended "unfinished" (#386). A hidden tab whose claim isn't done 30 s after "Get"
  (`CHECKOUT_STALL_MS`) sends `showStalledCheckout` once: the background selects it in its window, without flagging
  or raising the window, and when the tab sends `closeTab` while still selected it selects the tab the user was on
  first (`stalledCheckoutReturnTabs`). Only for a claim the user started ("Claim now", "Try again", a card's pick:
  `userStartedClaimTabs`), or while no browser window has focus (`windows.getLastFocused`; unknown counts as
  focused): a scheduled claim doesn't take the tab of a user who is browsing. A minimized browser still hides it,
  which the longer wait is for. The claim's note says "brought forward" or "not brought forward", and "visible"
  once the page is shown. Unverified live in Firefox and Edge),
  `diagnosticText.ts` (`scrubText`: one line, no links or e-mail addresses; `describeError`:
  message and file:line, no extension id), `claimResume.ts` (Cloudflare's check reloads the tab: a
  sessionStorage mark lets the reloaded page resume the claim; the mark keeps when the check was first
  shown, so a check that keeps reloading itself is announced once and given up after the same 10
  minutes. A page without a buy button is reloaded once under its own mark, `markButtonReload` /
  `takeButtonReload`, with the same rules: the same game's page, 15 minutes, used up when read; no mark
  written, as without sessionStorage, means no reload. The background sent its claim message to the first
  page only: it keeps waiting for the same tab to close, and paces the next claim by whether "Get" was clicked,
  as for any tab), `epicClaimEnd.ts`
  (every claim tab closes itself at the end, an unsolved captcha after its 10-minute wait too, whose
  "captcha" warning then offers "Try again"; a game whose tab is open never gets a second one, on
  any run), `claimPacing.ts` (Epic's claim tabs go one checkout at a time, on every path: scheduled runs,
  "Claim now", "Try again" and a card's pick. Each first waits for its turn in `waitForEpicTurn`, which comes
  when no other Epic checkout holds the one slot (`epicCheckoutHolder`; "opening" counts as taken), 15 s have
  passed since the last checkout ended (`EPIC_CLAIM_SPACING_MS`, from its close; capped at 15 s if the clock was
  set back), and fewer than 3 orders fall in the last 5 minutes (`EPIC_ORDERS_PER_WINDOW`,
  `EPIC_ORDER_WINDOW_MS`). Orders come from the claim tab's `epicOrderPlaced`, sent once per page after the free
  click or when the purchase is done, and stored as `epicRecentOrders` (`updateStorageItem`). `claimGames` then
  waits for each tab to close, at most 15 minutes (a tab the user closed, or one that never got its message,
  counts as closed; one still open is logged and left to the user). The 15 s run from a tab that clicked "Get"
  (it sends `epicCheckoutStarted`); one that found the game "In Library", or never got to "Get", leaves no
  stamp, only the 3 s spacing between tabs (five owned games took five minutes on Dec 12 2026). A stop reason
  (list-only switched on, Epic recorded signed out: `claimEpicGames`' `shouldContinue`) ends a wait within 3 s;
  the first game of a list asks only about list-only. Other stores' tabs open 3 s apart, not waited for, on
  their own track. While an order-window wait lasts, `epicNextClaimAt` holds its end (the earliest window-wait
  end still to come, null when none is, cleared at every worker start; the popup ignores one already past), and the
  popup's header shows "Next Epic game in 3:40" with an "i" tip, also outside a run. Each Epic claim's note
  (`reportHealth`) starts with what it waited for ("waited N s for another Epic claim", "waited 3:40 for the order
  window"), then "N s after the last checkout" whenever the last checkout ended within the order window, waited
  or not (the gap as the slot was taken), then "N orders in 5 min", joined by "; ". A gate tab's note is replaced at
  its turn by that turn's own wait, counted from its first ask (`gateTurnWaits`). The popup's "Claiming 2 of 5"
  (`claimProgress.ts`) belongs to one batch of two or more games (`claimProgressHolder`): Epic's always,
  another store's while no other batch holds it; a single game or a card's pick never takes it. `claimGames` clears it when its
  batch ends and a run start clears it; `runStatusLabel` shows it before the list-only "Checking…". The run
  clears `isRunInProgress` and `isClaiming` only after its end steps (results, notice, log line), so no run can
  start in that tail. Added Dec 2026 after users met a captcha on nearly every claim with several checkouts at
  once; whether it helps is an experiment.
  **Keep-alive rule:** Chrome ends an MV3 worker after ~30 s without an event or extension API call,
  and a pending timer doesn't count, so every long background wait makes a cheap API call every 3 s:
  `tabs.get` while waiting for a tab (a run's claim tab, a gate tab's checkout watch), `runtime.getPlatformInfo`
  during a turn wait (`pauseWithKeepAlive`), and a gate tab's 20 s report. The other way round, `tabs.onRemoved`
  wakes the worker for every tab closed in the browser, so the background listens to it only while a tab's state
  waits for its close (`syncTabRemovalListener`: wait notes, gate turns, gate tabs, captcha tabs). A restarted
  worker listens again once a gate tab's report or a turn rebuilds that state, and every start adds and removes a
  listener once, which ends a registration a stopped worker may have left. The popup's
  "Claim now", "Try again" and a card's "Claim" are answered at once (`answerMessage`), and their
  claims go on, so no message is held open for claims that can take many minutes).
  "Claim now" and "Try again" are ignored while a run is going (`isRunInProgress`). The stored `isClaiming` flag
  that disables the popup's buttons outlives a browser or worker stopped mid-run, so `clearUnfinishedRun` clears it
  (with `claimProgress`; `clearStoredEpicWait` clears `epicNextClaimAt`) whenever the background starts without a run of its own, and logs it (#134),
  `problemReport.ts` (a warning's dialog and the footer open `.github/ISSUE_TEMPLATE/problem-report.yml`
  with diagnostics: on Chrome prefilled through its address, on Firefox copied to the clipboard with nothing
  in the address, because the Firefox manifest declares `data_collection_permissions: none`. The form's
  Diagnostics field is required and its placeholder asks for the paste, so a Firefox report can't go out
  without it (until 4.2.0 a prefilled paste note was often submitted unchanged, #120, #122). Diagnostics hold
  version, browser, schedule (last run, next alarm), granted site access,
  each store's switch/login/last error with a claim tab's note, this week's games (claimed / tried /
  not tried; Epic's "claimed" comes from `epicClaimed` by product key, as `GamesList` reads it, since
  `epicGames` never carries `claimed`), the schedule line also saying `first claim at` and `first claim alarm` while the wait
  lasts, `unlock check` while that alarm is set and `list only` in list-only mode (`describeSchedule`, `describeAlarms`), then `activityLog.ts`'s recent entries as far as GitHub's URL limit
  allows; no account names or codes; keep its field ids in sync), `activityLog.ts` (last 30 entries, background-only:
  each run's per-store outcome, claim tabs that got no answer and where they were, each claim tab's
  outcome, Epic claims skipped, installs/updates and browser starts; page addresses without their
  query; `logError` adds background errors nothing else records — uncaught ones, unhandled
  rejections, a message handler's, failed start-up steps — once an hour per error, read from the log
  itself since an idle MV3 worker loses its memory)
- `wxt.config.ts` — manifest, permissions, browser targets. `@/*` aliases the project root.
  `declarativeNetRequestWithHostAccess` exists only so the background lookup can send Luna's
  Origin on its own GraphQL request (Luna rejects the extension origin with 403); it carries no
  install warning, so it stays required.
  **Optional host access** (new hosts go in a group, not `host_permissions`; never gate a feature on its flag alone): [docs/optional-host-access.md](docs/optional-host-access.md).

## Conventions

- **Path alias:** import via `@/entrypoints/...` (mapped to `wxt-dev-wxt/`).
- **Immutability:** create new objects/state rather than mutating in place.
- **Commits:** prefer Conventional Commits (`feat:`, `fix:`, `refactor:`, `docs:`, `chore:`).
  History is mixed (many bare subjects), but new work should follow the convention.
- **PR workflow:** feature branches (e.g. `feat/<topic>`) merged via PR as **one squashed commit**
  (`gh pr merge <n> --squash --delete-branch`), so main has one entry per change. The squash
  subject is a Conventional Commits message for the whole change, ending in `(#<n>)`.
- **Translations:** `public/_locales/<catalog>/messages.json`, 19 catalogs (ar, cs, de, en, es, es_419, fr, it, ja, pl,
  pt_BR, ru, sk, sl, tr, uk, vi, zh_CN, zh_TW). A new key goes in all of them, with a `description` in English's; run `npx wxt prepare`
  after. `localeParity.test.ts` checks each against English. Count messages have `_one` and `_other`, plus the
  forms a language adds (Polish `_few`/`_many`, Slovenian `_two`/`_few`; see the plural note above). Slovenian (Dec 12 2026) addresses the user formally, as Chrome's and Firefox's do.
- **Current users (20,000+):** every change keeps `RELEASING.md`'s rules: no new required permission, host or
  content-script match; stored data stays readable (add a newly stored key to `release/userState.ts` once it
  ships); new settings start with today's behavior; popup changes checked in Firefox too. A release that
  changes claiming goes to Chrome at 10% for a day first unless it fixes a critical bug; other fixes go to
  everyone at once; one with only new features goes to Chrome at 10% first (`RELEASING.md`, Rollout).
- **Console levels:** Chrome lists every `console.warn` and `console.error` on the extension's Errors page
  (chrome://extensions), so they are for real failures only: a store unreachable or changed, a script error, an
  answer the extension doesn't know. A store answering as designed (signed out, no Prime, not sold here, a check
  waiting for the user) logs `console.info`. A store check's error goes through `health.ts`' `logStoreFailure`,
  which picks the level by `classifyFailure`.
- **Browser APIs:** use the `browser` namespace from `wxt/browser` (not raw `chrome`).
- Extension `permissions`/`host_permissions` live in `wxt.config.ts` — keep them minimal; new
  hosts are optional (see the `wxt.config.ts` bullet above).
