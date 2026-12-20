# Fab free assets and hidden games (4.4.0)

Date: 16 Dec 2026. Branch `feat/fab-and-hidden`, stacked on `fix/store-filter` (rebased onto main 6215e48).

## Intent

Two additions for the next release.

1. **Fab's limited-time free assets.** Fab is Epic's asset marketplace (Unreal Engine, Unity and other formats). Every two
   weeks it makes a few assets free for a limited time. Three people asked for this: #102 (from Reddit), #181 (also wants
   to choose the licence) and #239. The extension should list these assets and claim them, the same way it handles games.
2. **Hiding entries in Free Games and Claimed.** The user wants to clear entries they don't care about out of both lists.
   Hiding only changes the list: a hidden game is still claimed, still counted and still exported. Hidden entries go to a
   folded "Hidden" section at the bottom. This is not the 4.3 Hide built on Dec 14 and removed the same day, where a
   hidden game was never claimed.

## Goals

- A "Fab assets" switch under Epic Games in Settings. It is off by default and asks for `www.fab.com` access when
  turned on.
- Each run lists the current period's free assets. Unless list-only mode is on, it claims those the account doesn't own
  yet, with the licence the user picked.
- Fab behaves like every other store. It has its own chip, sign-in state, health and warnings, claim records, Claimed
  history, notifications, problem-report section and canary check.
- A Hide button on every card in Free Games (Coming next included) and on every row in Claimed. A folded "Hidden (N)"
  section sits at the bottom of each tab, with Unhide.

## Non-goals

- Fab's permanently free assets, Quixel, or any Fab listing outside the limited-time-free set.
- Skip rules for Fab (mature, AI-generated, rating). The listing data has `isMature` and `isAiGenerated`, but the skip
  rules stay Steam-only for now.
- Upgrading an asset the account already owns with another licence.
- A What's new card, store listing text or website changes. Those are release work, asked about when the release is
  prepared.
- Any change to Epic's claim code. Fab shares nothing with `epic.content.ts`, the order guard or `epicClaimAttempts`.

## Anti-goals (failure even if it works)

- **A paid order.** The extension must never add a priced offer to the library. See the price guard below. Fab's
  add-to-library may well refuse a priced offer on its own, but we don't rely on that.
- **A Fab problem that shows up as an Epic warning,** or that stops Epic's claims.
- **Fab assets appearing for users who never turned Fab on,** or a user turning Fab on and seeing nothing because an
  old chip selection hides it.
- **Hiding that changes claiming.** A hidden game behaves exactly like a shown one in every run, in "Claim now" and in
  notifications.

## Constraints

- No new install-time host (`release/manifestGuard.ts` fails the build). `https://www.fab.com/*` is a new optional
  access group, `fab`. Fab has no content script: the background runs each call in the fab.com tab it opened.
- A feature is effective only when its flag is on and its access group is granted, in the background and the popup
  alike.
- New claim code goes to Chrome at 10% for a day first (`RELEASING.md`, Rollout). The release gate (`live-claim: PASS`) still
  applies to the version-bump PR.
- Every catalog must carry every new English key (`localeParity.test.ts`). There are 17 catalogs on main.
- Popup text stays short: no hint lines under settings, and an info tip only where needed. No pill badges. No em dashes
  in any user-visible text.

## Approaches considered

- **A. Fab as its own store in the code, shown under Epic Games in Settings (picked by the user).** It gets its own
  `Platforms.Fab` and its own list, chip, health, sign-in state, records, attempts and problem-report section. Epic's
  claim code is untouched, a Fab failure is reported as Fab, and the 10% rollout covers only new code. This needs the
  most plumbing (see "Touch points").
- **B. Fab as an Epic extra, like the Android and iOS giveaways.** Fab assets would merge into Epic's list as
  "Epic Games · Fab" and use Epic's records and attempts. It's less code. But assets couldn't be filtered apart from
  games, Fab failures would show as Epic's health, and claims would sit next to the order guard that broke in 4.3.0.
- For hiding there was one sensible way: bring back the Dec 14 storage and UI (`git show 1cb95bf^`) without the part
  that skipped claims, and extend it to Claimed.

## Fab: what is verified (signed out, 16 Dec 2026, this machine's IP)

- `GET https://www.fab.com/i/blades/free_content_blade` answers JSON without signing in:
  `{ isLimitedFreeContent: true, url: "/limited-time-free", title, tiles: [{ listing }] }`. Right now it has 3
  listings: Inspection System Pro by Moonville, Frostscape and VLGS 2D Sidescroller Framework.
- Each `listing` has `uid`, `title`, `thumbnails[0].images[]` (widths 144 to 1280), `user.sellerName` and
  `licenses[]`.
- Each licence has `slug` ("personal", "professional"), `name`, `offerId`, `group` ("standard") and `priceTier` with
  `price`, `discountedPrice` (0.0 for these), `discountEndDate` ("2026-12-29T14:59:00Z") and `currencyCode` (EUR here,
  which follows the visitor).
- The blade's `title` is display text ("Limited-Time Free (Until December 29 at 9:59 AM ET"). Don't parse it: take the
  end date from `discountEndDate`.
- `GET /i/listings/<uid>` answers without signing in. It carries the same `licenses[]` plus `availableInEurope`,
  `isMature` and `isAiGenerated`.
- `GET /i/users/me/listings-states?listing_ids=<uid>` answers **401** signed out. A public userscript reads
  `[{ uid, acquired }]` from it signed in.
- The page at `/limited-time-free` lists the same three listings.
- Claiming, from public userscripts and not yet seen by us: `POST /i/listings/<uid>/add-to-library` with a form body
  `offer_id=<licence offerId>`, headers `x-csrftoken: <fab_csrftoken cookie>` and `x-requested-with: XMLHttpRequest`,
  and the page's cookies. The CSRF cookie is readable from `document.cookie`.

## Fab: what is verified (signed in, 20 Dec 2026, `release/fabProbe.js`)

The user ran the probe on www.fab.com in Chrome 159 and Firefox 162 (macOS), each profile signed in by hand. Both runs
answered the same way.

- **A1, verified.** `fab_csrftoken` is readable from `document.cookie` (the session cookie itself is not). Sent as
  `x-csrftoken` with `x-requested-with: XMLHttpRequest`, the POST went through.
- **A2, verified.** Signed in, `GET /i/users/me/listings-states?listing_ids=<a>&listing_ids=<b>&listing_ids=<c>`
  answers 200 `application/json`: an array with one item per id asked, each `{ uid, acquired, entitlementId,
  wishlisted }`. Signed out it answers 401 (16 Dec, above).
- **A3, verified.** `POST /i/listings/<uid>/add-to-library` with a form body `offer_id=<offerId>`
  (`URLSearchParams`, so `application/x-www-form-urlencoded`), `credentials: "same-origin"` and `redirect: "manual"`
  answers **204** with an empty body, not redirected. `listings-states` read right after says `acquired: true`.
  The licence sent was `professional`.
- **A4, no terms answer seen.** The POST went straight to 204 in both browsers. Whether either was its account's
  first Fab claim isn't known, so an unknown answer stays `failed` with its status, and there is no `terms` outcome.
- **A5, not seen.** No call was challenged: `cf-mitigated` was absent on every answer. The header stays Cloudflare's
  documented one, unverified here.
- **Prices.** A permanently free listing reads `price: 0, discountedPrice: null`; a limited-time free one reads its
  price and `discountedPrice: 0` (Inspection System Pro: 37.48 and 112.45 EUR, both discounted to 0). Some listings
  are free in one licence only (personal 0, professional 9.36). So the guard, `discountedPrice === 0` as a number,
  passes the period's assets and never a permanently free one, and the fallback to the other free licence matters.
- **Repeat claims.** Both runs claimed the same permanently free asset, and Firefox's read, 67 s after Chrome's
  claim, still said not acquired. Either the two profiles were signed in to different accounts, or the read lagged
  across sessions; then a second POST for an owned asset also answered 204. Either way a repeat POST costs nothing,
  and `fabClaimed` keeps the extension from sending one.

## Fab: design

### Settings

Under Epic Games, after iOS games, in the same `sub-options` block:

```
Epic Games              [on]   (health) (login)
  -100% sales           [on]
  Android games         [off]
  iOS games             [off]
  Fab assets            [off]  (health) (login)    <- trailing, only while on
    Licence  [Professional v]                      <- only while Fab is on
```

- The switch is `fabCheck`, off by default. Turning it on requests the `fab` group through
  `access.setWithAccess("fabCheck", …)`. A refused request shows `accessRequestFailed`, as the other sub-switches do.
- Fab is effective only when Epic Games is on, `fabCheck` is on and `fab` is granted. This matches
  `resolveEpicExtras`, and the sub-switches aren't shown while Epic is off. *(Our call: it follows from "under Epic
  Games". Someone who wants only Fab would have to keep Epic on.)*
- The licence select, `fabLicense`, stores `"professional"` (the default) or `"personal"`, shown with Fab's licence
  names. It uses the `ReviewThreshold.tsx` select pattern. There is no hint line. *(Our call: Professional is the
  default because it allows more uses and costs nothing extra while the asset is free.)*
- **Existing chip selections:** `visiblePlatforms` and `claimedVisiblePlatforms` store an explicit list once a user has
  clicked a chip, so a new store's chip would start off. When Fab is switched on, add `Fab` to both stored lists if they
  exist. Users who never clicked a chip keep the default, `ALL_PLATFORMS`, which will include Fab.

### Access

- `optionalAccess.ts`: add the `fab` group (`["https://www.fab.com/*"]`) and `fabCheck: ["fab"]` in
  `TOGGLE_ACCESS_GROUPS`. The group's host permission is also what lets the background run code in a fab.com tab.
- No content script and no `RuntimeScriptId` entry. After `npm run build`, check that `dist/chrome-mv3/manifest.json`
  has `www.fab.com` only in `optional_host_permissions`.
- Card images load from `media.fab.com` through `<img>` and need no permission.

### Listing (background, every run)

- `utils/fabGiveaway.ts`: `parseFabFreeContent(json): FreeGame[]`. Each entry has `platform: Platforms.Fab`, the
  `title`, `link: https://www.fab.com/listings/<uid>`, `img` (the thumbnail closest to 320 px wide), the end date (the
  earliest `discountEndDate` among its free licences), and the seller name as the card's description.
  - List only listings that have at least one licence whose `priceTier.discountedPrice` is exactly `0`.
  - A response without `tiles`, or a listing without `uid` or `licenses`, throws `StoreChangedError`.
  - An empty `tiles` array is a valid empty period, not an error.
- The background fetches the blade through `fetchStore` (`fetchWithRetry`), without credentials. The result goes
  through `runStoreCheck(Platforms.Fab, …)`, so health is recorded as for the other stores.
  - If the worker gets 403 (Cloudflare), the check falls back to reading the blade from a fab.com tab, like IndieGala's
    fallback listing tab. Whether that is needed is unverified (see "Risks").
- The list is stored as `fabGames`, with claimed marks from `fabClaimed` (asset uids, pruned to what's listed). This
  mirrors `withIndieGalaClaimStatus`.
- Fab has no "Coming next": the blade lists only the current period.

### Claiming (one fab.com tab per run)

- **Which assets.** Those listed and not in `fabClaimed`.
  - Skipped while Fab is recorded signed out, and for any asset tried less than a day ago (`fabClaimAttempts`, by uid).
  - "Claim now" and a card's Claim skip both checks, as for IndieGala.
  - List-only mode claims nothing.
- **One tab per run.** The background opens one inactive tab on `https://www.fab.com/limited-time-free` and runs the
  claim calls below in it, one by one.
  - One tab handles every asset, because the claim calls don't need the asset's own page.
  - The tab is closed at the end, whatever the outcome.
  - *(Our call: three tabs for three assets would add nothing.)*
- **The calls,** in order, about 1 s apart:
  1. `GET /i/users/me/listings-states?listing_ids=…` for all assets.
     - A 401 reports `signed-out` for all of them and stops.
     - An asset with `acquired: true` reports `owned`.
  2. For each asset not owned, `GET /i/listings/<uid>` from the page, then pick the licence:
     - the chosen slug if its `priceTier.discountedPrice === 0`;
     - else any other licence of the listing with `discountedPrice === 0`;
     - else report `not-free` and send nothing.
  3. `POST /i/listings/<uid>/add-to-library` with that licence's `offerId`, the CSRF header and `credentials: "include"`.
  4. Confirm with `listings-states` again. `acquired: true` reports `claimed`. Anything else reports `failed`, with the
     HTTP status and the step, never the response body.
- **Where the calls run: the page's MAIN world, on both browsers.** The background runs them with
  `scripting.executeScript` (`world: "MAIN"`), the way `steamFreeLicense.ts` sends Steam's form. The function is sent as
  source, so it must be self-contained. The calls then go out as the page's own: the fab.com origin, its Referer and
  its cookies. A content script's `fetch` in Firefox's MV2 build may go out as the extension instead, and a
  CSRF-checked POST could fail in Firefox only. The background also watches the tab for Cloudflare's check and closes
  it at the end, so Fab needs no content script at all. *(Our call, after the builder check; the content script was
  dropped while planning, since nothing was left for it to do.)*
- **The price guard.** It is the anti-goal above, made concrete. The `offer_id` sent must come from the same licence
  whose `discountedPrice` was read as the number `0` in that tab, in the listing fetched just before the POST. No price
  read means no POST. A test covers a listing whose free price has ended between listing and claim.
- **Cloudflare's check in the tab.** If the tab shows Cloudflare's "Just a moment..." check, the script waits for the
  page to pass. If it doesn't pass in time, it reports `action`, and Fab's health becomes "action", as for Epic's gates.
  The background polls the tab's title; no reload mark is needed.
- **Fab's terms.** The probe saw no terms answer (A4, above), so there is no `terms` outcome. Any unknown answer
  shows as `failed` with its status.
- **Messages and records.**
  - The claim gives one result per asset (`{ uid, title, outcome, step?, status? }`).
  - `claimed` and `owned` add the uid to `fabClaimed`, mark the listed asset claimed and log it.
  - `claimed` also goes through `recordConfirmedClaim` (platform Fab, the listing's address), so the asset lands in
    `claimHistory` and the counter.
  - `signed-out` records Fab signed out, clears `fabClaimAttempts` and stops the rest. The first run after signing in
    then claims everything.
  - `not-free`, `failed` and `action` stamp the attempt, so the asset is tried again in a day, and log the
    outcome.
  - A card's Claim works through `claimListedGame`: add Fab to `PICKABLE_GAME_LISTS` and `recordListedClaim`.

### Sign-in, health, report, notifications

- **Sign-in state.** Fab gets its own `LOGIN_STATE_KEYS` entry and `storeLoginUrl` (Fab's sign-in page).
  - The claim tab records `true` or `false` from `listings-states`.
  - `recheckLogins` adds Fab and records only `true` from a worker request, the same rule as GOG and IndieGala.
- **Health.** A `HEALTH_KEYS` entry (`fabHealth`, `fabClaimHealth`).
  - Network failures count as "network", an unexpected shape as "changed", Cloudflare as "action".
  - Claim stage, per tab (`fabClaimHealth`):
    - OK when any asset ended `claimed` or `owned`.
    - "changed" only when none did and at least one ended `failed`: the claim path itself is broken.
    - A `failed` asset next to one that worked only logs. That covers a listing Fab won't sell in the account's
      region (`availableInEurope: false`) without a warning every day.
    - `not-free` only logs, like Epic's `priced` (a sale that ended).
    - *(Our call, after the builder check.)*
  - The run-result badge and `HealthStatus` pick it up through `enabledStores`.
- **Problem report.** A Fab section built from `STORE_TOGGLES` and `STORE_GAMES`: the switch, licence, sign-in, last
  error with the claim note, and this period's assets (claimed, tried, not tried). Also add Fab to the issue template's
  store list, the `STORE_LINE` regex in `problemReportWatch.mjs`, `release/userState.ts` and `liveClaim.mjs`'s
  `STORES`. Keep the field ids in sync.
- **Activity log.** Every outcome above, one line each, with the page address without its query.
- **Notifications and "new".** These follow `enabledStores`, so Fab notifies once it is in `PLATFORM_FLAG_KEYS`,
  `switchedOnStores` and `GAME_LIST_KEYS`. A line reads "Frostscape (Fab)".

### Popup lists

- Fab gets a `Platforms` value placed right after Epic, so its chip sits next to Epic's. It also goes into
  `ALL_PLATFORMS`, `SHORT_STORE_NAMES` ("Fab"), `useEnabledStores`, `useCardClaims` and `useCurrentGames`.
- A card's meta shows "Fab" over the date line ("Free until Dec 29"), like every card; no "·" anywhere. Its description
  is the seller's name. Its link opens the listing. Assets the account already owns get the claimed mark, so
  `addListedClaims` adds them to Claimed like other stores' owned games.
- The Claimed tab gets Fab records with its own chip and totals, with no change to the code.

### Canary

A `describe('Fab')` in `canary/stores.canary.ts`:

- The blade parses with `parseFabFreeContent`. An empty period passes. A changed shape fails.
- `listings-states` answers 401 signed out. That's the sign-in contract.
- One listed asset's `/i/listings/<uid>` has licences with `offerId` and a numeric `priceTier.discountedPrice`.
- A 403 or 429 is skipped with a warning (`skipIfBlocked`), as for the other stores on GitHub's runners.

## Hidden entries: design

- **One list for both tabs.** `hiddenGames` in `storage.local` holds `{ platform, link, title }` entries and is written
  by the popup only. `utils/hiddenGames.ts` and `hooks/useHiddenGames.ts` come back from `1cb95bf^`. Writes stay
  serialised through `updateStorageItem`, so two quick clicks lose nothing.
  - Entries match by platform and link, with Prime Gaming offers told apart by title, as before. A Claimed record
    without a link matches by platform and title.
  - The cap goes from 300 to 2000 (`CLAIM_HISTORY_LIMIT`), because Claimed keeps history.
  - *(Our call: hiding a game in one tab hides it in the other too, so one decision covers both.)*
- **The background never reads `hiddenGames`.** Claims, "Claim now", attempts, notifications, the badge, the counter,
  the CSV export and problem reports are all unchanged. Nothing from the Dec 14 version comes back: not the "hidden"
  skip reason, not the Prime claims-page title check, not the claim gate.
- **Free Games.**
  - Every card gets a small "Hide" link-button in its right column, below Claim or Open. That includes claimed cards and
    Coming next.
  - Hidden cards leave the main list and Coming next and appear in a folded "Hidden (N)" section after Coming next,
    closed by default, each with "Unhide".
  - The store chips apply to the Hidden section too.
  - Hidden games don't count toward the "new" count in the last-check line.
  - The heading has an info tip: "Hidden games are still claimed." *(Our call: users of the Dec 14 build, and anyone
    used to the word, could read "hidden" as "skipped".)*
- **Claimed.**
  - A row's date column also holds the Hide button. The row becomes a link plus a side column, like `GameCard`, because
    a button can't sit inside the link.
  - Hidden rows go to a folded "Hidden (N)" section after the month groups and before the footer.
  - Search and chips apply to it. The chip totals and the CSV export still count every record.
- **Strings.** Bring back `gameHideButton` ("Hide"), `gameUnhideButton` ("Unhide") and `hiddenTitle` ("Hidden
  ($COUNT$)") with new descriptions that say claiming is unaffected. `hiddenTip` becomes "Hidden games are still
  claimed." Drop `gameHideTooltip`, since the button's word is enough. The styles come back from `1cb95bf^`
  (`style.css`).

## Strings and translations

New English keys: the Fab switch label ("Fab assets"), the licence label and its two options, Fab's login and health
words where they aren't generic, and the hide strings above. "Fab" is a name and isn't translated. Every catalog gets
every key in the same change. Licence names follow the category-name rule: Fab's own word in that language if Fab shows
one, otherwise English. The user reads the Slovenian strings.

## Testing

- Unit tests:
  - `parseFabFreeContent` against the real blade JSON saved on Dec 16, plus a changed-shape case and an empty-period
    case.
  - The licence pick: the chosen licence free, only the other one free, neither free.
  - The price guard: a price that is no longer 0 at claim time means no POST.
  - The claim's outcomes against a mocked page request: 401, owned, claimed, a POST error, a confirm that doesn't
    show acquired.
  - The background's `recordFabClaimReport`.
  - The chip-list addition when Fab is switched on.
- `hiddenGames` tests come back, plus a test that nothing in `background.ts` reads the key. Popup checks cover: hide
  and unhide in both tabs, chips applied to Hidden, the new count excluding hidden games, and the CSV unchanged.
- The canary must pass locally (Mac) before the PR.
- **Signed-in probe first, before the claim code.** The user signs the test profile in to fab.com by hand. A probe then
  reads, in Chrome and in Firefox: `listings-states` for several ids (its shape, and how it takes more than one id), the
  CSRF cookie's name, and the `add-to-library` answer. To get that answer it claims one of Fab's permanently free
  assets (price 0 without a discount), never a limited-time one and never a priced one. Permanently free assets are
  plentiful, so each browser and each retry gets its own. A first claim also shows whether Fab asks for its terms. The
  outcome set and the fetch mocks are built from what the probe saw.
- **Live claim.** On the Epic test account (keychain, signed in by hand, no payment method): claim the current Fab
  period through the built extension, in Chrome and in Firefox. The period's assets are shared between them: Chrome claims
  one from its card, Firefox another from its card, and a scheduled run claims the last. Check that each asset shows as owned on fab.com, then run again and check that
  nothing is sent. The first claim also shows whether Fab asks for its terms. The version-bump PR still needs Epic's
  `live-claim: PASS`.
- `npm run compile`, `npm test` and `npm run build` stay green. Check the built manifest's optional hosts.

## Risks and unverified

- Signed in, the calls were verified once, on 20 Dec 2026 (above). Not seen: a Cloudflare challenge, a terms
  answer, or a claim of a limited-time asset (the probe claimed a permanently free one).
- Whether the extension's worker passes Cloudflare on `www.fab.com`. The same request passed from this machine. Epic's
  `/graphql` passes from the worker, but GitHub's runners get 403.
- `availableInEurope: false` listings may refuse EU accounts. These are reported as `failed` until we see the real
  answer.
- Fab may change its `/i/` endpoints at any time. The canary is the early warning.

## Left to the builder

The file split within `utils/`, the Cloudflare wait details, empty-state wording when everything is hidden, and the order of the commits. Fab's sign-in address is `https://www.fab.com/login` (it goes on to Epic's sign-in, checked Dec 16).

## Release

Version 4.4.0 (a new store and a new feature), to Chrome at 10% for a day first, since it changes claiming. It also
carries the store-filter fix (`fix/store-filter`, Discussions #194) that this branch sits on: the user chose one
release for all three (16 Dec 2026). One PR, three kinds of change. The release notes say that switched-off stores'
games no longer show in Free Games. After 4.4.0 ships, post the reply on #194.
