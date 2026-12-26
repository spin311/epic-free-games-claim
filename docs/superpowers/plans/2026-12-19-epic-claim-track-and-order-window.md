# Epic claim track and order window Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Epic's claims run beside the other stores, never more than 3 Epic orders in any 5 minutes and 15 s apart
(runs and card picks alike), a gate no longer holds the other Epic games, and the popup and each claim's note say
what wait came before a claim.

**Architecture:** Pure pacing rules in `utils/claimPacing.ts` (the order window, the spacing, the wait note). The
background keeps one Epic checkout slot: every Epic claim tab, a run's, a pick's or a gate tab's after its gate, gets
the slot through the same wait before it orders. Orders are counted from a new content-script message and kept in
`storage.local`. `runFreeGamesChecks` runs Epic's track and the other stores' track at once.

**Tech Stack:** WXT WebExtension (Chrome MV3, Firefox MV2), React 19, TypeScript, Vitest (`WxtVitest`, `fakeBrowser`,
the content-script harness in `entrypoints/tests/epicCheckoutStall.test.ts`).

**Spec:** `docs/superpowers/specs/2026-12-18-epic-claim-track-and-order-window-design.md`

## Global Constraints

- Work on local branch `feat/4.4` in `.worktrees/4.4`, after the schedule plan
  (`2026-12-19-schedule-fixes-and-region-list.md`); commands run in `wxt-dev-wxt/`. Commit locally, never push, never
  `git pull`.
- No new permission, host or content-script match. Tab showing stays as in 4.3.3, except that only one gate tab is in
  front at a time.
- No free Epic game is skipped by pacing: waits only delay; a stop reason (signed out, list-only) is the only thing that
  ends a run's claims, as today.
- Two Epic checkouts never run at once.
- MV3 keep-alive: every background wait makes an extension API call at least every 3 s (`pauseWithKeepAlive`,
  `waitForTabToClose`).
- Values: `EPIC_CLAIM_SPACING_MS` = 15 000, `EPIC_ORDER_WINDOW_MS` = 300 000, `EPIC_ORDERS_PER_WINDOW` = 3; the
  3 s `CLAIM_TAB_SPACING_MS` stays; the random 30 to 90 s pause and `randomEpicPauseMs` go.
- New stored keys `epicRecentOrders` and `epicNextClaimAt` stay readable when absent or corrupt; nothing is added to
  `release/userState.ts` before 4.4.0 ships.
- New popup strings in all 17 catalogs with English descriptions, `npx wxt prepare`; plain short text, no em dashes,
  an "i" tip instead of a hint line.
- Code comments only for a non-obvious why. Gates after each task: `npm run compile`, `npm test`.

## Review Focus

- The clock set back (or a stored order time in the future): such orders are dropped, so no wait longer than 5 minutes
  can come from them. Test in Task 1.
- A worker stopped mid-wait: `epicNextClaimAt` left behind is in the past or cleared at start, and the popup never
  shows a past wait. Tests in Tasks 3 and 4.
- The tab holding the checkout slot closed by the user while the worker slept: a holder whose tab is no longer open
  frees the slot. Test in Task 3.
- List-only switched on, or Epic recorded signed out, during a window wait: no tab opens after the wait. Test in Task 3.
- `epicRecentOrders` corrupt (not an array, strings, NaN): read as no orders. Test in Task 1.

---

### Task 1: The order window and the wait note, as pure rules

**Files:**
- Modify: `entrypoints/utils/claimPacing.ts`
- Test: `entrypoints/utils/claimPacing.test.ts`

**Interfaces:**
- Produces:
  - constants above, and `EPIC_RECENT_ORDERS_KEY = "epicRecentOrders"`
  - `readRecentOrders(value: unknown, now: number): number[]`: finite numbers within the last `EPIC_ORDER_WINDOW_MS`
    and not after `now`, ascending
  - `type EpicWaitReason = "window" | "spacing"`
  - `epicClaimWait(input: { orders: readonly number[]; lastCheckoutEndedAt: number | null; now: number }): { waitMs: number; reason: EpicWaitReason | null }`:
    the longer of the spacing (`lastCheckoutEndedAt + EPIC_CLAIM_SPACING_MS - now`) and the window (with `k` orders in
    the window and `k >= 3`: `orders[k - 3] + EPIC_ORDER_WINDOW_MS - now`); `reason` names the longer one, null at 0
  - `describeEpicClaimWait(input: { waitedMs: number; reason: EpicWaitReason | null; ordersInWindow: number }): string`
  - `withWaitNote(waitNote: string, note: string | undefined, maxLength: number): string`: `waitNote` whole, then
    `"; "` and the note; when too long, the note's start gives way (`"…"` + its end), since a checkout note's oldest
    steps matter least

- [ ] **Step 1: Write the failing tests:**
  - `readRecentOrders`: not an array → `[]`; strings and NaN dropped; older than 5 min dropped; later than now dropped;
    sorted.
  - `epicClaimWait`: no orders, no checkout → `{0, null}`; 2 orders in the window → 0; orders at 0, 35 s, 70 s, now
    90 s → `{210_000, "window"}`; 3 orders spread over more than 5 min → 0; last checkout ended 5 s ago → `{10_000,
    "spacing"}`; both → the longer with its reason.
  - `describeEpicClaimWait`: `{0, null, 0}` → `"0 orders in 5 min"`; `{220_000, "window", 2}` → `"waited 3:40 for
    the order window; 2 orders in 5 min"`; `{12_000, "spacing", 1}` → `"waited 12 s after the last checkout; 1 order
    in 5 min"`.
  - `withWaitNote`: short note → `"wait; note"`; undefined → the wait note alone; a 400-character note with
    `maxLength` 400 → length 400, starts with the wait note, ends with the note's end.
- [ ] **Step 2:** Run `npx vitest run entrypoints/utils/claimPacing.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** them; remove `EPIC_CLAIM_PAUSE_MIN_MS`, `EPIC_CLAIM_PAUSE_MAX_MS`, `randomEpicPauseMs`
  and their tests; rewrite the file's opening comment (captchas follow the recent orders, not the gap:
  `.handoff-4.4/epic-pause-data.md` is local, so say it in one line).
- [ ] **Step 4:** Until Task 3, `pauseBetweenEpicClaims` pauses `EPIC_CLAIM_SPACING_MS` with keep-alive, so
  `background.ts` compiles; the background tests that expected 30 to 90 s now expect 15 s. Run
  `npm run compile && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: Epic's order window and wait note as pure rules`.

### Task 2: Claim tabs report each order

**Files:**
- Modify: `entrypoints/epic.content.ts` (`runClaim`, `orderStep`, `completePurchase`), `entrypoints/background.ts`
  (`handleMessage`, new `recordEpicOrder`, new `readEpicOrders`, new `now`)
- Test: `entrypoints/tests/epicCheckoutStall.test.ts` (or a new `entrypoints/tests/epicOrderReport.test.ts` on the
  same harness), `entrypoints/tests/background.test.ts`

**Interfaces:**
- Consumes: Task 1's `EPIC_RECENT_ORDERS_KEY`, `readRecentOrders`.
- Produces: message `{ target: "background", action: "epicOrderPlaced" }`, sent at most once per claim tab;
  `background.now(): number` (Date.now, replaced in tests); `background.recordEpicOrder(): Promise<void>`;
  `background.readEpicOrders(): Promise<number[]>`.

- [ ] **Step 1: Write the failing content tests:** a free checkout whose "Add to library" is clicked sends
  `epicOrderPlaced` once, right after the click; a quick purchase (the launcher dialog after "Get", no checkout frame)
  sends it once when the claim is done; a game already "In Library" and a checkout held as paid send none.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement** `reportOrderPlaced()` in `epic.content.ts`, guarded by a per-page flag: called when
  `orderStep` returns `'clicked'`, and when `completePurchase` returns `done` with no free click made. A failed send is
  logged and ignored, like `reportCheckoutStarted`.
- [ ] **Step 4: Write the failing background tests:** `epicOrderPlaced` appends `now()` to `epicRecentOrders` through
  `updateStorageItem`, pruned to the window; two at once both land; a corrupt stored value is replaced.
- [ ] **Step 5: Implement** the handler, `recordEpicOrder` and `readEpicOrders` (`readRecentOrders(stored, this.now())`).
- [ ] **Step 6:** Run `npm run compile && npm test`. Expected: PASS.
- [ ] **Step 7: Commit** `feat: Epic claim tabs report each order, quick purchases included`.

### Task 3: One checkout slot and the wait before every Epic claim tab

**Files:**
- Modify: `entrypoints/background.ts` (`claimGames`, `readyForNextClaim`, `pauseBetweenEpicClaims` removed, new
  `waitForEpicTurn`, `reportHealth` handler, new fields), `entrypoints/utils/claimProgress.ts`
- Test: `entrypoints/tests/background.test.ts` (`describe('Epic claims, one at a time')`)

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces:
  - fields `epicCheckoutHolder: number | "opening" | null`, `lastEpicCheckoutEndedAt: number | null`,
    `epicClaimWaitNotes: Map<number, string>`
  - `waitForEpicTurn(stopReason: () => Promise<ClaimStop | null>): Promise<{ stop: ClaimStop | null; note: string }>`
  - `waitForEpicClaimTab` and `waitForClaimTabToClose` return `TabWaitOutcome` (`"closed" | "timed out"`; Task 5 adds
    `"released"`)
  - `EPIC_NEXT_CLAIM_AT_KEY = "epicNextClaimAt"` (epoch ms or null) and `readEpicNextClaimAt(value: unknown, now: number): number | null`
    (null when absent, invalid or not after `now`) in `claimProgress.ts`

- [ ] **Step 1: Rewrite the pacing tests** on `pacedRunner` (its virtual clock drives `runner.now` too):
  - six Epic games, each tab open 20 s and ordering: tabs open at 0, 35 s, 70 s (15 s after each close), the fourth
    once the first order is 5 minutes old, then 15 s spacing again;
  - a tab that started no checkout is followed by the 3 s spacing only;
  - a card's pick 2 minutes after three orders waits for the window (`claimGames([game], undefined, { pickedByUser: true })`);
  - the keep-alive gap stays under 10 s through a 4-minute window wait (`longestGap(apiCalls)`);
  - list-only switched on during a window wait (in the keep-alive stub): no tab opens, logged "stopped because
    list-only mode was switched on";
  - `epicNextClaimAt` holds the window wait's end while it lasts, and is null after; never set for a spacing wait;
  - a holder tab that is no longer open (`tabs.get` rejects) frees the slot;
  - a claim tab's `reportHealth` note starts with its wait note (`"0 orders in 5 min; …"`), and its log line too.
- [ ] **Step 2:** Run the suite. Expected: FAIL.
- [ ] **Step 3: Implement** `waitForEpicTurn`: loop until the slot is free (holder null, or a tab id `isTabOpen` says
  is gone) and `epicClaimWait({ orders: await this.readEpicOrders(), lastCheckoutEndedAt, now: this.now() })` is 0,
  waiting with `pauseWithKeepAlive` (3 s steps while the slot is taken); while the reason is "window" store
  `epicNextClaimAt`, clear it when the wait ends; ask `stopReason` before and after any wait; on the way out set the
  holder to `"opening"` and return `describeEpicClaimWait` of the total wait.
- [ ] **Step 4:** In `claimGames`, before each Epic game's tab (the first included, run or pick): `waitForEpicTurn`;
  a stop ends the loop as today. After opening: holder = the tab id, `epicClaimWaitNotes.set(tabId, note)`. After its
  wait ends: free the holder if it is still this tab; if the tab started a checkout and closed (not timed out),
  `lastEpicCheckoutEndedAt = this.now()`. `readyForNextClaim` keeps the 3 s spacing for every pair (the 15 s is
  measured from the close, so those 3 s count toward it). Delete `pauseBetweenEpicClaims`.
- [ ] **Step 5:** In the `reportHealth` handler, for a tab in `epicClaimWaitNotes`, pass
  `withWaitNote(waitNote, note, MAX_HEALTH_NOTE_LENGTH)` to `recordHealthError` and the log line, for OK and problems
  alike. Delete the tab's entry when the claim's wait for it ends.
- [ ] **Step 6:** In `main`, clear `epicNextClaimAt` at start (no wait survives the worker).
- [ ] **Step 7:** Run `npm run compile && npm test`. Expected: PASS.
- [ ] **Step 8: Commit** `feat: at most 3 Epic orders in 5 minutes, 15 s apart, for runs and card picks (#401)`.

### Task 4: The popup shows Epic's wait

**Files:**
- Modify: `entrypoints/components/PopupHeader.tsx`, `entrypoints/utils/popupText.ts`, all 17 `messages.json`
- Test: `entrypoints/utils/popupText.test.ts`

**Interfaces:**
- Consumes: Task 3's `EPIC_NEXT_CLAIM_AT_KEY`, `readEpicNextClaimAt`.
- Produces: `epicWaitLabel(nextClaimAt: unknown, now: Date): string | null`; keys `headerNextEpicGame` "Next Epic game
  in $TIME$" ($TIME$ as m:ss) and `headerNextEpicGameTip` "Epic asks for a captcha after more than 3 claims in
  5 minutes, so the next one waits."

- [ ] **Step 1: Write the failing tests:** absent, invalid or past → null; 220 s ahead → "Next Epic game in 3:40";
  59 s → "0:59".
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement** it, add both keys to all 17 catalogs, `npx wxt prepare`.
- [ ] **Step 4:** `PopupHeader` reads `epicNextClaimAt` live; while `epicWaitLabel` gives a label it shows that label
  with an `InfoTip` (the tip key) in place of `runStatusLabel`, whether or not `isClaiming` is set (a card's pick waits
  outside a run); a 1 s tick runs only while a wait shows.
- [ ] **Step 5:** Run `npm run compile && npm test`. Expected: PASS.
- [ ] **Step 6:** `npm run build`; in Chromium set `epicNextClaimAt` to now + 3 min from the service worker console:
  the header counts down, the tip opens on hover and tap, nothing wraps at 360 px; it goes at 0. Same in Firefox.
- [ ] **Step 7: Commit** `feat: the popup says when Epic's next claim comes, and why it waits`.

### Task 5: A gate leaves Epic's track

**Files:**
- Modify: `entrypoints/epic.content.ts` (`waitForUser`, `runClaim`), `entrypoints/background.ts` (new fields,
  `handleMessage`, `waitForClaimTabToClose`, `showStalledCheckout`, `main`, new `answerCheckoutTurn`,
  `showGateTab`, `handleTabRemoved`)
- Test: a content test on the harness (gate page markup as in `entrypoints/utils/epicPageState.test.ts`),
  `entrypoints/tests/background.test.ts`

**Interfaces:**
- Consumes: Task 3's slot, `epicClaimWait`, `EPIC_NEXT_CLAIM_AT_KEY`.
- Produces:
  - messages `epicGateWaiting` (no data; the tab from `sender`) and `epicCheckoutTurn` answered
    `{ waitMs: number }` (0 = the slot is this tab's now)
  - fields `epicGateTabs: Set<number>`, `shownGateTab: number | null`, `gateTabsToShow: { tabId: number; windowId?: number }[]`
  - `CHECKOUT_TURN_POLL_MAX_MS = 15_000` and `CHECKOUT_TURN_MAX_WAIT_MS = 15 * 60_000` in `claimPacing.ts`

- [ ] **Step 1: Write the failing content tests:** a gate sends `reportHealth` "action" and `epicGateWaiting`, and no
  `bringTabToFront`; Cloudflare's check still sends `bringTabToFront`; once the gate is passed the tab sends
  `epicCheckoutTurn` before clicking "Get", waits while the answer's `waitMs` is above 0 (asking again after at most
  15 s), and clicks once it is 0; no answer, or 15 minutes of waiting, → it clicks (the claim goes on).
- [ ] **Step 2: Implement** the content side. After the turn, read the page again: a fresh "Get" is clicked, any other
  state goes through `runClaim`'s usual branches.
- [ ] **Step 3: Write the failing background tests:**
  - a run's tab that sends `epicGateWaiting` is no longer waited for: the next Epic game opens 3 s later, the holder
    is freed, no 15 s spacing (no "Get");
  - the first gate tab is brought forward, a second is not until the first is removed, then it is;
  - `epicCheckoutTurn` from a gate tab while the run's tab holds the slot → `waitMs` > 0; after three orders in the
    window → the window's wait and `epicNextClaimAt` set; with the slot free and no wait → 0 and the gate tab holds it;
  - a run's next Epic tab waits while a gate tab holds the slot, and goes on 15 s after that tab is removed if it
    started a checkout;
  - `showStalledCheckout` answers "left" while the window's selected tab is a gate tab;
  - the run ends without waiting for a gate tab it moved past.
- [ ] **Step 4: Implement** the background side:
  - `epicGateWaiting`: add the tab to `epicGateTabs`; `showGateTab`: bring it forward (`bringTabToFront`) when no
    shown gate tab is still open, else queue it.
  - `waitForClaimTabToClose`'s check counts a tab in `epicGateTabs` as closed (a released tab, logged once:
    "Epic claim <page>: waits for the user at a gate, so the next game goes on").
  - `answerCheckoutTurn(tabId)`: slot taken by another open tab → `{ waitMs: 3000 }`; else the `epicClaimWait`
    (storing `epicNextClaimAt` for a window wait); at 0 the tab becomes the holder.
  - `handleTabRemoved(tabId)`, from `browser.tabs.onRemoved` in `main`: only for tabs in `epicGateTabs`: drop it, free
    the slot if it held it, set `lastEpicCheckoutEndedAt` if it started a checkout (`epicCheckoutTabs.delete`), and
    show the next queued gate tab still open. Delete its `epicClaimWaitNotes` entry for any tab.
  - `showStalledCheckout`: "left" when the window's selected tab is in `epicGateTabs`.
- [ ] **Step 5:** Run `npm run compile && npm test`. Expected: PASS.
- [ ] **Step 6: Commit** `feat: an Epic gate waits for the user without holding the other Epic games`.

### Task 6: Epic's track beside the other stores

**Files:**
- Modify: `entrypoints/background.ts` (`runFreeGamesChecks`, new `runOtherStores`, `describeRun`, `recordStoreOk`,
  `recordStoreFailure`, `claimGames`'s progress and `pickQueue` lines, new `claimProgressHolder`)
- Test: `entrypoints/tests/background.test.ts`

**Interfaces:**
- Produces: `runOutcomes: { platform: Platforms; outcome: string }[]`; `RUN_STORE_ORDER: readonly Platforms[]`
  (Epic, Steam, GOG, IndieGala, Prime Gaming); `claimProgressHolder: Platforms | null`.

- [ ] **Step 1: Write the failing tests:**
  - with an Epic claim tab held 10 minutes (captcha), Steam's listing and claim tab happen in the first minute, and the
    run ends after the Epic tab closes;
  - the run's log line lists Epic first whichever track finished first;
  - Epic's progress ("2 of 3") isn't overwritten or cleared by Steam's claims meanwhile; Steam's shows when Epic isn't
    claiming;
  - a run's Steam claims don't wait for a card's Epic pick; a run's Epic claims still do (`pickQueue`);
  - an error thrown in the other stores' track doesn't stop Epic's, and the other way round (each is logged).
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement:** after `await contentScriptSync`, `await Promise.allSettled([epicTrack(), this.runOtherStores(...)])`
  where `runOtherStores` holds today's Steam, GOG, wheel, IndieGala and Prime Gaming code in today's order; a rejected
  track is logged with `logError`. `describeRun` sorts by `RUN_STORE_ORDER`. `claimGames` (not a pick): Epic always
  takes `claimProgressHolder`, another store only when it is null; a call writes and clears `CLAIM_PROGRESS_KEY` only
  while it holds it. Only Epic batches await `pickQueue`.
- [ ] **Step 4:** Run `npm run compile && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: the other stores no longer wait for Epic's claims (#183)`.

### Task 7: Docs, gates and the live checks

**Files:**
- Modify: `CLAUDE.md` (`claimPacing.ts`, run orchestration, the gate, `PopupHeader`), the spec's status line

- [ ] **Step 1:** Update `CLAUDE.md`: the two tracks; the slot, window and spacing on every path; the order message;
  gates leaving the track and one gate tab in front; the wait note; the header's wait line.
- [ ] **Step 2:** Run `npm run compile && npm test && npm run build && npm run build:firefox`. Expected: all pass.
- [ ] **Step 3:** Hand Svit the live checks (they need a signed-in test account with unowned games): "Claim now" with
  four or more Epic games in Chrome (the fourth waits for the window, the header counts down, Steam finishes first);
  the same in Firefox in a background window; a card pick right after; `npm run live-claim` on the final build.
- [ ] **Step 4: Commit** `docs: describe Epic's claim track, order window and gate release`.
