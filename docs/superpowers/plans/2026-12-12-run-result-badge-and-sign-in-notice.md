# Run result badge and sign-in notice Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The toolbar icon shows each run's result ("!", claimed count, list-only count, "✓"), and the popup says which enabled stores are signed out.

**Architecture:** Pure rules in two new utils (`enabledStores.ts`, `runResult.ts`) used by both the background (badge at the end of a run and on late claims) and the popup (notice above the tabs). The badge is worked out from stored state, so it matches the popup and catches claims that land after the run.

**Tech Stack:** WXT, React 19, TypeScript, Vitest (`wxt/testing` fakeBrowser).

**Spec:** `docs/superpowers/specs/2026-12-12-run-result-badge-and-sign-in-notice-design.md`

## Global Constraints

- All commands run in `wxt-dev-wxt/`. Gates: `npm run compile`, `npm test`, `npm run build`, `npm run build:firefox`.
- Badge: "!" `#d9534f`, claimed count and "✓" `#50ca26`, list-only count `#2f80ed`, "…" `#f0ad4e` during a run.
- Notice text (English): `$STORE$: not logged in, so its free games can't be claimed.` plus the existing `loginLogIn` link. One message for both modes, no count (no plural forms).
- Every catalog in `public/_locales/*` gets the new key (localeParity test). No em dashes in copy.
- A store is enabled when its switch is on and its access group granted (`resolvePlatformToggles` + `hasAccessFor`), never the flag alone.

## Review Focus

- A disabled store recorded signed out: no "!", no notice line (test in Task 1 and Task 3).
- A user updating from 4.2.0 with `counter` 57 and no `badgeSeenCounter`: the first run must not show "57" (Task 3: update stamps it).
- A claim landing while a run is going: the badge keeps "…" (Task 3).
- `counter` stored as an old list `[1, 1]`: read as 2 (Task 2's `readCounter`).
- Epic games behind the region gate or upcoming: not counted as waiting (Task 2).

---

### Task 1: Enabled and signed-out stores

**Files:** Create `entrypoints/utils/enabledStores.ts`, `entrypoints/utils/enabledStores.test.ts`; modify `entrypoints/utils/platformToggles.ts` (export `PlatformFlags`).

**Interfaces (produces):**
- `PlatformFlags` = the parameter type of `resolvePlatformToggles`.
- `STORE_FLAG_KEYS: readonly string[]` = `["steamCheck","epicCheck","gogCheck","indieGalaCheck","primeGamingCheck"]`.
- `enabledStores(flags: PlatformFlags, granted: ReadonlySet<AccessGroup>): Platforms[]` (Steam and Epic need no group; GOG `gogCheck`, IndieGala `indieGalaCheck`, Prime `primeGamingCheck`).
- `signedOutStores(enabled: readonly Platforms[], loginStates: Partial<Record<Platforms, LoginState>>): Platforms[]` (only a stored `false`).

- [ ] Tests: defaults give `[Steam, Epic]`; GOG on without the `gog` group is not enabled; `signedOutStores` ignores `null` and stores not enabled.
- [ ] Implement, run `npx vitest run entrypoints/utils/enabledStores.test.ts`, commit.

### Task 2: Run result rules

**Files:** Create `entrypoints/utils/runResult.ts`, `entrypoints/utils/runResult.test.ts`; modify `entrypoints/utils/helpers.ts` (`readCounter`).

**Interfaces (produces):**
- `readCounter(stored: unknown): number` in helpers (`incrementCounter` uses it).
- `BADGE_SEEN_COUNTER_KEY = "badgeSeenCounter"`.
- `waitingGames(games: readonly FreeGame[], now?: Date): FreeGame[]`: not `future`, not ended (`withoutEnded`), not `claimed`, not `unavailable`.
- `storeNeedsYou(check, claim: PlatformHealth | null, loginState: LoginState): boolean`: `activeProblem` on either, or `loginState === false`.
- `interface RunResult { needsYou: boolean; claimedSinceSeen: number; listOnly: boolean; waitingCount: number }`
- `runResultBadge(result: RunResult): { text: string; color: string }`: "!" > claimed count > (list only) waiting count > "✓".
- `markBadgeSeen(): Promise<void>`: stores `readCounter(counter)` under `BADGE_SEEN_COUNTER_KEY` and clears the badge (popup).

- [ ] Tests: each badge state and its priority; list-only with 0 waiting gives "✓"; `waitingGames` drops future, ended, claimed, unavailable; `readCounter([1,1]) === 2`.
- [ ] Implement, run the file's tests and `counter.test.ts`, commit.

### Task 3: Background shows the result

**Files:** Modify `entrypoints/background.ts`, `entrypoints/tests/background.test.ts`.

**Interfaces:** consumes Tasks 1-2. Produces `background.readRunResult(): Promise<RunResult>`, `background.showRunResult(): Promise<void>`, `background.handleCounterChange(): Promise<void>`.

- [ ] Tests (background suite): a run ends on "✓" with nothing new (replaces the old `''`); "!" when an enabled store is signed out; no "!" for a signed-out store that's off; green "2" with `counter` 5 and seen 3; a list-only run shows the waiting count; `handleCounterChange` after a run shows the new count and does nothing during one; `epicClaimSignedOut` shows "!"; an update stamps `badgeSeenCounter` only when unset; Steam stops opening tabs once Steam is recorded signed out; `claimGames` sets no badge (old count tests lose their badge assertions).
- [ ] Implement: `getFreeGamesList`'s `finally` calls `showRunResult` (keeping `storeFailedThisRun` as part of `needsYou`); drop `claimedSomethingThisRun` and the per-store count; `storage.onChanged` for `counter` (local area) registered in `main()` before the first await; IndieGala's signed-out report also shows "!".
- [ ] Run the background suite, commit.

### Task 4: Popup notice and seen counter

**Files:** Create `entrypoints/utils/loginUrls.ts`, `entrypoints/hooks/useSignedOutStores.ts`, `entrypoints/components/SignInNotice.tsx`; modify `entrypoints/popup/App.tsx`, the five `components/settings/*Settings.tsx` (use `loginUrls.ts`), `entrypoints/popup/style.css`, all `public/_locales/*/messages.json` (`signedOutNotice`).

**Interfaces:** `storeLoginUrl(platform: Platforms, primeRegionalHost: unknown): string`; `useSignedOutStores(): Platforms[]`.

- [ ] Test `storeLoginUrl` (Prime regional host and fallback) in `loginUrls.test.ts`.
- [ ] Implement; `App.tsx` calls `markBadgeSeen()` instead of `setBadgeText("")` and renders `<SignInNotice/>` under the prompt cards, above the tabs.
- [ ] `npm run compile && npm test && npm run build && npm run build:firefox`, commit.

### Task 5: Docs and live check

- [ ] CLAUDE.md: badge rules and the notice. Commit.
- [ ] Live: built extension in Chromium with an empty profile (every store signed out): a run ends on "!", the popup lists Epic (and Steam once a Steam page recorded it). Then list-only "Check now" ends on a blue count or "✓".
