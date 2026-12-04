# First Claim Onboarding and Popup Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A fresh install claims nothing until 30 minutes later (sooner with "Claim now"), opens the website's setup section and shows a welcome card; "Log in" never claims; "Claim unfinished" offers "Try again"; the popup drops its generic AI look.

**Architecture:** Pure scheduling helpers decide the first-claim wait; `background.ts` sets it at install, a one-shot alarm ends it, and any claiming run that reached a store ends it early. Popup logic stays in pure, tested helpers (`popupText.ts`, `sponsorPrompt.ts`); components only render. Styling stays in `popup/style.css`.

**Tech Stack:** WXT, React 19, TypeScript, Vitest (`WxtVitest`, `fakeBrowser`), plain CSS. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-04-first-claim-onboarding-and-popup-polish-design.md` — read it before any task.

## Global Constraints

- All commands run in `wxt-dev-wxt/`. Gates after every task: `npm run compile` (0 errors), `npm test` (all pass); `npm run build` at the end of tasks that touch UI.
- Browser APIs from `wxt/browser` (`browser`), never `chrome`. No new permission or host in `wxt.config.ts`.
- Every new or changed message key goes in all 8 catalogs: `public/_locales/{en,es,es_419,fr,pt_BR,vi,zh_CN,zh_TW}/messages.json`, with a `description` in English. Keep each locale's existing tone; placeholders (`$TIME$`, `$STORE$`, `$COUNT$`) unchanged. A removed key is removed from all 8.
- First claim: `FIRST_CLAIM_DELAY_MINUTES = 30`. Welcome page: `https://svitspindler.com/free-game-claimer#setup`.
- Immutability: new objects, never mutate state or arguments.
- Conventional Commits; commit at the end of each task.
- Background tests: `// @vitest-environment node`, `Object.create(background)` with stubbed methods, `fakeBrowser.reset()` in `beforeEach` (see `entrypoints/tests/background.test.ts`).
- No component tests exist (no React testing library): popup logic goes into pure helpers with unit tests; visuals are checked by screenshots in Task 10.

## Review Focus

1. **Browser restarted during the 30-minute wait** (alarm lost): the first claim still runs at the original time, or at the first start after it. → Task 3 test `recreates the first-claim alarm on start while waiting`.
2. **Offline at the first-claim time, or "Claim now" pressed offline during the wait:** the wait doesn't end without reaching a store; the existing offline retry takes over. → Task 4 test `keeps the wait when the run reached no store`.
3. **Auto-claim off during the wait:** nothing claims; switched on after the time, it claims at once. → Task 3 test `claims when Auto-claim is switched on after the wait`.
4. **Existing users updating:** no `firstClaimAt`, no welcome card, schedule unchanged; `lastOpened` unset with no `firstClaimAt` still claims when due. → Task 1 test `is not waiting without firstClaimAt`, Task 7 test `never shows the welcome card without welcomePending`.
5. **Popup opened again and again** (each open asks for a sign-in recheck): at most one recheck per 2 minutes, none during a run, none for stores already signed in. → Task 5 tests `throttles rechecks`, `skips while a run is going`, `skips signed-in stores`.

---

### Task 1: First-claim wait helpers

**Files:**
- Modify: `entrypoints/utils/scheduling.ts`
- Create: `entrypoints/utils/welcome.ts`
- Test: `entrypoints/utils/scheduling.test.ts`

**Interfaces:**
- Produces (scheduling.ts): `FIRST_CLAIM_ALARM = "firstClaim"`, `FIRST_CLAIM_DELAY_MINUTES = 30`, `FIRST_CLAIM_AT_KEY = "firstClaimAt"`, `firstClaimTime(installedAt: Date): string` (ISO, +30 min), `isFirstClaimWaiting(lastOpened: unknown, firstClaimAt: unknown, now: Date): boolean`.
- Produces (welcome.ts): `WELCOME_URL = "https://svitspindler.com/free-game-claimer#setup"`, `WELCOME_PENDING_KEY = "welcomePending"`, `markWelcomeDone(): Promise<void>` (stores `false`).

- [ ] **Step 1: Write the failing tests** in `scheduling.test.ts`, `describe('first claim wait')`:
  - `firstClaimTime(new Date('2026-12-04T10:00:00Z'))` → `'2026-12-04T10:30:00.000Z'`.
  - `is waiting before firstClaimAt`: `isFirstClaimWaiting(null, '2026-12-04T10:30:00Z', new Date('2026-12-04T10:29:59Z'))` → `true`.
  - `is not waiting once the time has come`: same with now `10:30:00Z` → `false`.
  - `is not waiting once a run stamped lastOpened`: lastOpened `'2026-12-04T10:05:00Z'`, now `10:10` → `false`.
  - `is not waiting without firstClaimAt`: `(null, undefined, now)` and `(null, null, now)` → `false`.
  - `ignores a firstClaimAt that is not a date`: `(null, 'garbage', now)` and `(null, 42, now)` → `false`.
- [ ] **Step 2: Run** `npx vitest run entrypoints/utils/scheduling.test.ts` → FAIL (not exported).
- [ ] **Step 3: Implement** the constants and the two functions in `scheduling.ts` (waiting = `lastOpened` empty/unset AND `firstClaimAt` parses to a valid date AND `now` < it), and `welcome.ts` (`markWelcomeDone` uses `setStorageItem`).
- [ ] **Step 4: Run** the test file → PASS; `npm run compile` → 0 errors.
- [ ] **Step 5: Commit** `feat: helpers for the first claim 30 minutes after install`.

### Task 2: List Epic's games without claiming

**Files:**
- Modify: `entrypoints/background.ts` (`getEpicGamesList` ~828, new `listGamesAfterInstall`)
- Test: `entrypoints/tests/background.test.ts` (new `describe('listing after install')`)

**Interfaces:**
- Produces: `getEpicGamesList(shouldClaim = true, force = false, listExtras = shouldClaim)` — `listExtras` replaces `shouldClaim` as `loadEpicExtras`'s argument; `listGamesAfterInstall(): Promise<void>` — if Epic's toggle is on (`resolvePlatformToggles({ epicCheck }).claimEpic`), calls `getEpicGamesList(false, false, true)`; never throws (errors → `console.error` + `logError("listGamesAfterInstall", e)`); never touches Steam, GOG, IndieGala or Prime.

- [ ] **Step 1: Write the failing tests:**
  - `lists Epic with its extras and claims nothing`: stub `getEpicGamesList` to record its args → `[false, false, true]`.
  - `leaves Steam's and IndieGala's lists alone`: stub `getSteamGamesList`/`getIndieGalaGamesList` to fail the test if called; after the call, `getStorageItem('steamGames')` and `('indieGalaGames')` are `null`.
  - `does nothing with Epic switched off`: `setStorageItem('epicCheck', false)` → `getEpicGamesList` not called.
  - `never throws when Epic's list fails`: stub throws → resolves, and the activity log has an entry naming `listGamesAfterInstall`.
  - `getEpicGamesList(false, false, true)` loads extras: stub `loadEpicExtras` to record its argument → `true`; and `getEpicGamesList(false)` → `false` (unchanged default).
- [ ] **Step 2: Run** `npx vitest run entrypoints/tests/background.test.ts -t "listing after install"` → FAIL.
- [ ] **Step 3: Implement** the parameter and the method.
- [ ] **Step 4: Run** → PASS; full `npm test` → PASS.
- [ ] **Step 5: Commit** `feat: list Epic's games without claiming them`.

### Task 3: No claim at install; the 30-minute wait

**Files:**
- Modify: `entrypoints/background.ts` (`handleInstall` ~812, `checkAndClaimIfDue` ~263, alarm listener ~181, `initializeAlarms` ~307, new `handleFirstClaimAlarm`)
- Test: `entrypoints/tests/background.test.ts` (rewrite `describe('handleInstall')`; new `describe('first claim wait')`)

**Interfaces:**
- Consumes: Task 1's constants/functions, `WELCOME_URL`, `WELCOME_PENDING_KEY`; Task 2's `listGamesAfterInstall`.
- Produces: `handleFirstClaimAlarm(): Promise<void>`; constant `FIRST_CLAIM_BUSY_RETRY_MINUTES = 5` (background.ts).

Behaviour (spec §1):
- `handleInstall('install')`, in order: mark What's new seen (unchanged); `firstClaimAt = firstClaimTime(now)` stored under `FIRST_CLAIM_AT_KEY`; `WELCOME_PENDING_KEY = true`; `browser.alarms.create(FIRST_CLAIM_ALARM, { when: Date.parse(firstClaimAt) })`; activity log `installed <version>; first claim <ISO time>`; `browser.tabs.create({ url: WELCOME_URL, active: true })` (failure → `logError("openWelcomePage", e)`, continues); `await this.listGamesAfterInstall()`. **No** `checkIfActiveAndDue`, `lastOpened` untouched.
- `checkAndClaimIfDue`: right after reading `lastOpened`, read `firstClaimAt`; `if (isFirstClaimWaiting(lastOpened, firstClaimAt, new Date())) return;` (inside the existing `isChecking` guard).
- Alarm listener: `alarm.name === FIRST_CLAIM_ALARM` → `void this.handleFirstClaimAlarm()`.
- `handleFirstClaimAlarm`: if `this.isRunInProgress` or `isChecking` → re-create `FIRST_CLAIM_ALARM` with `delayInMinutes: FIRST_CLAIM_BUSY_RETRY_MINUTES` and return; else remove `FIRST_CLAIM_AT_KEY` (set `null`) and `await this.checkIfActiveAndDue()`. No time comparison.
- `initializeAlarms`, first thing (before the `active` check): if `isFirstClaimWaiting(...)` and `browser.alarms.get(FIRST_CLAIM_ALARM)` is empty → re-create it for `firstClaimAt`.

- [ ] **Step 1: Write the failing tests.** Replace `checks right away on a fresh install` and `still checks on a fresh install when the notes cannot be marked seen` (they pin the old behaviour); keep the update/What's new/log tests, adjusting the expected install log text to `installed 4.0.1; first claim <ISO>`; `marks this release's notes as seen…` now checks the notes are seen before `listGamesAfterInstall` runs (stub it to read the key).
  - `claims nothing at install`: stub `getFreeGamesAndSetOpenedFlag`, `getFreeGamesList` to count → 0; `lastOpened` stays `null`.
  - `waits 30 minutes from install`: `vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-04T10:00:00Z'))` → `firstClaimAt` = `'2026-12-04T10:30:00.000Z'`, `fakeBrowser.alarms.get('firstClaim')` has `scheduledTime` = that time, `welcomePending` = `true`.
  - `opens the setup section of the website`: spy `fakeBrowser.tabs.create` → called once with `{ url: 'https://svitspindler.com/free-game-claimer#setup', active: true }`.
  - `still lists and schedules when the tab cannot open`: `tabs.create` rejects → `listGamesAfterInstall` still called, `firstClaimAt` set.
  - `lists the games after install`: stub `listGamesAfterInstall` → called once.
  - `opens nothing on an update`: `tabs.create` not called, `firstClaimAt` stays `null`.
  - `skips a due check during the wait`: `firstClaimAt` 20 min ahead, `lastOpened` unset → `checkAndClaimIfDue(DAILY)` doesn't call `getFreeGamesAndSetOpenedFlag`.
  - `claims once the wait is over`: `firstClaimAt` 1 min ago → called once.
  - `the first-claim alarm claims without comparing the time`: `firstClaimAt` 1 s in the future, call `handleFirstClaimAlarm()` → `firstClaimAt` is `null` and `getFreeGamesAndSetOpenedFlag` called once.
  - `the first-claim alarm waits 5 minutes while a run is going`: `runner.isRunInProgress = true` → not called; alarm `firstClaim` re-created ~5 min ahead; `firstClaimAt` unchanged.
  - `recreates the first-claim alarm on start while waiting`: `firstClaimAt` ahead, no alarm → after `initializeAlarms()` the alarm exists at that time; with `firstClaimAt` in the past → none created.
  - `claims when Auto-claim is switched on after the wait`: `active=false`, wait over → `checkIfActiveAndDue()` claims nothing; set `active=true` → claims once.
- [ ] **Step 2: Run** `npx vitest run entrypoints/tests/background.test.ts -t "handleInstall|first claim wait"` → FAIL.
- [ ] **Step 3: Implement** as above. Update the `handleInstall` comment to describe the new behaviour.
- [ ] **Step 4: Run** → PASS; full `npm test` → PASS.
- [ ] **Step 5: Commit** `feat: wait 30 minutes after install before the first claim`.

### Task 4: A claiming run ends the wait; problem report

**Files:**
- Modify: `entrypoints/background.ts` (`getFreeGamesList` ~361, new `endFirstClaimWait`), `entrypoints/utils/problemReport.ts` (`describeSchedule`, `describeAlarms` ~178-195)
- Test: `entrypoints/tests/background.test.ts` (new `describe('ending the first claim wait')`), `entrypoints/utils/problemReport.test.ts`

**Interfaces:**
- Produces: `endFirstClaimWait(): Promise<void>` — removes `FIRST_CLAIM_AT_KEY`, sets `WELCOME_PENDING_KEY` to `false`, clears `FIRST_CLAIM_ALARM`, and stamps `lastOpened = now` only if it is unset. Called at the end of `getFreeGamesList`'s `try` (after `checks()`) only when `this.storeChecksThisRun > 0 && this.unreachableStoresThisRun < this.storeChecksThisRun`. Every claiming run goes through `getFreeGamesList` ("Claim now", "Try again", scheduled), so all count.

- [ ] **Step 1: Write the failing tests:**
  - `a run that reached a store ends the wait`: `firstClaimAt` ahead, `welcomePending` true, alarm set; `getFreeGamesList(true, async () => { runner.storeChecksThisRun = 1; })` → `firstClaimAt` null, `welcomePending` false, alarm gone, `lastOpened` set.
  - `keeps the wait when the run reached no store`: checks set `storeChecksThisRun = 2; unreachableStoresThisRun = 2` → all four unchanged.
  - `does not move an existing lastOpened`: `lastOpened` = yesterday → unchanged after a run.
  - problemReport: `names the first claim while waiting` — `firstClaimAt` set and alarm `firstClaim` present → the schedule line contains `first claim 2026-…` (ISO); without them it doesn't.
- [ ] **Step 2: Run** the two files → FAIL.
- [ ] **Step 3: Implement** `endFirstClaimWait` and its call; in `problemReport.ts`, read `FIRST_CLAIM_AT_KEY` in `describeSchedule` and add `browser.alarms.get(FIRST_CLAIM_ALARM)` to `describeAlarms` as `first claim <ISO>`.
- [ ] **Step 4: Run** → PASS; full `npm test` → PASS.
- [ ] **Step 5: Commit** `feat: the first claiming run ends the wait after install`.

### Task 5: "Log in" without claiming; sign-in recheck

**Files:**
- Modify: `entrypoints/background.ts` (remove `checkPlatformLogin` ~1304 and its `checkPlatformLogin` message ~706; add `recheckLogins` and its message), `entrypoints/components/LoginStatus.tsx`, `entrypoints/popup/App.tsx`, `entrypoints/utils/popupText.ts`, `public/_locales/*/messages.json` (only if a tooltip changes)
- Test: `entrypoints/tests/background.test.ts` (replace `describe('checkPlatformLogin')` with `describe('recheckLogins')`), `entrypoints/utils/popupText.test.ts`

**Interfaces:**
- Produces (background): message `{ target: "background", action: "recheckLogins" }` → `recheckLogins(now = new Date())`; constants `LOGIN_RECHECK_AT_KEY = "loginRecheckAt"`, `LOGIN_RECHECK_MIN_GAP_MS = 120_000`.
- Produces (popupText): `type LoginDisplay = "signedIn" | "accountWarning" | "signedOut" | "unchecked"`; `loginDisplay(state: LoginState, hasAccountWarning: boolean): LoginDisplay` — `true` + warning → `accountWarning`; `true` → `signedIn`; `false` → `signedOut`; anything else → `unchecked`.

`recheckLogins` (spec §3): returns at once if `this.isRunInProgress`, or if `LOGIN_RECHECK_AT_KEY` is less than 2 minutes before `now`; otherwise stores `now` and, for each of GOG, IndieGala, Prime Gaming that is **effective** (toggle on per `resolvePlatformToggles` and `hasAccessFor(toggle, granted)`) and whose `LOGIN_STATE_KEYS[platform]` value is not `true`:
- GOG: `fetchGiveaway(fetch)` → if not `unauthorized`, `recordLoginState(GOG, true)`. No list write, no `getGogGamesList`.
- IndieGala: `fetchFreebiesPage(fetch)` → if `loginState === true`, record `true`. No list write.
- Prime: `lookup = await this.loadPrimeLookup(await this.lunaSiteOrigin())`; `status === "ok"` → record `true`; `"no-prime"` → record `true` and `recordPrimeMembership(false)`; anything else → nothing. No `missingLunaRegionalHost`, no tab, no health.
- Each store in its own `try/catch` (`console.error` only). Never records `false`, never writes health, `lastOpened`, or any game list; never opens a tab. Epic and Steam are never rechecked.

`LoginStatus.tsx`: drop `requestLoginRecheck` and the `onClick`; render from `loginDisplay(...)`: `signedIn` → `<span class="login-status logged-in">` "Logged in"; `accountWarning` → as today; `signedOut` → `<a class="login-status logged-out">` with `loginSignedOutTooltip`; `unchecked` → `<a class="login-status unchecked">` with `loginUncheckedTooltip`. Remove the `.login-dot` spans. Update the component comments.
`App.tsx`: one `useEffect` on mount sends `recheckLogins` (`.catch(() => {})` — no receiver during tests or reload).

- [ ] **Step 1: Write the failing tests** (`recheckLogins`; stub `fetchStore` or the module functions via the runner's methods as the existing GOG/Prime suites do):
  - `records GOG as signed in from the status`, `records IndieGala as signed in from its page`, `records Prime as signed in from the lookup`.
  - `records nothing on a signed-out answer` (GOG 401, IndieGala `null`, Prime `signed-out`) → login keys stay `null`.
  - `writes no game list`: after a recheck with games in every answer, `gogGames`/`indieGalaGames`/`primeGamingGames` are `null`.
  - `opens no tab and claims nothing`: spies on `tabs.create`, `claimGames`, `openTabAndSendActionToContent` → not called.
  - `skips signed-in stores`, `skips stores switched off or without access`, `never rechecks Epic or Steam`.
  - `throttles rechecks`: two calls 60 s apart → one round of requests; 121 s apart → two.
  - `skips while a run is going`.
  - `the "recheckLogins" message runs it`; `the old "checkPlatformLogin" message does nothing`.
  - popupText: `loginDisplay` table for `true/false/null/undefined` × warning.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** the background, `popupText`, `LoginStatus` and `App` changes; remove `checkPlatformLogin` and its tests.
- [ ] **Step 4: Run** → PASS; `npm run compile` → 0 errors (nothing else may reference `checkPlatformLogin`; `grep -rn checkPlatformLogin entrypoints` → none).
- [ ] **Step 5: Commit** `fix: "Log in" opens the sign-in page without starting a claim`.

### Task 6: "Claim unfinished" dialog

**Files:**
- Modify: `entrypoints/utils/popupText.ts` (`canRetryClaim` ~14), `entrypoints/components/HealthStatus.tsx`, `public/_locales/*/messages.json`
- Test: `entrypoints/utils/popupText.test.ts`

**Interfaces:**
- Produces: `canRetryClaim(Platforms.Epic, "unfinished") === true`; other stores and `network`/`changed` stay `false`.
- New messages: `healthReportIfRepeats` = "Keeps happening?", `healthReportIt` = "Report it". Changed: `healthUnfinishedHelp` = "A claim on $STORE$ stopped before the game was added. Press Try again, or it's tried again on the next run."

- [ ] **Step 1: Write the failing test** `offers Try again for Epic's unfinished claim` (and keeps `false` for GOG `unfinished`, Epic `network`/`changed`).
- [ ] **Step 2: Run** `npx vitest run entrypoints/utils/popupText.test.ts` → FAIL.
- [ ] **Step 3: Implement.** `HealthStatus`: retryable → actions `Try again` (`btn btn-primary`) and `Close` (`btn btn-secondary`), then `<p className="health-dialog__report">{t("healthReportIfRepeats")} <button className="link-button">{t("healthReportIt")}</button></p>` opening the same report; non-retryable → unchanged actions. Title class keeps `health-dialog__title` (its colour changes in Task 9). Messages in all 8 locales.
- [ ] **Step 4: Run** → PASS; `npm test` (locale parity) → PASS.
- [ ] **Step 5: Commit** `feat: offer Try again for an unfinished Epic claim`.

### Task 7: Welcome card

**Files:**
- Modify: `entrypoints/utils/sponsorPrompt.ts` (`PromptChoice`, `PromptState`, `choosePrompt`), `entrypoints/hooks/usePromptChoice.ts`, `entrypoints/popup/App.tsx`, `entrypoints/utils/popupText.ts`, `public/_locales/*/messages.json`
- Create: `entrypoints/components/WelcomeCard.tsx`
- Test: `entrypoints/utils/sponsorPrompt.test.ts`, `entrypoints/utils/popupText.test.ts`

**Interfaces:**
- Consumes: `WELCOME_PENDING_KEY`, `WELCOME_URL`, `markWelcomeDone` (Task 1); `FIRST_CLAIM_AT_KEY` (Task 1).
- Produces: `PromptChoice` gains `'welcome'`; `PromptState` gains `welcomePending: unknown`; `choosePrompt` returns `'welcome'` first when `welcomePending === true`.
- Produces (popupText): `firstClaimLabel(firstClaimAt: unknown, now: Date, locale: string): string | null` — invalid/missing → `null`; time ≤ now → `t("welcomeFirstClaimSoon")`; same local day → `t("welcomeFirstClaimAt", time)`; later day → `t("welcomeFirstClaimTomorrow", time)`; `time` = `toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })`.
- New messages (en): `welcomeTitle` "How Free Game Claimer works"; `welcomeText` "It claims free games with the store accounts you're signed in to in this browser. If you're signed in already, there's nothing to do."; `welcomeFirstClaimAt` "First claim at $TIME$"; `welcomeFirstClaimTomorrow` "First claim tomorrow at $TIME$"; `welcomeFirstClaimSoon` "First claim starts in a moment"; `welcomeFirstClaimRunning` "First claim running…"; `welcomeAutoClaimOff` "Auto-claim is off: press Claim now to claim."; `welcomeGotIt` "Got it"; `welcomeHowItWorks` "How it works".

`WelcomeCard({ onAnswered })`: `<section className="prompt-card welcome-card">` with title, text, one status line (priority: `isClaiming` → running; `active === false` → auto-claim off; else `firstClaimLabel`), actions: **Claim now** (`btn btn-primary`, sends `{ action: "claim", target: "background" }`, disabled while `isClaiming`, then `markWelcomeDone()` + `onAnswered()`), **Got it** (`btn btn-secondary`, `markWelcomeDone()` + `onAnswered()`), link **How it works** (`prompt-link`, `WELCOME_URL`, new tab). Live values via `useStorageValue`. `App.tsx` renders it for `choice === 'welcome'`; `usePromptChoice` reads `WELCOME_PENDING_KEY`.

- [ ] **Step 1: Write the failing tests:**
  - sponsorPrompt: `shows the welcome card first while welcomePending` (also beats `whatsNew` and a sponsor-eligible count); `never shows the welcome card without welcomePending` (`undefined`, `false`, `'true'`).
  - popupText (`vi.useFakeTimers`, locale `en-GB`): `firstClaimLabel` same day → `"First claim at 10:30"` (via fakeI18n's substitution); next day → tomorrow form; past → soon; `'garbage'`/`null` → `null`.
- [ ] **Step 2: Run** both files → FAIL.
- [ ] **Step 3: Implement** helpers, component, wiring, and the messages in all 8 locales.
- [ ] **Step 4: Run** → PASS; `npm run compile`, `npm test` → PASS.
- [ ] **Step 5: Commit** `feat: welcome card explaining the first claim`.

### Task 8: "Coming next" section and the game meta line

**Files:**
- Modify: `entrypoints/components/GamesList.tsx`, `entrypoints/components/GameCard.tsx`, `entrypoints/utils/popupText.ts`, `public/_locales/*/messages.json`
- Test: `entrypoints/utils/popupText.test.ts`

**Interfaces:**
- Produces: `gameMetaLine(game: FreeGame, now?: Date, locale?: string): string` — `platformLabel(game)`, then ` · ` + `gameDateLabel(game, now, locale)` when it is not null, for current **and** upcoming games.
- New messages: `comingNextTitle` "Coming next ($COUNT$)", `comingNextHide` "Hide", `comingNextShow` "Show". Removed from all 8 catalogs: `upcomingFilter`, `upcomingFilterTooltip`, `gameUpcoming`.

`GamesList`: the filter bar holds only `PlatformFilter`. Current games (filtered) render as the list; then, when the platform filter leaves ≥ 1 upcoming game, a `<section className="upcoming-section">` with `<h2 className="section-heading">{comingNextTitle(count)}</h2>` and a `link-button` toggling `showFutureGames` (`Hide`/`Show`, `aria-expanded`), and the upcoming list only while shown. `gamesFilterEmpty` shows only when neither list has a game. `GameCard`: one meta line from `gameMetaLine`; claimed → `<span className="game-claimed">` with "In library"/"Collected" (no ✓) in the same line after ` · `; no separate upcoming line.

- [ ] **Step 1: Write the failing tests:** `gameMetaLine` for a current game with an end date (`"Epic Games · Free until …"`), an upcoming game with a range (`"Epic Games · … – …"`), a Prime game with a store (`"Prime Gaming → GOG · …"`), and a game without dates (`"Steam"`).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**; `grep -rn "upcomingFilter\|gameUpcoming" entrypoints public` → nothing left.
- [ ] **Step 4: Run** `npm run compile`, `npm test` → PASS.
- [ ] **Step 5: Commit** `feat: show upcoming games as their own section`.

### Task 9: Popup polish (styles and icons)

**Files:**
- Create: `entrypoints/components/Icon.tsx`
- Modify: `entrypoints/popup/style.css`, `HealthStatus.tsx`, `PopupHeader.tsx`, `SponsorMilestonePrompt.tsx`, `ReviewPrompt.tsx`, `PendingRedemptions.tsx`, `PlatformFilter.tsx`, `GameCard.tsx` (class names only where needed)

**Interfaces:**
- Produces: `Icon({ name: "warning" | "heart" | "close", className?: string })` — inline 12×12 SVG, `viewBox="0 0 16 16"`, `fill="none"`, `stroke="currentColor"`, `strokeWidth={1.5}`, `aria-hidden="true"`, `focusable="false"`.

Spec §5, as concrete rules:
- Tokens: `--radius` → `6px`; new `--radius-sm: 4px`; remove `--upcoming` (uses → `--warn`); remove `--sponsor-soft` gradient uses.
- `.chip` → 4 px corners, height 24 px; off: `color: var(--muted)`, `border: 1px solid var(--line)`, transparent; on: `background: var(--surface-hover)`, `color: var(--text)`, `border-color: var(--faint)`. Remove `.chip-upcoming`.
- `.game-list`: no gap; `.game-card`: no border/background/radius; `padding: 8px 4px`; `border-top: 1px solid var(--line)` from the second row; hover `background: var(--surface)`; image keeps 104×58 with 4 px corners. Remove `.game-upcoming`. `.game-claimed` inline.
- `.section-heading`: 12 px, 650 weight, `var(--muted)`, sentence case; `.upcoming-section` header row: flex, space-between, `margin-top: 6px`.
- Cards: `.sponsor-card` and `.whats-new-card` lose their gradients and the grid/badge layout; delete `.prompt-badge` and `@keyframes heartbeat` (+ its reduced-motion rule); `SponsorMilestonePrompt` drops the round badge element. `.btn-sponsor` stays pink with `Icon heart` before its text.
- Header: `.sponsor-pill` → `.sponsor-button`: `border-radius: var(--radius-sm)`, `padding: 4px 10px`, `Icon heart` in `--sponsor-text`.
- Buttons, inputs, selects: `border-radius: var(--radius-sm)`.
- Health: `button.health-status` shows `Icon warning` + label; `.health-dialog__title` colour `var(--text)`; `.health-dialog__report` 12 px muted, `margin: 10px 0 0`.
- Sign-in: `.login-status.unchecked` → `color: var(--muted)`, underline on hover; `.logged-out` stays `--warn`; `.logged-in` muted; delete `.login-dot`.
- Pending redemptions: dismiss uses `Icon close` (keeps `aria-label`); title colour `--warn`; border `var(--line)`.
- The switch keeps its round track and knob.

- [ ] **Step 1:** Implement `Icon.tsx` and the component edits; replace every `⚠`, `✓`, `♥`, `×` in `entrypoints/components` (`grep -rn "[⚠✓♥×]" entrypoints/components` → nothing).
- [ ] **Step 2:** Apply the CSS rules above.
- [ ] **Step 3: Run** `npm run compile`, `npm test`, `npm run build` → all green.
- [ ] **Step 4: Commit** `style: a plainer popup without pills, gradients or emoji icons`.

### Task 10: Version, docs and live check

**Files:**
- Modify: `wxt-dev-wxt/package.json` (`version` → `4.1.0`), `CLAUDE.md` (first claim after install, `recheckLogins`, welcome card, "Coming next"; remove the `checkPlatformLogin` mention), `README.md` only if it says install claims at once.

- [ ] **Step 1:** Bump the version, update the docs.
- [ ] **Step 2:** `npm run compile && npm test && npm run build && npm run build:firefox` → green; `dist/chrome-mv3/manifest.json` has the same `permissions` and `host_permissions` as on `main`.
- [ ] **Step 3: Live check (Chromium, Playwright, built `dist/chrome-mv3` in a fresh profile, Steam/Epic network allowed):** install → exactly one new tab, `svitspindler.com/free-game-claimer#setup`, and no store tab; storage has `firstClaimAt` ≈ +30 min, `welcomePending: true`, `epicGames` filled, `steamGames` unset. Popup shows the welcome card with the time. Set `firstClaimAt` to the past and fire `handleFirstClaimAlarm` via the alarm (`chrome.alarms.create('firstClaim', {when: Date.now()+1000})`) → a claim run happens and the card is gone on reopen. "Log in" click → only the sign-in page opens. Seed an Epic `unfinished` health → dialog shows Try again / Close / "Keeps happening? Report it". Screenshots of both tabs, the dialog, the welcome and sponsor cards, before and after, at 360 px. Firefox (`web-ext-run`, see the live-testing memory): install opens the setup tab and the popup renders.
- [ ] **Step 4: Commit** `chore: 4.1.0`.

### Task 11: Website setup step (separate repo, user merges)

**Files:** `~/Personal/website/src/assets/translations/en.json`, `sl.json` (`CLAIMER.step2`), in a worktree branch `docs/fgc-first-claim` from `origin/main`.

- [ ] **Step 1:** en: "Stay logged in to the stores you want games from, in the same browser. The first claim runs 30 minutes after you install it, or straight away when you press Claim now in the popup. Then it checks on the schedule you choose." sl: same meaning, in the page's existing Slovenian style.
- [ ] **Step 2:** The site's own checks (`npm test`/`npm run build` per its package.json) → green; `#setup` id untouched.
- [ ] **Step 3:** Commit, push, open the PR. Do **not** merge (it deploys the live site).
