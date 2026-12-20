# Fab free assets and hidden entries (4.4.0) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** List and claim Fab's limited-time free assets as a store of their own (shown under Epic Games in Settings), and
let the user hide entries in Free Games and Claimed without changing what gets claimed.

**Architecture:** Fab is a new `Platforms.Fab` with its own list (`fabGames`), records, health, sign-in state and chip.
The background lists the period from Fab's public blade endpoint. To claim, it opens one fab.com tab and runs each Fab
API call inside that page (`scripting.executeScript`, MAIN world), so the calls carry the page's cookies, origin and
CSRF token. Fab has no content script. The claim's decision logic (licence pick, price guard, outcomes) lives in pure
modules, with the page request injected. Hiding is a popup-only list (`hiddenGames`) that the background never reads.

**Tech Stack:** WXT, React 19, TypeScript, Vitest (`WxtVitest`, happy-dom by default, `// @vitest-environment node` for storage and background suites; only `*.test.ts` files run), Playwright (canary).

**Spec:** `docs/superpowers/specs/2026-12-16-fab-assets-and-hidden-games-design.md`

All paths below are relative to `wxt-dev-wxt/` unless they start with `.github/` or `docs/`. Run every command from
`wxt-dev-wxt/` in the worktree `/Users/svit/Personal/epic-free-games-claim/.worktrees/fab-and-hidden` (branch
`feat/fab-and-hidden`, on `fix/store-filter`).

## Global Constraints

- No new required host, permission or content-script match. `https://www.fab.com/*` is the optional group `fab` only.
- A feature is effective only when its flag is on and its groups are granted, in the background and the popup alike.
  Fab also needs Epic Games on: effective = `epicCheck !== false && fabCheck === true && granted.has("fab")`.
- New settings start with today's behaviour: `fabCheck` defaults to off. `fabLicense` defaults to `"professional"`.
- The extension never POSTs `add-to-library` unless the `offerId` belongs to a licence whose `priceTier.discountedPrice`
  was read as the number `0` in the same tab, from the listing fetched just before.
- The background never reads `hiddenGames`.
- No em dashes and no "·" in any user-visible text. No hint lines under settings. No pill badges. Store names and game
  titles carry `translate="no"`.
- Every new English key goes into all 17 catalogs (`ar de en es es_419 fr it pl pt_BR ru sk sl tr uk vi zh_CN zh_TW`),
  with a `description` in English's. Run `npx wxt prepare` after. Slovenian addresses the user formally. "Fab" is never
  translated.
- Shared lists change only through `updateStorageItem` (`utils/storageQueue.ts`). Create new objects; never mutate.
- Comments only for a non-obvious why, in one or two lines.
- Tests: never write a real key prefix (`sk-`, `ghp_`, `glpat-`, `AKIA`) in fixtures. Use plain values like `test-token`.
- Gates after every task: `npm run compile`, `npm test`. Also `npm run build` after Tasks 4 to 9.
- Commits: Conventional Commits, one per task at least, on `feat/fab-and-hidden`. Never push. Never commit to `main`.

## Review Focus

1. **A Fab claim tab the user closes, or fab.com access taken back mid-claim.** `executeScript` rejects. Expected: the
   remaining assets are `failed` with status 0, the run goes on to the next store, and no "changed" warning shows.
   The test is in Task 6.
2. **Cloudflare answering an `/i/` call from the page** (`cf-mitigated: challenge`, HTML body). Expected: outcome
   `action`, health "action", never "changed". A plain 403 without that header (a CSRF refusal) is `failed`. The test
   is in Task 5.
3. **Fab switched on in Firefox, where the popup closes on the permission prompt** and the background finishes the
   request. Expected: Fab still joins the user's saved chip lists. The test is in Task 8.
4. **A gap between periods: the blade answers with no tiles.** Expected: an empty Fab list, health OK, no Fab chip, and
   hidden entries kept. The tests are in Tasks 4 and 1.
5. **One asset delisted mid-period** (its `/i/listings/<uid>` answers 404) while the others claim. Expected: that one is
   `failed` and only logged, the others are `claimed`, and the claim stage is OK. The test is in Task 5.

---

### Task 1: Hidden entries in Free Games

**Files:**
- Create: `entrypoints/utils/hiddenGames.ts`, `entrypoints/utils/hiddenGames.test.ts`, `entrypoints/hooks/useHiddenGames.ts`, `entrypoints/hooks/useHiddenGames.test.ts`
- Modify: `entrypoints/components/GamesList.tsx`, `entrypoints/components/GameCard.tsx`, `entrypoints/popup/App.tsx`, `entrypoints/popup/style.css`, `public/_locales/*/messages.json`

**Interfaces:**
- Produces:
  - `HIDDEN_GAMES_KEY = "hiddenGames"` and `HIDDEN_GAMES_LIMIT = 2000`
  - `interface HiddenGame { platform: Platforms; link: string; title: string }`
  - `type HideIdentity = { platform: Platforms; link?: string; title: string }`, which a `FreeGame` and a `ClaimRecord` both satisfy
  - `readHiddenGames(stored: unknown): HiddenGame[]`
  - `isHiddenGame(game: HideIdentity, hidden: readonly HiddenGame[]): boolean`
  - `hideGame(hidden, game: HideIdentity): HiddenGame[]` and `unhideGame(hidden, game: HideIdentity): HiddenGame[]`
  - `useHiddenGames(): { hidden: HiddenGame[]; hide(game: HideIdentity): Promise<void>; unhide(game: HideIdentity): Promise<void> }`
  - `GameCard` props `onHide?: () => void` and `onUnhide?: () => void`

- [ ] **Step 1: Bring the Dec 14 files back as a starting point**

Run: `git show 1cb95bf^:wxt-dev-wxt/entrypoints/utils/hiddenGames.ts > entrypoints/utils/hiddenGames.ts`. Do the same
for `hiddenGames.test.ts`, `hooks/useHiddenGames.ts` and `hooks/useHiddenGames.test.ts`. Then remove from them:
`isHiddenPrimeTitle`, `comparableTitle`, the comment saying no run claims a hidden game, and every test about
skipping or claiming.

- [ ] **Step 2: Write the failing tests in `hiddenGames.test.ts`**

```ts
it('matches by platform and title when either side has no link', () => {
  const hidden = hideGame([], {platform: Platforms.Steam, title: 'Celeste'});
  expect(isHiddenGame({platform: Platforms.Steam, link: undefined, title: 'Celeste'}, hidden)).toBe(true);
  expect(isHiddenGame({platform: Platforms.Steam, link: 'https://store.steampowered.com/app/1/', title: 'Celeste'}, hidden)).toBe(true);
  expect(isHiddenGame({platform: Platforms.Epic, link: undefined, title: 'Celeste'}, hidden)).toBe(false);
});
it('tells two linked games with one title apart by link', () => {
  const hidden = hideGame([], {platform: Platforms.Steam, link: 'https://store.steampowered.com/app/1/', title: 'Celeste'});
  expect(isHiddenGame({platform: Platforms.Steam, link: 'https://store.steampowered.com/app/2/', title: 'Celeste'}, hidden)).toBe(false);
});
it('keeps the newest 2000 entries', () => {
  const many = Array.from({length: 2000}, (_, i) => ({platform: Platforms.Steam, link: `l${i}`, title: `t${i}`}));
  expect(hideGame(many, {platform: Platforms.Epic, link: 'x', title: 'X'})).toHaveLength(2000);
  expect(hideGame(many, {platform: Platforms.Epic, link: 'x', title: 'X'})[0].link).toBe('l1');
});
it('keeps entries for games no longer listed', () => {
  // Nothing prunes the list: "Claim now" empties the game lists while it runs, and a period can end empty.
  expect(readHiddenGames(hideGame([], {platform: Platforms.Fab, link: 'l', title: 'T'}))).toHaveLength(1);
});
it('hides one Prime Gaming offer of several sharing a link', () => {
  const shared = 'https://luna.amazon.com/claims/home';
  const hidden = hideGame([], {platform: Platforms.PrimeGaming, link: shared, title: 'A'});
  expect(isHiddenGame({platform: Platforms.PrimeGaming, link: shared, title: 'B'}, hidden)).toBe(false);
});
```

- [ ] **Step 3: Run the tests and check they fail**

Run: `npx vitest run entrypoints/utils/hiddenGames.test.ts`
Expected: FAIL. The link-less case and the 2000 cap fail.

- [ ] **Step 4: Change `hiddenGames.ts` to the interfaces above**

Store `link: ""` for an entry without a link. Match by platform and link when both have a non-empty link (plus the
title for Prime Gaming); when either side has no link, match by platform and title. Set the cap to 2000.

- [ ] **Step 5: Run the tests and check they pass**

Run: `npx vitest run entrypoints/utils/hiddenGames.test.ts entrypoints/hooks/useHiddenGames.test.ts`
Expected: PASS.

- [ ] **Step 6: Add the hide controls to `GamesList`, `GameCard` and `App`**

- **The card.** Every card that is not already in the Hidden section gets `onHide`, claimed cards and Coming next
  included. The card shows it as `<button className="link-button game-hide">` with `t("gameHideButton")` in
  `.game-side`, below Claim or Open. `hasSide` becomes true when either handler is set.
- **The Hidden section.** Hidden games leave `shownGames` and `shownFutureGames`. They go to a third `FoldedSection`
  after Coming next: `t("hiddenTitle", String(n))`, closed by default (local `useState(false)`, not stored), with
  `tip={t("hiddenTip")}`, which brings back `FoldedSection`'s optional `tip` prop. Each card in it renders with only
  `onUnhide` (`t("gameUnhideButton")`). The store chips (`isVisible`) apply to that section too.
- **The empty state.** `gamesFilterEmpty` shows only when all three sections are empty.
- **App's new count.** In `App.tsx`, `useNewGames` is given the chip-filtered games minus the hidden ones.
- **Styles.** Bring back the `.game-hide` and `.section-title` rules from `git show 1cb95bf^:wxt-dev-wxt/entrypoints/popup/style.css`.

- [ ] **Step 7: Add the strings to all 17 catalogs**

The English keys, with descriptions that say claiming is unaffected:

| Key | English |
|---|---|
| `gameHideButton` | "Hide" |
| `gameUnhideButton` | "Unhide" |
| `hiddenTitle` | "Hidden ($COUNT$)", with a `count` placeholder like `comingNextTitle` |
| `hiddenTip` | "Hidden games are still claimed." |

`gameHideTooltip` does not come back. Run `npx wxt prepare`.

- [ ] **Step 8: Run the gates**

Run: `npm run compile && npm test`
Expected: 0 type errors, all tests pass (`localeParity.test.ts` included).

- [ ] **Step 9: Commit**

```bash
git add -A entrypoints public/_locales
git commit -m "feat: hide games on the Free Games tab, still claimed (4.4)"
```

### Task 2: Hidden entries in Claimed

**Files:**
- Modify: `entrypoints/components/ClaimedList.tsx`, `entrypoints/popup/style.css`
- Test: `entrypoints/components/ClaimedList.test.ts` (new; `.ts`, since Vitest only collects `*.test.ts`: render with `createElement`, `createRoot` and `act` as `hooks/useCurrentGames.test.ts` does, in the default happy-dom environment)

**Interfaces:**
- Consumes: Task 1's `useHiddenGames`, `isHiddenGame` and `HideIdentity`. A `ClaimRecord` satisfies `HideIdentity`.

- [ ] **Step 1: Write the failing test**

```ts
it('moves a hidden claim to the Hidden section and keeps it in the export', async () => {
  // Arrange: claimHistory with two Steam records ("A", "B"); hiddenGames hides "B" by its link.
  // Act: render <ClaimedList/> and open the "Hidden (1)" section.
  // Assert: the month groups list "A" only; the Hidden section lists "B" with an "Unhide" button;
  // the Steam chip's total still says 2; claimHistoryCsv(history) still has both titles.
});
it('applies the title search to the Hidden section', async () => { /* 20+ records, one hidden "Zeta"; query "zet" -> Hidden (1) */ });
```

- [ ] **Step 2: Run it and check it fails**

Run: `npx vitest run entrypoints/components/ClaimedList.test.ts`
Expected: FAIL. There is no Hidden section yet.

- [ ] **Step 3: Implement it in `ClaimedList.tsx`**

- **The row.** `ClaimedRow` becomes the link plus a side column, like `GameCard`: `li.game-card.claimed-card` holds
  `a.game-link` (image and body) and `div.game-side` (the date, then a `link-button game-hide` Hide button). A row with
  no link keeps the plain `div.game-link`.
- **Hidden rows.** Records hidden by `isHiddenGame` leave the month groups. They go to a folded "Hidden (N)" section
  after the groups and before `claimed-footer`, closed by default, with rows that carry Unhide instead of Hide.
- **What applies and what doesn't.** Search and chips filter both parts. `storeTotals(history)` and `exportCsv(history)`
  still get the whole history. `isFilteredOut` and `isSearchMiss` count both parts.

- [ ] **Step 4: Run the test and check it passes**

Run: `npx vitest run entrypoints/components/ClaimedList.test.ts`
Expected: PASS.

- [ ] **Step 5: Run the gates and commit**

Run: `npm run compile && npm test`
Expected: PASS.

```bash
git add entrypoints/components/ClaimedList.tsx entrypoints/components/ClaimedList.test.ts entrypoints/popup/style.css
git commit -m "feat: hide claims on the Claimed tab, still counted and exported (4.4)"
```

### Task 3: Signed-in Fab probe (human step, before any claim code)

**Files:**
- Create: `release/fabProbe.js` (a snippet the user pastes into DevTools on www.fab.com; it isn't bundled)
- Create: `entrypoints/tests/fixtures/fab/free_content_blade.json`, `entrypoints/tests/fixtures/fab/listing.json`
- Modify: `docs/superpowers/specs/2026-12-16-fab-assets-and-hidden-games-design.md` ("what is verified"), and this plan if a finding breaks an assumption below

**Interfaces:**
- Produces: the facts Tasks 5 and 6 rely on. Each assumption below is checked; a wrong one stops execution until the
  plan is updated.
  - **A1:** the CSRF cookie is named `fab_csrftoken`, readable from `document.cookie`, and sent as `x-csrftoken`.
  - **A2:** `GET /i/users/me/listings-states?listing_ids=<a>&listing_ids=<b>` answers 200 with `[{ uid, acquired }]`
    signed in, and 401 signed out.
  - **A3:** `POST /i/listings/<uid>/add-to-library` with form `offer_id` answers 2xx, and `acquired` turns true.
  - **A4:** whether a first claim asks for Fab's terms, and what it answers if so.
  - **A5:** Cloudflare marks a challenge with the response header `cf-mitigated: challenge`.

- [ ] **Step 1: Save the fixtures**

Save today's `https://www.fab.com/i/blades/free_content_blade` and `/i/listings/d998e898-995e-4287-a765-7f60df233438`
responses (signed out) as the two fixture files.

- [ ] **Step 2: Write `release/fabProbe.js`**

It is an async IIFE. It only reads, apart from one POST to a permanently free asset.

- **What it prints.** One JSON summary, through `console.log` and also `copy()` to the clipboard:
  - every cookie's name, never a value;
  - `listings-states` statuses and body keys, for two ids;
  - the search request it used and its status;
  - the chosen listing's uid and licence prices;
  - the POST's status, content type and top-level body keys;
  - the response headers `cf-mitigated` and `content-type`;
  - `acquired` before and after the POST.
- **How it finds the asset.** It asks `/i/listings/search?is_free=1` (if that answers 404, it takes a uid from
  `prompt()`). It picks the first listing where every licence has `priceTier.price === 0` and `discountedPrice === 0`,
  and that `listings-states` says isn't acquired.
- **When it refuses to POST.** If any licence of the chosen listing has a price other than 0. Then it prints
  "refused: priced".
- **The header comment.** It says what the snippet does, that it is for the test account only, and that it claims one
  permanently free asset.

- [ ] **Step 3: Ask the user to run it in Chrome, then in Firefox**

The user opens the test profile (`~/.fgc-test`, plain Chrome, no debugging connection) and signs in to fab.com by hand.
On fab.com they open DevTools, paste the snippet and send back the printed summary. They repeat this in Firefox with a
profile signed in to fab.com.
Expected: two summaries. Each claimed a different permanently free asset.

- [ ] **Step 4: Record what was seen**

Add the facts to the spec's "what is verified" section (A1 to A5, per browser). If A1, A2, A3 or A5 differ from the
assumptions above, update Tasks 5 and 6 here before going on. *(Done 20 Dec 2026: A1 to A3 held, the POST answers 204 with no body and
was sent as `URLSearchParams`; A4 showed no terms answer, so there is no `terms` outcome; A5 was not seen. See the spec.)* If A4 shows a terms answer, add a `terms` outcome to
Task 5 (health "action", detail key `healthFabTerms`, English "Accept Fab's terms once on fab.com, then try again.").

- [ ] **Step 5: Commit**

```bash
git add release/fabProbe.js entrypoints/tests/fixtures/fab docs/superpowers
git commit -m "test: Fab API probe and fixtures for the claim (4.4)"
```

### Task 4: Fab as a store, and its list

**Files:**
- Create: `entrypoints/utils/fabGiveaway.ts`, `entrypoints/utils/fabGiveaway.test.ts`
- Modify:
  - Store enumerations: `entrypoints/enums/platforms.ts`, `entrypoints/utils/platformToggles.ts`,
    `entrypoints/utils/optionalAccess.ts`, `entrypoints/utils/loginState.ts`, `entrypoints/utils/health.ts`,
    `entrypoints/utils/confirmedClaims.ts`, `entrypoints/utils/loginUrls.ts`, `entrypoints/utils/platformFilter.ts`,
    `entrypoints/utils/problemReport.ts`, `entrypoints/hooks/useSignedOutStores.ts`
  - The background: `entrypoints/background.ts` (`runFreeGamesChecks`, `clearGamesList`)
  - Release and repo files: `release/userState.ts`, `release/liveClaim.mjs`, `.github/ISSUE_TEMPLATE/problem-report.yml`,
    `.github/scripts/problemReportWatch.mjs`
- Test: `entrypoints/utils/platformToggles.test.ts`, `entrypoints/tests/background.test.ts`, `.github/scripts/problemReportWatch.test.mjs`

**Interfaces:**
- Produces:
  - `Platforms.Fab = "Fab"`, declared right after `Epic`
  - `fabCheck` in `PlatformFlags` and `PLATFORM_FLAG_KEYS`, and `claimFab` from `resolvePlatformToggles`
  - `PLATFORM_ACCESS_TOGGLES[Fab] = "fabCheck"`, `AccessGroup` `"fab"` (`["https://www.fab.com/*"]`) and
    `TOGGLE_ACCESS_GROUPS.fabCheck = ["fab"]`
  - In `utils/fabGiveaway.ts`:
    - `FAB_BLADE_URL = "https://www.fab.com/i/blades/free_content_blade"`
    - `FAB_FREE_PAGE_URL = "https://www.fab.com/limited-time-free"`
    - `FAB_LOGIN_URL = "https://www.fab.com/login"`
    - `FAB_GAMES_KEY = "fabGames"`, `FAB_CLAIMED_KEY = "fabClaimed"`, `FAB_CLAIM_ATTEMPTS_KEY = "fabClaimAttempts"`
    - `fabListingLink(uid: string): string` and `fabListingUid(link: string | undefined): string | null` (36-char uuid only)
    - `parseFabFreeContent(json: unknown): FreeGame[]`
    - `fetchFabFreeContent(fetchImpl: typeof fetch): Promise<FreeGame[]>`
    - `withFabClaimStatus(listed: readonly FreeGame[], claimedUids: readonly string[]): FreeGame[]`
  - Background method `getFabGamesList(shouldClaim: boolean, force: boolean): Promise<void>` (listing only in this
    task) and `storeFabList(listed: FreeGame[]): Promise<void>`

- [ ] **Step 1: Write the failing tests**

In `fabGiveaway.test.ts`, against the Task 3 fixture:

```ts
it('lists the period's three assets with their end date', () => {
  const games = parseFabFreeContent(blade);
  expect(games.map((g) => g.title)).toEqual(['Inspection System Pro by Moonville', 'Frostscape', 'VLGS 2D Sidescroller Framework']);
  expect(games[1]).toMatchObject({platform: Platforms.Fab, link: 'https://www.fab.com/listings/d998e898-995e-4287-a765-7f60df233438',
    endDate: '2026-12-29T14:59:00Z', description: 'CropCraft Studios'});
  expect(games[1].img).toContain('488a8ead-3bae-489c-913e-fcba9583fd06'); // the 320 px thumbnail
});
it('treats no tiles as an empty period', () => expect(parseFabFreeContent({...blade, tiles: []})).toEqual([]));
it('throws StoreChangedError without tiles', () => expect(() => parseFabFreeContent({})).toThrow(StoreChangedError));
it('throws StoreChangedError for a listing without licenses', () => { /* tiles[0].listing.licenses deleted */ });
it('leaves out a listing with no licence at 0', () => { /* both discountedPrice 5 -> 2 games */ });
it('marks claimed uids', () => expect(withFabClaimStatus(parseFabFreeContent(blade), ['d998e898-995e-4287-a765-7f60df233438'])[1].claimed).toBe(true));
```

In `platformToggles.test.ts`:

```ts
it('counts Fab only with Epic on, its switch on and fab.com granted', () => {
  const granted = new Set<AccessGroup>(['fab']);
  expect(enabledStores({fabCheck: true}, granted)).toContain(Platforms.Fab);
  expect(enabledStores({fabCheck: true, epicCheck: false}, granted)).not.toContain(Platforms.Fab);
  expect(enabledStores({fabCheck: true}, new Set())).not.toContain(Platforms.Fab);
  expect(enabledStores({}, granted)).not.toContain(Platforms.Fab);
});
```

In `background.test.ts`, following the IndieGala listing tests' fetch mock:

```ts
it('stores Fab's period with health OK, and an empty period as an empty list', async () => {
  // fabCheck true, fab granted, list-only on; blade mock -> fabGames has 3 entries, fabHealth.lastOkAt set.
  // blade mock with tiles: [] -> fabGames is [], fabHealth.lastOkAt set, lastError unchanged.
});
```

In `problemReportWatch.test.mjs`: `STORE_LINE` matches `"Fab: on, logged in"`.

- [ ] **Step 2: Run them and check they fail**

Run: `npx vitest run entrypoints/utils/fabGiveaway.test.ts entrypoints/utils/platformToggles.test.ts entrypoints/tests/background.test.ts && node --test ../.github/scripts/problemReportWatch.test.mjs`
Expected: FAIL. `fabGiveaway.ts` is missing and Fab isn't in the enum.

- [ ] **Step 3: Add `Platforms.Fab` everywhere stores are listed**

`npm run compile` points to every exhaustive `Record`. Also update the places the compiler doesn't see:
- `ALL_PLATFORMS`, with Fab after Epic;
- `PLATFORM_FLAG_KEYS`, `resolvePlatformToggles` (`claimFab: flags.epicCheck !== false && flags.fabCheck === true`)
  and `switchedOnStores`;
- `STORE_TOGGLES` and `STORE_GAMES` (`{ games: "fabGames", attempts: "fabClaimAttempts" }`);
- `storeLoginUrl` → `FAB_LOGIN_URL`;
- `clearGamesList` sets `fabGames` to `[]` through `updateStorageItem`;
- `release/userState.ts`: `fabCheck: false` and `fabGames: []`;
- `liveClaim.mjs`'s `STORES` adds `"fab"`;
- the issue template's store list and `STORE_LINE` add `Fab`.

`LOGIN_STATE_KEYS[Fab]` is `"fabLoggedIn"`. `HEALTH_KEYS[Fab]` is
`"fabHealth"`.

- [ ] **Step 4: Implement `fabGiveaway.ts`**

- **What's free.** A licence counts as free when `typeof priceTier.discountedPrice === "number" && discountedPrice === 0`.
- **Each game.**
  - `endDate` is the earliest `discountEndDate` and `startDate` the earliest `discountStartDate`, both taken from the
    free licences only.
  - `img` is from `thumbnails[0].images`, the image whose width is closest to 320, falling back to
    `thumbnails[0].mediaUrl`.
  - `description` is `user.sellerName`.
- **Fetching.** `fetchFabFreeContent` uses `fetchImpl(FAB_BLADE_URL, { credentials: "omit" })`, calls `assertStoreOk`,
  then parses the JSON.

- [ ] **Step 5: Wire the list into the run**

In `runFreeGamesChecks`, after Steam:

```ts
const claimFab = toggles.claimFab && hasAccessFor("fabCheck", granted);
if (claimFab) await this.runStoreCheck(Platforms.Fab, true, async () => this.getFabGamesList(await shouldClaim(), force));
```

In this task, `getFabGamesList` only lists and stores, through `storeFabList` (in `updateStorageItem`, marked with
`withFabClaimStatus(listed, stored fabClaimed)`). Read `fabCheck` with the other flags.

- [ ] **Step 6: Run the tests and check they pass**

Run: the Step 2 command.
Expected: PASS.

- [ ] **Step 7: Run the gates and commit**

Run: `npm run compile && npm test && npm run build && node -e "const m=require('./dist/chrome-mv3/manifest.json');console.log(JSON.stringify({required:m.host_permissions,optional:m.optional_host_permissions}))"`
Expected: PASS; `https://www.fab.com/*` is in `optional`, not in `required`.

```bash
git add -A entrypoints release ../.github
git commit -m "feat: Fab as a store, listing its limited-time free assets (4.4)"
```

### Task 5: Fab claim logic (pure, with the page request injected)

**Files:**
- Create: `entrypoints/utils/fabLicense.ts`, `entrypoints/utils/fabLicense.test.ts`, `entrypoints/utils/fabPageRequest.ts`,
  `entrypoints/utils/fabPageRequest.test.ts`, `entrypoints/utils/fabClaim.ts`, `entrypoints/utils/fabClaim.test.ts`

**Interfaces:**
- Consumes: `fabListingUid` and the fixtures from Tasks 3 and 4.
- Produces:
  - **`fabLicense.ts`:**
    - `type FabLicenseSlug = "professional" | "personal"`
    - `FAB_LICENSE_KEY = "fabLicense"` and `readFabLicense(value: unknown): FabLicenseSlug` (default `"professional"`)
    - `interface FabOffer { offerId: string; slug: string }`
    - `pickFreeOffer(listing: unknown, preferred: FabLicenseSlug): FabOffer | null`
  - **`fabPageRequest.ts`:**
    - `type FabPageRequest = { kind: "blade" } | { kind: "states"; uids: string[] } | { kind: "listing"; uid: string } | { kind: "add"; uid: string; offerId: string }`
    - `interface FabPageResponse { status: number; body: unknown; challenged: boolean }`, where `status: 0` means no answer
    - `fabRequestInMainWorld(request: FabPageRequest): Promise<FabPageResponse>`, which runs serialised, so it must be self-contained
    - `parseFabPageResponse(value: unknown): FabPageResponse`
  - **`fabClaim.ts`:**
    - `type FabClaimOutcome = "claimed" | "owned" | "signed-out" | "not-free" | "failed" | "action"`
    - `interface FabAsset { uid: string; title: string; link: string }`
    - `interface FabAssetResult extends FabAsset { outcome: FabClaimOutcome; step?: "states" | "listing" | "add" | "confirm"; status?: number }`
    - `interface FabClaimRun { signedIn: boolean | null; results: FabAssetResult[] }`
    - `claimFabAssets(assets: readonly FabAsset[], preferred: FabLicenseSlug, request: (r: FabPageRequest) => Promise<FabPageResponse>, pause: () => Promise<void>): Promise<FabClaimRun>`
    - `fabClaimStage(results: readonly FabAssetResult[]): "ok" | "changed" | "action" | null`

- [ ] **Step 1: Write the failing tests**

`fabLicense.test.ts`, on the Task 3 listing fixture:

```ts
it('takes the chosen licence when it is free', () => expect(pickFreeOffer(listing, 'personal')).toEqual({offerId: '86cc7f1333974d3b8ce21c06ee9ca590', slug: 'personal'}));
it('falls back to the other free licence', () => { /* professional priced 65.05 discountedPrice 65.05 -> personal's offer */ });
it('gives nothing when no licence reads exactly 0', () => { /* discountedPrice '0.00' string, 0.01, missing -> null */ });
it('reads an unknown stored licence as professional', () => expect(readFabLicense('enterprise')).toBe('professional'));
```

`fabPageRequest.test.ts`, under the default happy-dom with a stubbed `fetch` and `document.cookie = 'fab_csrftoken=test-token'`:

```ts
it('posts the offer with the CSRF header to add-to-library only', async () => {
  await fabRequestInMainWorld({kind: 'add', uid: 'd998e898-995e-4287-a765-7f60df233438', offerId: '86cc7f1333974d3b8ce21c06ee9ca590'});
  // fetch called once with '/i/listings/d998e898-.../add-to-library', method POST, header x-csrftoken 'test-token',
  // body URLSearchParams offer_id (form-encoded, as the probe sent it); credentials 'same-origin'; redirect 'manual'
});
it('refuses a malformed uid or offer id without a request', async () => { /* uid '../x' -> {status: 0}, fetch not called */ });
it('reports a Cloudflare challenge', async () => { /* 403 with header cf-mitigated: challenge -> challenged true */ });
it('reads a non-JSON answer as body null', async () => { /* text/html -> body null */ });
```

`fabClaim.test.ts`, with a fake `request` keyed by `kind`:

```ts
it('claims an asset not owned with the chosen free licence, then confirms it', async () => { /* states [] -> listing -> add 204 with no body (what Fab answered) -> states acquired -> 'claimed', signedIn true */ });
it('reports owned assets without fetching their listing', async () => { /* acquired true -> 'owned', no 'listing' request */ });
it('stops at 401 as signed out', async () => { /* states 401 -> every result 'signed-out', signedIn false, no 'add' */ });
it('never posts when the price is no longer 0', async () => { /* listing discountedPrice 37.16 -> 'not-free', no 'add' request */ });
it('reads a challenge as action and a plain 403 as failed', async () => { /* states 403 challenged -> all 'action'; add 403 not challenged -> 'failed' step 'add' status 403 */ });
it('keeps going when one listing answers 404', async () => { /* asset 1 listing 404 'failed'; assets 2 and 3 'claimed' */ });
it('marks a confirm without acquired as failed', async () => { /* add 204, states acquired false -> 'failed' step 'confirm' */ });
```

```ts
describe('fabClaimStage', () => {
  it('is OK when anything was claimed or owned', () => expect(fabClaimStage([r('claimed'), r('failed', 404)])).toBe('ok'));
  it('is changed when nothing worked and a call failed', () => expect(fabClaimStage([r('failed', 403)])).toBe('changed'));
  it('ignores calls that got no answer', () => expect(fabClaimStage([r('failed', 0)])).toBeNull());
  it('is action for a challenge', () => expect(fabClaimStage([r('action')])).toBe('action'));
  it('is nothing for signed out or not free', () => expect(fabClaimStage([r('signed-out'), r('not-free')])).toBeNull());
});
```

- [ ] **Step 2: Run them and check they fail**

Run: `npx vitest run entrypoints/utils/fabLicense.test.ts entrypoints/utils/fabPageRequest.test.ts entrypoints/utils/fabClaim.test.ts`
Expected: FAIL. The modules are missing.

- [ ] **Step 3: Implement the three modules**

- **`fabRequestInMainWorld`** builds the URL itself, from `kind`:
  - `blade` → `/i/blades/free_content_blade`
  - `states` → `/i/users/me/listings-states?listing_ids=<a>&listing_ids=<b>`
  - `listing` → `/i/listings/<uid>`
  - `add` → `POST /i/listings/<uid>/add-to-library` with `new URLSearchParams({offer_id})`, `redirect: "manual"`;
    any 2xx is posted (Fab answers 204 with no body)
- **Its input checks.** Each uid must match `/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i` and
  each offer id `/^[0-9a-f]{32}$/i`, else it returns `{status: 0, body: null, challenged: false}` without a request.
- **Its headers.** `x-csrftoken` (read from `document.cookie`), `x-requested-with: XMLHttpRequest` and
  `accept: application/json`, with a 30 s timeout. It catches every error as status 0.
- **`claimFabAssets`** follows the spec's order, with `pause()` between calls. A 401 from `add` turns this asset and the
  rest into `signed-out`. `signedIn` is `true` once `states` answered 200, `false` on its 401, else `null`.

- [ ] **Step 4: Run the tests and check they pass**

Run: the Step 2 command.
Expected: PASS.

- [ ] **Step 5: Run the gates and commit**

Run: `npm run compile && npm test`
Expected: PASS.

```bash
git add entrypoints/utils/fabLicense* entrypoints/utils/fabPageRequest* entrypoints/utils/fabClaim*
git commit -m "feat: Fab claim calls, licence pick and price guard (4.4)"
```

### Task 6: Background Fab claims

**Files:**
- Modify: `entrypoints/background.ts`, `entrypoints/utils/health.ts` (detail key), `entrypoints/utils/listOnly.ts`,
  `entrypoints/utils/problemReport.ts` (the licence on Fab's line), `public/_locales/*/messages.json`
- Test: `entrypoints/tests/background.test.ts`, `entrypoints/utils/problemReport.test.ts`

**Interfaces:**
- Consumes: Task 4's keys and `withFabClaimStatus`, and Task 5's `claimFabAssets`, `fabClaimStage`,
  `fabRequestInMainWorld`, `parseFabPageResponse` and `readFabLicense`.
- Produces:
  - Background methods:
    - `claimFabFreebies(listed: FreeGame[], force: boolean): Promise<void>`
    - `runFabClaimTab(games: FreeGame[], options: { pickedByUser: boolean }): Promise<void>`
    - `readFabPeriodInTab(shouldClaim: boolean, force: boolean): Promise<FreeGame[]>` (the 403 fallback: one tab lists, and claims when asked)
    - `fabPageRequest(tabId: number, request: FabPageRequest): Promise<FabPageResponse>`
    - `waitForFabPage(tabId: number): Promise<boolean>` (false = still challenged after `FAB_CHALLENGE_WAIT_MS = 60_000`)
    - `recordFabClaimRun(run: FabClaimRun, now?: Date): Promise<void>`
  - `PICKABLE_GAME_LISTS[Fab] = "fabGames"`
  - `HEALTH_DETAIL_KEYS` gains `"healthFabSecurityCheck"`

**Since the 4.4 rebase (20 Dec 2026):** the run has two tracks. `getFabGamesList` already runs in `runOtherStores`,
right after Steam (`claimFab` in `OtherStoreChecks`), so "the next store" after Fab is GOG on that track. The storage
listener is `handleStorageChange`. Fab's `add` answers 204 with no body (spec, "what is verified (signed in …)").

- [ ] **Step 1: Write the failing tests in `background.test.ts`**

Mock `browser.scripting.executeScript`, keyed by the request's `kind`, like the Steam free-license tests do.

```ts
it('claims the period in one fab.com tab and records each asset', async () => {
  // 3 listed, none claimed, signed in -> one tabs.create(FAB_FREE_PAGE_URL, active false); tab removed at the end;
  // fabClaimed has 3 uids; fabGames all claimed; claimHistory gains 3 Fab records; counter +3; fabClaimHealth OK;
  // fabLoggedIn true; activity log has one line per asset.
});
it('opens no tab while Fab is recorded signed out, unless forced', async () => {});
it('leaves an asset tried less than a day ago for tomorrow', async () => {});
it('records signed out, clears attempts and shows "!" on a 401', async () => {});
it('closes the tab, stamps attempts and shows no warning when the tab is closed mid-claim', async () => {
  // executeScript rejects ("No tab with id") from the second call on -> results failed status 0;
  // fabClaimHealth unchanged; the run goes on to the next store.
});
it('reports "action" when Cloudflare's check stays for 60 s', async () => {
  // title "Just a moment..." on every poll (fake timers) -> fabClaimHealth action, detailKey healthFabSecurityCheck.
});
it('claims a card's pick through the same tab, list-only mode included', async () => {
  // claimListedGame {platform: Fab, link} -> runFabClaimTab with that asset only, pickedByUser.
});
it('rechecks a Fab sign-in from listings-states', async () => {});
it('reads the period from a fab.com tab when the worker gets 403', async () => {
  // blade fetch 403 (StoreRefusedError) -> one tab, page request {kind: 'blade'} answers the fixture -> fabGames has 3,
  // fabHealth OK; the same tab claims when shouldClaim; one tab in all.
});
```

In `problemReport.test.ts`, check that Fab's line reads `Fab: on, logged in; licence professional`.

- [ ] **Step 2: Run them and check they fail**

Run: `npx vitest run entrypoints/tests/background.test.ts entrypoints/utils/problemReport.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the claim run**

- **`getFabGamesList`.** After storing, if `shouldClaim`, it calls `claimFabFreebies(listed, force)`. When
  `fetchFabFreeContent` throws `StoreRefusedError` (the worker got 403), it reads the period in a fab.com tab instead:
  `readFabPeriodInTab` opens the tab, runs `{kind: "blade"}` through `parseFabFreeContent`, stores the list, and claims
  in that same tab when `shouldClaim` (same selection rules as `claimFabFreebies`). Any other error is thrown to `runStoreCheck` as before.
- **`claimFabFreebies`** follows `claimIndieGalaFreebies` line for line:
  - it prunes `fabClaimed` to the listed uids;
  - it applies the signed-out gate, unless forced, logging "Fab: signed out, so no claim tab opened";
  - it handles attempts through `excludeRecentlyAttempted` and `updateClaimAttempts` on `FAB_CLAIM_ATTEMPTS_KEY`, keyed
    by link;
  - it ends with `runFabClaimTab(toClaim, {pickedByUser: false})`.
- **`runFabClaimTab`:**
  1. Unless picked, it stops with a log line when list-only mode turned on, and adds 1 to `claimTabsThisRun`. It
     never awaits `pickQueue`: since 4.4 only Epic batches wait for picks (`claimGames`), and Fab never uses Epic's
     checkout slot.
  2. It opens the tab inactive and runs `waitForTabToLoad`, then `waitForFabPage`. That polls
     `executeScript({func: () => document.title})` every 3 s, which is also the keep-alive call, until the title isn't
     "Just a moment...".
  3. It runs `claimFabAssets` with the license from `readFabLicense(stored fabLicense)`, `request` set to
     `(r) => this.fabPageRequest(tabId, r)` and `pause` set to `() => this.wait(1000)`.
  4. It calls `recordFabClaimRun`, and in `finally` it removes the tab, ignoring an error.
  5. A tab still challenged gives every asset `action`, with no claim calls.
- **`fabPageRequest`** is `executeScript({target: {tabId}, world: "MAIN", args: [request], func: fabRequestInMainWorld})`
  run through `parseFabPageResponse`. A rejection becomes status 0. While it waits (a page request may take up to its
  30 s timeout), it calls `keepWorkerAlive()` every 3 s, per CLAUDE.md's keep-alive rule: a pending `executeScript`
  doesn't keep Chrome's worker alive.
- **`recordFabClaimRun`** records what the spec lists:
  - `signedIn` goes to `recordLoginState(Fab, …)` when not null;
  - `claimed` and `owned` add to `fabClaimed` and mark `fabGames`;
  - `claimed` also calls `recordConfirmedClaim({platform: Fab, title}, link)`;
  - `signed-out` clears attempts and calls `showProblemBadge()`;
  - every result gets an activity line, `Fab claim <pageAddress(link)>: <outcome>`, with the step and status when failed;
  - `fabClaimStage` decides the claim health: "ok" → `recordHealthOk(Fab, now, "claim")`; "changed" →
    `recordHealthError(Fab, "changed", "<step> <status>", now, "claim")`; "action" → `recordHealthError(Fab, "action",
    {key: "healthFabSecurityCheck"}, now, "claim")`, followed by `showProblemBadge()` for both.
- **Card picks.** Add Fab to `PICKABLE_GAME_LISTS`. `recordListedClaim` gets a `Platforms.Fab` case: no uid, or a uid
  already in `fabClaimed`, means false; otherwise it stamps the attempt. In `claimPick`, read `fabCheck` with the other
  flags and send Fab to `runFabClaimTab([game], {pickedByUser: true})` instead of `claimGames`.
- **Sign-in recheck.** `recheckLogins` gets a Fab entry: while Fab is effective and not recorded signed in, `fetchStore`
  `listings-states` for the first listed uid with `credentials: "include"`. A 200 records `true`; anything else records
  nothing.
- **String.** Add `healthFabSecurityCheck` to all 17 catalogs. English: "Fab asked to check your browser. Open fab.com
  once, then claim again."

- [ ] **Step 4: Run the tests and check they pass**

Run: the Step 2 command.
Expected: PASS.

- [ ] **Step 5: Run the gates and commit**

Run: `npm run compile && npm test && npm run build`
Expected: PASS.

```bash
git add -A entrypoints public/_locales
git commit -m "feat: claim Fab's free assets in one fab.com tab per run (4.4)"
```

### Task 7: Fab in the popup

**Files:**
- Modify: `entrypoints/components/settings/EpicSettings.tsx`, `entrypoints/hooks/useEnabledStores.ts`,
  `entrypoints/hooks/useCardClaims.ts`, `entrypoints/hooks/useCurrentGames.ts`, `entrypoints/popup/style.css` (if the
  select needs it), `public/_locales/*/messages.json`
- Test: `entrypoints/hooks/useCurrentGames.test.ts`, `entrypoints/components/settings/EpicSettings.test.ts` (new; `createElement` rendering as in `useCurrentGames.test.ts`)

**Interfaces:**
- Consumes: `FAB_LICENSE_KEY`, `readFabLicense` and `FabLicenseSlug` from Task 5; `FAB_GAMES_KEY` and `FAB_LOGIN_URL`
  from Task 4.

- [ ] **Step 1: Write the failing tests**

```ts
it('lists Fab assets only while Epic and Fab are on with fab.com granted', () => { /* fabGames 3; fabCheck false -> none; true + granted -> 3 */ });
```

```ts
it('shows the Fab switch under Epic, and the licence select only while Fab is on', async () => {
  // render EpicSettings with epicCheck true, fabCheck true, fab granted
  // -> checkbox labelled "Fab assets" checked; select labelled "Licence" with value professional;
  // change to personal -> storage fabLicense 'personal'. fabCheck false -> no select.
});
```

- [ ] **Step 2: Run them and check they fail**

Run: `npx vitest run entrypoints/hooks/useCurrentGames.test.ts entrypoints/components/settings/EpicSettings.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement it**

- **Hooks.** `useEnabledStores` and `useCardClaims` read `fabCheck`. `useCurrentGames` adds
  `useStorageValue<FreeGame[]>(FAB_GAMES_KEY)` after Epic's games.
- **The Fab switch.** In `EpicSettings`, after iOS: `Checkbox name={t("fabAssets")} id="fab-assets"`. It is checked
  when `access.isOn("fabCheck", fabCheck)`, and toggling it calls `access.setWithAccess("fabCheck", …)`. While Fab is
  on, its `trailing` shows `<HealthStatus platform={Platforms.Fab}/><LoginStatus state={fabLoggedIn}
  loginUrl={FAB_LOGIN_URL} platform={Platforms.Fab}/>`.
- **The licence select.** Under the switch while Fab is on, a `div.sub-row` with `label` `t("fabLicense")` and a
  `<select>` holding `t("fabLicenseProfessional")` and `t("fabLicensePersonal")`, following `ReviewThreshold.tsx`.
- **Strings.** Add the keys to all 17 catalogs:

| Key | English |
|---|---|
| `fabAssets` | "Fab assets" |
| `fabLicense` | "Licence" |
| `fabLicenseProfessional` | "Professional" |
| `fabLicensePersonal` | "Personal" |

Licence names follow the category rule: Fab's own word in that language if Fab shows one, otherwise English.

- [ ] **Step 4: Run the tests and check they pass**

Run: the Step 2 command.
Expected: PASS.

- [ ] **Step 5: Run the gates and commit**

Run: `npm run compile && npm test && npm run build`
Expected: PASS.

```bash
git add -A entrypoints public/_locales
git commit -m "feat: Fab assets switch and licence choice under Epic Games (4.4)"
```

### Task 8: Fab joins saved chip selections when switched on

**Files:**
- Modify: `entrypoints/utils/platformFilter.ts`, `entrypoints/background.ts` (the `storage.onChanged` listener)
- Test: `entrypoints/utils/platformFilter.test.ts`, `entrypoints/tests/background.test.ts`

**Interfaces:**
- Produces:
  - `CLAIMED_VISIBLE_PLATFORMS_KEY = "claimedVisiblePlatforms"` (and `ClaimedList.tsx` uses it)
  - `withStoreShown(stored: unknown, platform: Platforms): Platforms[] | undefined`, which gives `undefined` when
    nothing is stored
  - background `handleFabSwitchOn(): Promise<void>`

- [ ] **Step 1: Write the failing tests**

```ts
it('adds Fab to a saved chip list', () => expect(withStoreShown(['Epic Games', 'Steam'], Platforms.Fab)).toEqual(['Epic Games', 'Steam', 'Fab']));
it('leaves an unsaved list unsaved', () => expect(withStoreShown(undefined, Platforms.Fab)).toBeUndefined());
```

```ts
it('shows Fab in both saved chip lists when fabCheck turns on, from any writer', async () => {
  // visiblePlatforms ['Steam'], claimedVisiblePlatforms unset; set fabCheck true from the background's side
  // -> visiblePlatforms ['Steam', 'Fab'], claimedVisiblePlatforms still unset.
});
```

- [ ] **Step 2: Run them and check they fail**

Run: `npx vitest run entrypoints/utils/platformFilter.test.ts entrypoints/tests/background.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement it**

In the listener, `changes.fabCheck?.newValue === true && changes.fabCheck.oldValue !== true` → `handleFabSwitchOn()`.
That updates both keys through `updateStorageItem` with `withStoreShown`, writing only when the result is defined and
changed.

- [ ] **Step 4: Run the tests, then the gates, then commit**

Run: the Step 2 command, then `npm run compile && npm test`
Expected: PASS.

```bash
git add entrypoints/utils/platformFilter* entrypoints/background.ts entrypoints/tests/background.test.ts entrypoints/components/ClaimedList.tsx
git commit -m "fix: a store switched on joins the saved chip selections (4.4)"
```

### Task 9: Canary check for Fab

**Files:**
- Modify: `canary/stores.canary.ts`

- [ ] **Step 1: Add `describe('Fab')`, following the GOG block's pattern**

```ts
it('lists the period with the parser the extension uses', async (ctx) => {
  const response = await storeFetch(FAB_BLADE_URL, {headers: {Accept: 'application/json'}});
  skipIfBlocked(response, 'Fab', ctx.skip);
  expect(() => parseFabFreeContent(await response.json())).not.toThrow();
});
it('answers listings-states signed out with 401', async (ctx) => { /* listing_ids=<first listed uid, or the fixture's> -> 401 */ });
it('gives each listed asset licences with an offer id and a numeric price', async (ctx) => { /* /i/listings/<uid> */ });
```

- [ ] **Step 2: Run it locally**

Run: `npm run canary -- -t Fab`
Expected: 3 passed (or skipped with a warning if Fab blocks this machine; then say so in the task report).

- [ ] **Step 3: Commit**

```bash
git add canary/stores.canary.ts
git commit -m "test: canary checks Fab's free list, sign-in answer and licences (4.4)"
```

### Task 10: Docs, release checks and the live claim (human steps marked)

**Files:**
- Modify: `../CLAUDE.md` (Fab's modules and rules; hidden entries; `PICKABLE_GAME_LISTS` now has Fab; 17 catalogs),
  `package.json` (version `4.4.0`), `docs/superpowers/specs/2026-12-16-fab-assets-and-hidden-games-design.md` (what was
  verified live)

- [ ] **Step 1: Update CLAUDE.md in the style of the existing entries**

Cover Fab's modules, the one-tab claim, the price guard, `fabClaimStage`, the Epic dependency, the chip addition and
`hiddenGames`, which only the popup reads.

- [ ] **Step 2: Bump the version and run every gate**

Run: `npm run compile && npm test && npm run build && npm run build:firefox && npm run release-check`
Expected: all pass. `release-check` finds no new required permission.

- [ ] **Step 3: Check the popup in Firefox and at phone width**

Use `web-ext run` with a fresh profile. Check Fab's switch and its prompt, the licence select, Hide and Unhide in both
tabs, the Hidden info tip on tap, and the chips with Fab.
Expected: matches the spec. Take a screenshot of each tab.

- [ ] **Step 4: Live Fab claim (human: the user signs in to fab.com in the test profile)**

1. Chrome claims one asset from its card.
2. Firefox claims another from its card.
3. A scheduled run in Chrome claims the last.
4. Each shows "In library" in Free Games and appears in Claimed. On fab.com, each is in My Library with the chosen
   licence.
5. A second run opens no Fab tab, and the activity log shows no claim lines.

Expected: all five steps as described.

- [ ] **Step 5: Epic's live claim for the release gate**

Run: `npm run live-claim`
Expected: a `live-claim: PASS 4.4.0 build <hash>` line, kept for the version-bump PR's description.

- [ ] **Step 6: Commit**

```bash
git add ../CLAUDE.md package.json package-lock.json docs/superpowers
git commit -m "docs: Fab and hidden entries in CLAUDE.md; 4.4.0"
```
