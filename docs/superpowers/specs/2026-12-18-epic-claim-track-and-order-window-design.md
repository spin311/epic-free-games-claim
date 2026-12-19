# Epic claims on their own track, paced by recent orders (4.4.0)

Status: built on feat/4.4 (19 Dec 2026), not released; live checks pending.

Svit, 18 Dec 2026. Part of 4.4.0 with Fab, Hide, the store-filter fix and the schedule fixes
(`2026-12-18-schedule-and-region-list-design.md`).

## Why

Users call claiming slow (#183 "Speed"). The cause is the run's order, not the stores:

- `runFreeGamesChecks` (background.ts) checks Epic, then Steam, GOG, IndieGala's wheel, IndieGala and Prime Gaming,
  one after another. Epic's listing includes its claims, which run one tab at a time with a random 30 to 90 s pause
  after each checkout. In #386's run Steam started 10 minutes after "Claim now".
- A captcha, an Epic gate (age, PIN) or Cloudflare's check holds an Epic claim tab for up to 10 minutes, and with it
  every store after Epic.
- The 30 to 90 s pause was added in 4.2.0 as an experiment against captchas. The problem reports now show it doesn't
  do what it was meant to (`.handoff-4.4/epic-pause-data.md`, 1,054 claims from 226 report logs, git-ignored):
  - Captchas follow how many free orders were placed in the last few minutes, not the gap before a checkout. In
    4.2.0 and later a checkout after 3 orders in the 5 minutes before it got a captcha 6 times in 13; after 0 to 2
    orders, 3 in 217 (p < 0.001).
  - It isn't the game: Bunnyhop had no captcha in 26 tries as the first order and 3 in 7 as the fourth.
  - The pause didn't help at the fourth order: 7 in 23 with no pause (4.1.5), 7 in 28 with it.
  - Opening a checkout without ordering doesn't count: the 286 checkouts 4.3.0 and 4.3.1 stopped before the order
    had no captcha.
  - Scheduled runs met 1 captcha in 49 checkouts: they rarely place four orders. "Claim now" with the week's list,
    often right after installing, does.

What the user wants: claims as fast as is safe, with no more captchas than today, and without the extension taking
the tab of someone who is browsing.

## Goals

- The other stores no longer wait for Epic: Steam, GOG, IndieGala and Prime Gaming are checked and claimed while
  Epic's claims run.
- Epic's first three orders in a few minutes go through quickly: 15 s apart instead of 30 to 90 s.
- No more captchas than today: never more than 3 Epic orders in any 5 minutes.
- A game behind an Epic gate no longer holds the other Epic games.
- The popup says when Epic is waiting before its next game, and why.
- Each claim's note says what wait came before it, so 4.4's reports can tune the window.

## Non-goals

- The tab setting "Show a game's tab when it needs you". Dropped for now (Svit, 18 Dec 2026: "keep the focusing tab
  when needed behaviour for now"). Claim tabs are brought forward exactly as in 4.3.3: a captcha, gate or Cloudflare
  tab always; a stalled checkout only for a claim the user started or while no browser window has focus.
- A separate window for claim tabs (a full-screen Mac opens it in its own Space; with several monitors it lands
  anywhere).
- The `idle` API to tell whether the user is away: it needs a new permission.
- Detecting Epic's rate-limit text (outside PR #131): no report shows one. #131's step-up of the pause after each
  captcha isn't supported by the data either: there is no paced data after a captcha (only 3 checkouts).
- Two Epic checkouts at the same time. That stays forbidden.

## Anti-goals

These would make it a failure even if it works:

- More captchas than 4.3.3 on runs of four or more Epic games.
- A free Epic game skipped because of pacing. Waiting is fine; leaving a game unclaimed is not (standing rule: no
  guard skips a free Epic game).
- A run left "in progress" by a wait that never ends, or by a worker stopped mid-wait.
- Taking the user's tab more often than 4.3.3 does.

## Constraints

- 20,000+ users, `RELEASING.md`: no new permission, host or content-script match; stored data stays readable; a
  release that changes claiming goes to Chrome at 10% for a day.
- MV3: Chrome ends the worker after about 30 s without an extension event or API call. Every wait keeps calling
  `runtime.getPlatformInfo` or `tabs.get` every 3 s (`claimPacing.ts`'s keep-alive rule). Anything that must outlive
  the worker (the recent orders, between two card picks minutes apart) goes to storage.
- Firefox (MV2) keeps no alarms across a restart and slows background tabs (Epic's checkout took up to 56 s there).
- All 17 catalogs get every new popup string. Popup text is as short as possible: no hint lines, an "i" tip only
  where needed.

## Approaches

1. **Epic on its own track (picked, Svit 18 Dec 2026).** A run starts Epic (listing, then claims) and the other stores
   at the same time; the run ends when both are done. A captcha or Cloudflare's check holds only Epic.
2. **The other stores' work inside Epic's pauses.** Rejected: it is still one queue, so a 10-minute captcha still
   blocks everything, and it's more code for less gain.
3. **Every store in parallel.** Rejected: only Epic is slow. The other stores open their claim tabs 3 s apart and
   don't wait for them, so splitting them gains seconds and multiplies the shared-state cases.

For the pause between Epic orders, with the report data in front of him (Svit, 18 Dec 2026):

1. **At most 3 orders in any 5 minutes, 15 s between Epic claims (picked).** The data supports a short gap for the
   first three orders and points at the order count, not the gap, for the fourth.
2. **15 s always, accept captchas.** Fastest; about half of fourth-and-later orders in a "Claim now" burst would meet
   a captcha.
3. **Keep 30 to 90 s.** No measured gain for orders one to three, no help at the fourth.

The plan from earlier on 18 Dec ("short normally, the long pause for a week after this browser met a captcha") is
dropped: whether a long pause after a captcha helps can't be measured from the reports.

## The design

### 1. Two tracks in a run

`runFreeGamesChecks` runs two tracks at once and returns when both have settled:

- **Epic's track:** `runStoreCheck(Platforms.Epic, …)` as today: its listing (curated feed and extras), then
  `claimEpicGames`.
- **The other stores' track:** Steam, GOG, IndieGala's wheel, IndieGala, Prime Gaming, in today's order and with
  today's error handling.

One track failing never stops the other (each store's errors are already caught and recorded per store). Both wait
for `contentScriptSync` first, as today.

What both tracks share, and the rule for each:

- `isRunInProgress`, `isClaiming`, the "…" badge: one run, set at its start and cleared once both tracks end.
  "Claim now" and "Try again" stay ignored while it runs.
- `runOutcomes`: the run's log line lists stores in a fixed order (Epic first, then as today), whichever finished
  first.
- `claimTabsThisRun`: counts both tracks' tabs.
- `storeChecksThisRun` / `unreachableStoresThisRun`: unchanged meaning (the offline retry and `lastOpened` rules).
- List-only switched on mid-run and a store recorded signed out: each track asks before each of its claims, as today.
- `CLAIM_PROGRESS_KEY` ("Claiming 2 of 5"): Epic's claims own it while Epic claims two or more games. Another store's
  claims write it only while Epic isn't claiming. (My call: Epic is the store that takes minutes; the others' tabs
  open 3 s apart and the line would flicker between stores.)
- `pickQueue`: a run's Epic claims wait for an Epic pick still going (two Epic checkouts never at once). The other
  track no longer waits for picks: its tabs don't check out with Epic. (My call.)
- The run-result badge (`showRunResult`), `addListedClaims`, `notifyNewGames` and the run's log line run once, after
  both tracks.

### 2. The order window

An **order** is a free order Epic took: a claim tab clicking Epic's free-order button ("Add to library" in any of
Epic's languages), or a claim Epic completed on "Get" alone (the quick purchase that ends on the launcher dialog, with
no order button: 13 of 126 checkouts in 4.2.x, Bunnyhop and Sandrock among them). Opening a checkout, a page already
"In Library", or a claim stopped before the order button is no order. The claim tab tells the background at the click,
or when the claim completes with no click (a new message, like today's `epicCheckoutStarted`). (My call: the report
analysis counted only clicked orders, so counting quick purchases too is the cautious side of the limit.)

The background keeps the times of the recent orders: in memory, and in `storage.local` (`epicRecentOrders`, pruned
to the last 5 minutes), so two card picks minutes apart see each other across a worker restart. A new stored key goes
into `release/userState.ts` once 4.4.0 ships.

Before an Epic claim tab opens, on every path (a scheduled run, "Claim now", "Try again", a card's pick):

- **Spacing:** at least 15 s after the previous Epic claim tab that clicked "Get" closed. Today's 3 s spacing stays
  after a tab that never got to "Get" (owned games, gates, signed out).
- **Window:** while 3 orders fall within the last 5 minutes, wait until the oldest of them is 5 minutes old.

The wait keeps the worker alive (`pauseWithKeepAlive`) and asks the run's stop reasons before and after, as
`readyForNextClaim` does today (no wait is spent on a stop). Card picks wait the same way: they already queue one
after another (`pickQueue`), and the user's click is answered at once.

The numbers are named constants in `claimPacing.ts` (`EPIC_CLAIM_SPACING_MS` 15 s, `EPIC_ORDER_WINDOW_MS` 5 min,
`EPIC_ORDERS_PER_WINDOW` 3), replacing the 30 to 90 s pause and `randomEpicPauseMs`. Randomness goes: it was there to
look less mechanical, and the data shows no effect of the gap.

Example, "Claim now" with six unowned Epic games, each about 20 s to claim: orders at about 0:20, 0:55 and 1:30;
the fourth waits until 5:20, the fifth until 5:55, the sixth until 6:30. Today the same run takes about 6 to 7
minutes with the other stores waiting; after the change the other stores are done in the first minute.

### 3. Gates leave the track; captchas and Cloudflare hold it

Today an Epic gate (date of birth, age verification, parental PIN) holds its tab and the run for up to 10 minutes
(`waitForUser` in epic.content.ts).

- A **gate** no longer holds Epic's track. The tab tells the background it is waiting for the user; the background
  stops waiting for that tab and goes on to the next Epic game. The tab keeps its 10 minutes, its notice and its
  "action" warning, and is brought forward as today. If the user passes the gate, the tab asks the background for its
  turn before clicking "Get": it gets one when no other Epic claim tab is in checkout and the spacing and window allow.
  Its order then counts in the window like any other.
- A **captcha** and **Cloudflare's check** still hold the track: they belong to the whole browser, so the next game
  would meet them too.
- A run doesn't wait for a gate tab it has moved past: the run ends when its other games are done. The gate tab
  reports on its own, as a claim tab finishing outside a run does today (the badge is worked out again on its OK).
- **One gate tab in front at a time.** An account's own age controls (age verification, parental PIN) gate every
  mature game, so one run can leave several gate tabs. Only the first is brought forward; the next is brought forward
  when the one before it closes. While a gate tab waits for the user and is the selected tab, a stalled checkout is
  not switched to. (My call, from "keep the focusing tab when needed behaviour for now": in 4.3.3 the held track
  meant one gate tab at a time, and a PIN being typed must not lose its tab.)

### 4. The popup explains the wait

While Epic waits for the order window (not for the 15 s spacing, which is too short to read), the background stores
when the next Epic game opens. The popup shows it, for example "Next Epic game in 3:40", with an "i" tip: "Epic asks
for a captcha when more than three games are claimed within 5 minutes." (Wording is my call, to be shortened in the
plan; all 17 catalogs.)

- It shows for a card's pick and for a gate tab's turn too, not only during a run: a pick can wait up to 5 minutes
  after its card says "Started". So the line doesn't depend on `isClaiming`; it shows wherever the run status shows,
  and in the same place when no run is going. (My call.)
- The stored value is the time the wait ends. The popup ignores one already past, so a worker stopped mid-wait
  leaves nothing stale behind; the background also clears it when the wait ends and at every start. No new card
  wording: "Started" stays.

### 5. The claim's note records the wait

Each Epic claim's note (the health note and the activity log line, so problem reports carry it) starts with what came
before it, for example `waited 3:40 for the order window; 3 orders in 5 min` or `15 s after the last claim`. With the
trace that follows, 4.4's reports show whether fourth orders still meet captchas and whether the window can shrink.

## What's left to the builder

- How the gate tab and the background exchange "waiting for the user" and "may I check out" (new messages or an
  extension of the existing ones), and what the tab does if the background doesn't answer (the claim must go on).
- How the note gets the wait (in the `claimGames` message to the tab, or added by the background when the tab
  reports).
- Where the order-click message is sent from in epic.content.ts (the free-order click and its re-read just before).
- Tests: the window as a pure function (no orders, 2, 3 within 5 minutes, 3 spread over more; a quick purchase counted); one gate tab in front at a time; spacing; picks waiting
  on a run's orders and the other way round; the two tracks (Steam claimed while an Epic tab waits on a captcha);
  a gate releasing the track; the run's log line order; progress ownership; the worker keep-alive during a window
  wait.

## Testing before release

- `npm run compile`, `npm test`, `npm run build`, `npm run build:firefox`, `npm run release-check`, `npm run canary`.
- Live, on a test account with unowned games (test accounts own most of this week's): "Claim now" with four or more
  Epic games in Chrome, checking the fourth waits for the window, the popup shows the wait, and Steam's claims finish
  while Epic's run. The same in Firefox in a background window. `npm run live-claim` on the final build.
- Rollout: Chrome at 10% for a day, since claiming changes.

## Risks

- The 5-minute window rests on a weak hint (no captcha in 8 checkouts more than 300 s after a burst's first "Get",
  p = 0.07). If 4.4's reports show captchas at fourth orders after a window wait, the window grows; if none, it may
  shrink.
- 15 s gaps between sequential orders were never observed (the data has 30 to 90 s gaps or overlapping tabs). That
  they are safe for the first three orders is an inference from the gap showing no effect anywhere.
- Running two tracks at once is the larger code change: shared run state is where the bugs would be.
