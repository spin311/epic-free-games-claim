# Schedule fixes, unlock check, region-blocked list and next-check line Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Periodic checks stop skipping a period, a check runs when an upcoming Epic game unlocks, region-blocked Epic
games leave the Free Games list, and the Settings tab says when the next check comes.

**Architecture:** One pure due rule (`isCheckDue`) in `utils/scheduling.ts` decides every scheduled check, slack and
unlock included; the background and the popup's next-check line both use it. A one-shot `epicUnlock` alarm brings the
unlock check on time. The popup drops region-blocked games where it reads its lists (`useCurrentGames`).

**Tech Stack:** WXT WebExtension (Chrome MV3, Firefox MV2), React 19, TypeScript, Vitest (`WxtVitest`, `fakeBrowser`).

**Spec:** `docs/superpowers/specs/2026-12-18-schedule-and-region-list-design.md`, parts 1 to 4 and 6 (part 5 is built).

## Global Constraints

- Work on local branch `feat/4.4` in `.worktrees/4.4`; commands run in `wxt-dev-wxt/`. Commit locally, never push,
  never `git pull` (the branch tracks origin/main).
- No new permission, host or content-script match (`RELEASING.md`). `alarms` is already granted.
- New stored keys and alarms keep older data readable; nothing is added to `release/userState.ts` before 4.4.0 ships.
- Every new popup string goes into all 17 catalogs (`public/_locales/*/messages.json`) with an English `description`,
  then `npx wxt prepare`; `localeParity.test.ts` must pass. Plain short text, no em dashes, no "·", no hint lines.
- Code comments only for a non-obvious why, one or two lines.
- Gates after each task: `npm run compile`, `npm test`. At the end also `npm run build` and `npm run build:firefox`.
- Values from the spec: `PERIODIC_CHECK_SLACK_MINUTES` = 5. Unlock alarm at `startDate` + 1 minute + random 0 to
  5 minutes; lagging feed: again 15 minutes later, up to 1 hour after `startDate`; busy retry 5 minutes.

## Review Focus

- A future game with no or an invalid `startDate` (the feed's `promo.startDate ?? 0` gives 1970): never due, never an
  alarm. Test in Task 2.
- Firefox restarted, so the unlock alarm is gone, or the browser was closed over the unlock: `initializeAlarms`
  re-creates it, and the due rule catches a missed unlock at start. Tests in Task 2.
- Auto-claim switched off, or the schedule set to "On browser start": no unlock alarm, and the next-check line shows
  no time. Tests in Tasks 2 and 4.
- The unlock alarm fires during a run: no second run; it comes back in 5 minutes. Test in Task 2.
- The schedule changed while the popup is open: the line follows within 30 s, and an alarm in the past never shows
  as a time. Test in Task 4.

---

### Task 1: One due rule with 5 minutes of slack

**Files:**
- Modify: `entrypoints/utils/scheduling.ts`, `entrypoints/background.ts` (`checkAndClaimIfDue`, about line 400)
- Modify: `public/_locales/en/messages.json` (`frequencyBrowserStart`'s description only)
- Test: `entrypoints/utils/scheduling.test.ts`, `entrypoints/tests/background.test.ts`

**Interfaces:**
- Produces: `PERIODIC_CHECK_SLACK_MINUTES = 5`; `interface CheckSchedule { frequency: ClaimFrequency; claimHour: number | null }`;
  `isScheduleDue(schedule: CheckSchedule, lastOpened: string, now: Date): boolean` (the schedule's own rule, slack
  included); `isCheckDue(schedule: CheckSchedule, lastOpened: string, now: Date, futureGames: readonly FreeGame[]): boolean`
  (Task 2 adds the unlock part; in this task it equals `isScheduleDue`).

- [ ] **Step 1: Write the failing tests** in `scheduling.test.ts`, `describe('isScheduleDue')`:
  `it.each([[59, true], [55, true], [54, false]])('an hourly check %i minutes after the last run is due: %s')`;
  6 hours: 5 h 55 min due, 5 h 54 min not; 12 hours: 11 h 55 min due; daily: same calendar day not due, next day due,
  next day before the chosen hour not due; browser start: same day not due, next day due.
- [ ] **Step 2:** Run `npx vitest run entrypoints/utils/scheduling.test.ts`. Expected: FAIL, `isScheduleDue` not exported.
- [ ] **Step 3: Implement** `isScheduleDue` and `isCheckDue` in `scheduling.ts`. Periodic: minutes since `lastOpened`
  `>= ClaimFrequencyMinutes[frequency] - PERIODIC_CHECK_SLACK_MINUTES`; daily: `isDailyClaimDue`; browser start:
  `areDatesDifferent`. Delete `didEnoughTimePass` once nothing uses it. Comment the slack's why in one line (the
  alarm fires seconds short of a period, #384).
- [ ] **Step 4:** In `checkAndClaimIfDue`, replace the three-way branch with one `isCheckDue(...)` call; read
  `futureGames` from storage alongside `lastOpened` (an absent list is `[]`). The first-claim wait and the
  no-`lastOpened` path stay as they are.
- [ ] **Step 5: Background test:** an hourly schedule with `lastOpened` 59 minutes ago runs on `checkIfActiveAndDue`
  (`getFreeGamesAndSetOpenedFlag` called once); 54 minutes ago it doesn't.
- [ ] **Step 6:** Change `frequencyBrowserStart`'s English description to "Option of the how-often dropdown: check at
  the first browser start of each day." (descriptions live in English only).
- [ ] **Step 7:** Run `npm run compile && npm test`. Expected: PASS.
- [ ] **Step 8: Commit** `fix: periodic checks run when a few minutes short of their period, so none is skipped (#384)`.

### Task 2: A check when an upcoming Epic game unlocks

**Files:**
- Modify: `entrypoints/utils/scheduling.ts`, `entrypoints/background.ts` (`main`'s alarm listener, `initializeAlarms`,
  `getFreeGamesList`'s `finally`, new `scheduleUnlockCheck`, new `handleUnlockAlarm`)
- Modify: `entrypoints/utils/problemReport.ts` (`describeAlarms` lists `unlock check <iso>` when set)
- Test: `entrypoints/utils/scheduling.test.ts`, `entrypoints/tests/background.test.ts`, `entrypoints/utils/problemReport.test.ts`

**Interfaces:**
- Consumes: Task 1's `isCheckDue`, `CheckSchedule`.
- Produces: `EPIC_UNLOCK_ALARM = "epicUnlock"`; `hasEpicGameUnlockedSince(futureGames: readonly FreeGame[], lastOpened: string, now: Date): boolean`;
  `nextUnlockCheckAt(futureGames: readonly FreeGame[], now: Date, random: () => number = Math.random): number | null`
  (epoch ms); constants `UNLOCK_CHECK_DELAY_MS = 60_000`, `UNLOCK_CHECK_SPREAD_MS = 5 * 60_000`,
  `UNLOCK_LAG_RETRY_MS = 15 * 60_000`, `UNLOCK_LAG_LIMIT_MS = 60 * 60_000`.

- [ ] **Step 1: Write the failing tests** (`scheduling.test.ts`):
  - `hasEpicGameUnlockedSince`: none listed → false; a start after `lastOpened` and at or before now → true; a start
    before `lastOpened` → false; a start still ahead → false; a missing, invalid or 1970 `startDate` → false.
  - `isCheckDue` is true for a daily schedule run earlier today once a game unlocked since, chosen hour or not, and
    for "On browser start" on the same day.
  - `nextUnlockCheckAt` with `random` stubbed to 0 and 0.999: the earliest start still ahead + 1 min (+ up to 5 min);
    none ahead → null; a game whose start passed less than an hour ago and is still listed as upcoming → now + 15 min;
    one that passed more than an hour ago → null; the earlier of a lagging game and one ahead wins.
- [ ] **Step 2:** Run the file. Expected: FAIL (functions not exported).
- [ ] **Step 3: Implement** both functions; `isCheckDue` becomes `isScheduleDue(...) || hasEpicGameUnlockedSince(...)`.
  Comment why the alarm time is spread (thousands of browsers at the same minute).
- [ ] **Step 4: Write the failing background tests** (`describe('the unlock check')`):
  - after a run with an upcoming game 2 hours ahead, `epicUnlock` is set for that start + 1 to 6 minutes;
  - `initializeAlarms` re-creates it (Firefox keeps no alarms); with Auto-claim off or "On browser start" it clears it;
  - the alarm firing runs a check without comparing times (`getFreeGamesAndSetOpenedFlag` called), and with a run
    going it re-creates itself 5 minutes out and runs nothing;
  - the alarm firing during the first-claim wait runs nothing.
- [ ] **Step 5: Implement** in `background.ts`:
  - `scheduleUnlockCheck(): Promise<void>`: reads `active`, `claimFrequency`, `futureGames`; clears `EPIC_UNLOCK_ALARM`
    when Auto-claim is off, the frequency is `BROWSER_START` or `nextUnlockCheckAt` is null; otherwise creates it
    `{ when }`. Never throws (logged with `logError`).
  - Call it from `initializeAlarms` before its early returns (it decides itself whether to set or clear), so a
    frequency or Auto-claim change updates it, and in `getFreeGamesList`'s `finally`, after `addListedClaims`.
  - `handleUnlockAlarm()`: as `handleFirstClaimAlarm` (busy → `FIRST_CLAIM_BUSY_RETRY_MINUTES`); otherwise, when active
    and not in the first-claim wait, `getFreeGamesAndSetOpenedFlag(new Date().toISOString())`. Wire it in `main`'s
    `onAlarm` listener.
- [ ] **Step 6:** `describeAlarms` adds `unlock check <iso>` when the alarm exists; update its test.
- [ ] **Step 7:** Run `npm run compile && npm test`. Expected: PASS.
- [ ] **Step 8: Commit** `feat: check for Epic's games as soon as an upcoming one unlocks (#346)`.

### Task 3: Region-blocked Epic games leave the Free Games list

**Files:**
- Modify: `entrypoints/utils/epicGames.ts`, `entrypoints/hooks/useCurrentGames.ts`, `entrypoints/components/GameCard.tsx:35`
- Modify: all 17 `public/_locales/*/messages.json` (remove `gameUnavailableRegion` if nothing else uses it)
- Test: `entrypoints/utils/epicGames.test.ts`

**Interfaces:**
- Produces: `withoutRegionBlocked(games: readonly FreeGame[]): FreeGame[]`: drops an Epic game with
  `unavailable === true` and `claimed !== true`; every other game, other stores' included, stays.

- [ ] **Step 1: Write the failing tests:** marked and not claimed → dropped; marked and claimed → kept; unmarked → kept;
  a Steam game with `unavailable: true` → kept (only Epic sets it).
- [ ] **Step 2:** Run `npx vitest run entrypoints/utils/epicGames.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** it and apply it in `useCurrentGames` to the result of `withEpicClaimStatus`, so the list,
  the store chips, the "New" tags and the check line's count follow. Upcoming games carry no mark, so `GamesList`'s
  `futureGames` read is left alone.
- [ ] **Step 4:** The card's "Not available in your region" line can no longer show: remove that branch from
  `GameCard`. `grep -rn gameUnavailableRegion entrypoints`; if nothing else uses the key, remove it from all 17
  catalogs and run `npx wxt prepare`.
- [ ] **Step 5:** Run `npm run compile && npm test`. Expected: PASS (problem reports still say "not available here":
  `problemReport.test.ts` unchanged).
- [ ] **Step 6: Commit** `feat: leave Epic games the region can't claim out of the Free Games list (#276)`.

### Task 4: The Settings line says when the next check comes

**Files:**
- Modify: `entrypoints/utils/scheduling.ts`, `entrypoints/utils/popupText.ts`, `entrypoints/components/LastCheckLine.tsx`,
  `entrypoints/components/Settings.tsx:47`
- Create: `entrypoints/hooks/useNextCheck.ts`
- Modify: all 17 `public/_locales/*/messages.json`
- Test: `entrypoints/utils/scheduling.test.ts`, `entrypoints/utils/popupText.test.ts`

**Interfaces:**
- Consumes: Task 1's `isScheduleDue`, Task 2's `EPIC_UNLOCK_ALARM`.
- Produces:
  - `type NextCheck = { kind: "at"; at: Date } | { kind: "browserStart" }`
  - `interface NextCheckInput { active: unknown; frequency: ClaimFrequency; claimHour: number | null; lastOpened: string | null; firstClaimAt: unknown; alarms: readonly { name: string; scheduledTime: number; periodInMinutes?: number }[]; now: Date }`
  - `nextCheck(input: NextCheckInput): NextCheck | null` in `scheduling.ts`
  - `checkTimesLabel(lastCheckAt: unknown, next: NextCheck | null, now: Date, locale?: string): string | null` in `popupText.ts`
  - `useNextCheck(now: Date): NextCheck | null`
  - Keys: `checkTimesSummary` "$CHECKED$, $NEXT$"; `nextCheckToday` "next at $TIME$"; `nextCheckLater` "next on $DATE$";
    `nextCheckBrowserStart` "next when the browser starts"; `nextCheckSoon` "next check soon".

- [ ] **Step 1: Write the failing `nextCheck` tests:** Auto-claim off → null; first-claim wait → `firstClaimAt`;
  hourly with `lastOpened` 10 min ago and the alarm in 50 min → the alarm's time; hourly whose alarm fires in 2 min
  but only 8 min after the last run → the firing after it; daily at 08:00 already run today, hourly alarm → tomorrow
  08:00; daily without hour run today, alarm period 1440 → its first firing on another day; browser start →
  `browserStart`; browser start with an offline retry set → the retry; an unlock alarm earlier than the schedule's →
  the unlock; no check alarm and nothing else → null; an alarm time in the past → never returned as `at` (treat as
  missing).
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3: Implement** `nextCheck`: inactive → null; `isFirstClaimWaiting` → `firstClaimAt`; candidates are the
  `OFFLINE_RETRY_ALARM` and `EPIC_UNLOCK_ALARM` times still ahead; for `BROWSER_START` the earliest candidate or
  `browserStart`; otherwise walk the `ALARM_NAME` alarm's firings (`scheduledTime + k * periodInMinutes`, at most
  8 days ahead) to the first where `isScheduleDue` holds (any firing when `lastOpened` is null), and return the
  earliest of it and the candidates.
- [ ] **Step 4: Write the failing `checkTimesLabel` tests:** no `lastCheckAt` → null; next null → only "Checked at
  14:05"; next later today → "Checked at 14:05, next at 20:05"; another day → "…, next on Dec 20, 08:00"; browser
  start → "…, next when the browser starts"; next within a minute → "…, next check soon".
- [ ] **Step 5: Implement** it, sharing the "Checked …" part with `lastCheckLabel` (extract `checkedLabel(at, now, locale)`).
- [ ] **Step 6:** Add the five keys to all 17 catalogs (English descriptions say where the line shows and give an
  example; the `next…` messages start lowercase, as they follow a comma), run `npx wxt prepare`.
- [ ] **Step 7: Implement** `useNextCheck`: live `useStorageValue` reads of `active`, `claimFrequency`, `claimHour`,
  `lastOpened`, `firstClaimAt`; `browser.alarms.getAll()` on mount, whenever those change and on each `now` tick
  (the background re-creates an alarm a moment after the popup's write); a failed `getAll` gives null.
  `LastCheckLine` gets `showNext?: boolean`; with it, it renders `checkTimesLabel` instead of `lastCheckLabel`.
  `Settings` passes `showNext`; the Free Games tab's line is unchanged.
- [ ] **Step 8:** Run `npm run compile && npm test`. Expected: PASS.
- [ ] **Step 9:** `npm run build`, load `dist/chrome-mv3` in Chromium: the Settings line reads "Checked at …, next at
  …" on one line at 360 px; switch the schedule to hourly and back, and Auto-claim off (time goes). Same with
  `npm run build:firefox` in Firefox, and the Android layout (`android` class).
- [ ] **Step 10: Commit** `feat: the Settings tab says when the next check comes`.

### Task 5: Docs and final gates

**Files:**
- Modify: `CLAUDE.md` (scheduling, `LastCheckLine`, `useCurrentGames`, `GameCard`, problem report's `describeAlarms`)

- [ ] **Step 1:** Update `CLAUDE.md`: the slack rule and `isCheckDue`; the unlock alarm (`epicUnlock`, spread, lag
  retry, busy retry, re-created at start); region-blocked Epic games left out of the popup's list (a card's Claim no
  longer reaches them); the Settings line's next check.
- [ ] **Step 2:** Run `npm run compile && npm test && npm run build && npm run build:firefox`. Expected: all pass.
- [ ] **Step 3: Commit** `docs: describe the check slack, the unlock check, the region-blocked list and the next-check line`.
