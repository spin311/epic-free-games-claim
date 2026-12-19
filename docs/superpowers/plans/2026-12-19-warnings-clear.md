# Warnings that clear or can be dismissed (4.4.0, design part 5)

Spec: `docs/superpowers/specs/2026-12-18-schedule-and-region-list-design.md`, section "5. Every warning clears, or can be
dismissed" (approved by Svit, 19 Dec 2026). Approved short plan: 13 items, grouped here into 7 tasks.

Branch `feat/warnings-clear` (worktree `.worktrees/warnings-clear`), local only: commit, never push.

## Global Constraints

- Run every command from `wxt-dev-wxt/`. Gates that must stay green: `npm run compile`, `npm test`, `npm run build`.
- Test first (Vitest, `*.test.ts` next to the source). Storage suites start with `// @vitest-environment node`.
  `fakeBrowser` from `wxt/testing` gives a real in-memory `browser.storage`; look at `entrypoints/utils/health.test.ts`
  and `entrypoints/background.test.ts` (or the nearest `background.*.test.ts`) for how existing tests set up storage
  and the background object.
- **Set aside, never OK.** A rule or Dismiss stores when a warning was set aside and why. It never calls
  `recordHealthOk`, never touches `lastOkAt`, and never resets a network or missing-button streak (`since`).
- A health error recorded after `dismissedAt` shows again at once (subject to the existing grace rules).
- Health records written by older versions (no `dismissedAt`, no `game`) must read exactly as today.
- Stored keys and field names are never renamed. New fields: `dismissedAt?: string` (ISO time) and
  `dismissedWhy?: HealthSetAsideReason` on `PlatformHealth`; `game?: string` on `HealthError`.
- `HealthSetAsideReason` = `"dismissed" | "gameGone" | "update" | "storeOff"`.
- Not changed: what counts as a problem, `NETWORK_PROBLEM_GRACE_MS`, `MISSING_BUTTON_GRACE_MS`,
  `MISSING_BUTTON_STREAK_MS`, the existing warning texts, `clearSettledEpicClaimWarning`'s behaviour.
- Immutable updates (spread, never mutate stored objects). Browser APIs from `wxt/browser`.
- Comments only for a non-obvious why, one or two lines. No comments that narrate the change.
- No em dashes (—) in user-facing text, activity-log lines or commit messages.
- Conventional Commits (`feat:`, `fix:`, `test:`, `docs:`), one or more commits per task.
- Never add a permission, host or content-script match.

## Task 1: Set aside in health.ts, and claim errors name their game

Plan items 1 and 2.

**health.ts** (`entrypoints/utils/health.ts`):
- Export `type HealthSetAsideReason = "dismissed" | "gameGone" | "update" | "storeOff"` and add `dismissedAt?: string`,
  `dismissedWhy?: HealthSetAsideReason` to `PlatformHealth`; `game?: string` to `HealthError`.
- `unresolvedProblem` keeps its meaning (an error with no newer OK). It stays what `streakStart` uses, so a set-aside
  record never restarts a streak.
- `activeProblem` returns null for an error whose `at` is at or before `dismissedAt`. A missing or unreadable
  `dismissedAt` sets nothing aside.
- New exported `setAsideProblem(health): HealthError | null`: the unresolved error that is set aside, else null (for
  problem reports, Task 6).
- New exported `async setAsideHealth(platform, stage, why, now = new Date()): Promise<boolean>`: when the record has an
  unresolved error that isn't already set aside, writes `{ ...record, dismissedAt: now.toISOString(), dismissedWhy: why }`
  and returns true; otherwise writes nothing and returns false. It sets aside unresolved errors whether or not their
  grace has run out.
- `recordHealthError` gets an optional last parameter `game?: string`, stored on the error when given. Existing call
  sites stay unchanged. The record it writes keeps `dismissedAt`/`dismissedWhy` (spread of the previous record), which
  is fine: the new error is newer.

**Background** (`entrypoints/background.ts`, the `reportHealth` handler near line 1143):
- On a problem report, store the game the tab was about, read from `sender.url` (never from the message):
  Epic: `epicProductKey(url)` (`utils/epicGames.ts`, e.g. `"p/some-game"`); Steam: `String(steamAppId(url))`
  (`utils/steamOwnership.ts`; it also matches Steam's `/agecheck/app/<id>/`). Other platforms, or no key: no `game`.
  Put the platform-to-key rule in a small exported pure function (e.g. `claimGameKey(platform, url)`) with its own tests.

Tests: set aside versus a newer error (newer shows, older hidden); an error at exactly `dismissedAt` is hidden; a record
without `dismissedAt` reads as today; `setAsideHealth` returns false and writes nothing with no unresolved error, with an
error an OK already resolved, and with one already set aside; a network streak continues across a set-aside (the next
network error keeps the old `since`); `recordHealthError` stores `game`; `claimGameKey` for Epic, Steam (incl. agecheck),
another platform and a bad URL; the `reportHealth` handler stores the key from `sender.url`.

## Task 2: Rule 1 (game gone or settled) and Rule 4 (region marks pruned in list-only)

Plan items 3 and 6. Depends on Task 1 (`HealthError.game`, `setAsideHealth`).

**Rule 1.** After each listing of a store, list-only runs included, set aside (why `"gameGone"`) that store's claim
warning when its `lastError.game` is set and the game is no longer listed or is settled. A warning whose game is still
listed and not settled stays, whatever its problem ("notFree" included). A warning without `game` is left alone.
- Epic: in `getEpicGamesList` (near line 1385), after `listed` is known and only when every source answered
  (`extras.failures.length === 0`, the same guard `claimEpicGames` uses as `isComplete`: a failed source's games are
  missing from `listed`). Settled = the product key is in `epicClaimed` (`EPIC_CLAIMED_KEY`), in `epicUnavailable`
  (`EPIC_UNAVAILABLE_KEY`), or the listed game has `unavailable: true`. Keys of listed games: `epicProductKey(game.link)`.
  Run it whether or not `shouldClaim` is true.
- Steam: after every write of the Steam list in the background: `getSteamGamesList` (both the empty-list write near line
  1625 and the full list near 1641) and `storeSteamPageList` (near line 937). Listed keys: `String(steamAppId(game.link))`;
  settled = the listed game has `claimed === true`. An empty list means every game is gone.
- Put the decision in a pure exported function with tests (for example in a new `entrypoints/utils/staleWarnings.ts`):
  given the error's game, the listed games' keys and the settled keys, is the warning stale.
- Log one activity line when a warning is set aside, e.g. `Epic claim warning set aside: its game is no longer listed or
  is settled` (via `logActivity`). After setting one aside outside a run (`!this.isRunInProgress`), work the badge out
  again with `this.showRunResult()`; during a run the run's end does it.

**Rule 4.** `epicUnavailable` is pruned to the listed games on every Epic listing, list-only runs included, with the same
complete-listing guard. Today only `claimEpicGames` prunes it (`pruneProductKeys` with `isKept`), so a list-only user keeps
stale marks. Keep `claimEpicGames`' own pruning and behaviour as they are; `epicClaimed` pruning is not part of this task.
Use `updateStorageItem` for the write (every shared list changes only through it).

Tests: Epic in list-only mode (`shouldClaim` false): a claim warning for a game not listed is set aside, for a listed game
in `epicClaimed` / `epicUnavailable` / with `unavailable: true` is set aside, for a listed unsettled game stays (incl.
"notFree"), a warning without `game` stays, nothing is set aside when an extra source failed. Steam: not listed, listed
claimed, listed unclaimed, empty list, the page-list path. Rule 4: list-only listing prunes `epicUnavailable`, and doesn't
when a source failed. Existing `claimEpicGames` tests stay green.

## Task 3: Rule 2 (update), Rule 3 (store off) and the update badge

Plan items 4, 5 and the second half of 8. Depends on Task 1.

**Rule 2.** In `handleInstall`'s `update` branch (near line 1336), set aside the Epic and Steam claim-stage records
(why `"update"`), so a version's old claim warnings don't carry into the new one. Log one line when anything was set
aside, e.g. `claim warnings from 4.3.3 set aside after the update` (the previous version, `?` when unknown). A failure is
logged with `logError` and never stops the rest of the update branch. Check-stage records are left alone.

**Update badge.** The update branch today sets the badge to `t("badgeUpdated")` at once. After Rule 2, work out the run
result (`this.readRunResult()`): when a store needs the user (`needsYou`), show the problem badge (`showProblemBadge`)
instead of the update text; otherwise the update text as today. If working it out throws, show the update text.

**Rule 3.** In the `browser.storage.onChanged` listener (near line 281), when a store switch (`PLATFORM_FLAG_KEYS` in
`utils/platformToggles.ts`: `steamCheck`, `epicCheck`, `gogCheck`, `indieGalaCheck`, `primeGamingCheck`) changes to
`false` in `local`, set aside both that store's records (check and claim, why `"storeOff"`), so switching it back on starts
clean. Log one line when anything was set aside. Outside a run, work the badge out again (`showRunResult`). Use an existing
key-to-platform map if there is one, otherwise add one next to `PLATFORM_FLAG_KEYS`.

Tests: the update sets aside Epic and Steam claim warnings and leaves check warnings; an update with nothing to set aside
logs nothing; the badge is "!" when a store still needs the user after the update (e.g. a check warning or a recorded
sign-out) and the update text otherwise; each switch going false sets aside both its records; going true sets nothing aside.

## Task 4: Rule 5, Prime's stale regional site

Plan item 7.

`missingLunaRegionalHost` (near line 1934 of `background.ts`) returns a stored, ungranted regional site
(`primeGamingRegionalHost`) before checking anything, so a user whom Amazon no longer redirects keeps the "Allow access"
prompt and the "!" for good. Change: when a stored site is missing access, still allow the daily region check
(`LUNA_REGION_CHECKED_AT_KEY`, `LUNA_REGION_CHECK_INTERVAL_MS`, stamped before the lookup, as today) to open its hidden tab
(`findLunaRedirectHost`). If that tab lands on `luna.amazon.com` itself (the host exactly, not "no regional host found"),
clear `PRIME_REGIONAL_HOST_KEY` (set it to null), log a line (e.g. `Prime Gaming: luna.amazon.com no longer sends this
browser to luna.amazon.de, so its site is no longer asked for`) and return null. If it lands on a regional site without
access, return that site (store it as today). If the tab fails or lands anywhere else, keep the stored site and return it.
Within the daily interval, keep returning the stored site as today. Amazon's redirect is inconsistent: a fetch that sees no
redirect still proves nothing (keep that rule); only the hidden tab's landing page counts.

The prompt itself gets no Dismiss button. Tests: stored site + tab lands on luna.amazon.com → cleared and null; stored site
+ tab lands on the same site → kept; tab fails → kept; inside the interval → kept without opening a tab; no stored site →
behaviour as today.

## Task 5: Pending codes keep the "!" and show on either tab

First half of plan item 8, and item 9.

- **Badge.** `readRunResult` in `background.ts` (near line 687) also counts waiting codes: `needsYou` is true when
  `pendingRedemptions` (`PENDING_REDEMPTIONS_STORAGE_KEY` in `utils/pendingRedemptions.ts`) holds at least one valid entry
  (read with `readPendingRedemption`). Put the rule in a pure exported function in `utils/runResult.ts` (e.g.
  `hasPendingRedemptions(value: unknown): boolean`) with tests: missing, not an array, empty, only invalid entries, one valid.
- **Popup.** Move `<PendingRedemptions/>` from `components/GamesList.tsx` (line 49) to `popup/App.tsx`, next to
  `<SignInNotice/>` (line 54), so the list shows on the Free Games and the Settings tab. Check its spacing matches the sign-in
  notice. Update or add a render test if the components have them.

## Task 6: Dismiss, and set-aside lines in problem reports

Plan items 10 and 11. Depends on Task 1.

- **Popup.** `components/HealthStatus.tsx`: the dialog gets a "Dismiss" button for every warning, in both branches
  (retryable and not), as a `btn btn-secondary` before "Close". Click: send
  `{ target: "background", action: "dismissHealthWarning", data: { platform } }` (log a failed send with `console.error`, as
  `retry` does) and close the dialog. The warning goes when the background writes, since the component reads storage live.
  Check the three buttons wrap cleanly at the popup's 360 px width (`entrypoints/popup/style.css`, `.health-dialog__actions`).
- **Background.** A `dismissHealthWarning` message handler: accept only a `data.platform` that is a `Platforms` value; set
  aside both stages of that store (why `"dismissed"`; the dialog shows the newer of the two, and dismissing means the store's
  warning goes); log `<platform> warning dismissed`; outside a run, work the badge out again (`showRunResult`). Answer at once.
- **String.** New key `healthDismiss` in all 17 catalogs (`public/_locales/*/messages.json`), with a `description` in English
  ("Button in a store warning's dialog that hides the warning until the problem happens again."), then `npx wxt prepare`.
  Messages: ar `تجاهل`, de `Ausblenden`, en `Dismiss`, es `Descartar`, es_419 `Descartar`, fr `Ignorer`, it `Ignora`,
  pl `Ukryj`, pt_BR `Dispensar`, ru `Скрыть`, sk `Skryť`, sl `Skrij`, tr `Gizle`, uk `Сховати`, vi `Bỏ qua`, zh_CN `忽略`,
  zh_TW `忽略`. `localeParity.test.ts` must pass.
- **Problem reports.** `describeHealth` in `utils/problemReport.ts`: when the record's problem is set aside
  (`setAsideProblem`), say so instead of "not shown yet": `OK (last …); set aside at <dismissedAt> (<why>): <problem…>`
  with `why` worded `dismissed`, `game no longer listed`, `update`, `store off`. Form field ids stay as they are. Check
  `.github/scripts/problemReportWatch.mjs`: a set-aside problem must not count as an active one (add a fixture-style test if
  its parser would read it as active; its tests run with `node --test .github/scripts/*.test.mjs` from the repo root).

Tests: the handler sets aside both stages, ignores an unknown platform, logs; HealthStatus renders Dismiss in both branches
and sends the message (if HealthStatus has render tests; otherwise add a small one in the style of the nearest component
test); `describeHealth` for a set-aside record of each reason.

## Task 7: Docs

Plan item 13. Item 12 (`release/userState.ts`) is not done here: the spec and CLAUDE.md add a stored key there once it has
shipped.

- `CLAUDE.md` (repo root): in the `health.ts` bullet, add set-aside (`dismissedAt`/`dismissedWhy`, the four reasons, never
  an OK, streaks kept), the claim error's `game`, and the rules (game gone or settled after each listing incl. list-only,
  update, store off, Dismiss). In the `runResult.ts` bullet: waiting codes keep "!", and after an update "!" wins over the
  update text. Pending codes now show above the tabs next to `SignInNotice`. `epicUnavailable` is pruned on list-only
  listings too. Prime's stored regional site is cleared once the daily check lands on luna.amazon.com. Fix the catalog count
  in Conventions (17 catalogs: add ar and tr to the list). Plain short sentences, no em dashes in new text.
- Design doc part 5: add one line at its end, `Built on feat/warnings-clear (19 Dec 2026).`
