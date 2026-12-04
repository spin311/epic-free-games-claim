# First claim after install, "Log in" without claiming, retry, and a less generic popup

Date: 2026-12-04. Branch: `feat/onboarding-and-popup-polish`. Code is in `wxt-dev-wxt/`.

## Why

- **Install claims too early.** `handleInstall` (`background.ts`) runs a full claim run the moment the
  extension is installed. Many new users are not signed in to the stores yet, so that first run
  claims nothing and shows "Log in" warnings. The next attempt is then a day later.
- **But most installers are already signed in.** The fix must not make them do anything: their
  first claim should still come soon and on its own.
- **"Log in" starts a claim.** Clicking a store's "Log in" in the popup calls `checkPlatformLogin`,
  which runs that store's full claim (`getEpicGamesList(true)`, `getSteamGamesList(true)`, …) while
  the user is still on the sign-in page.
- **"Claim unfinished" offers no retry.** Its dialog leads with "Report this problem". The user
  wants a retry button first and reporting only as a fallback.
- **The popup looks AI-made.** The "Upcoming" filter is out of line with the store filters, and
  the popup uses pills, gradient cards, emoji-like symbols and too many accent colours.

## Goals

1. No claim at install. The first automatic claim runs **30 minutes after install**, sooner if the
   user presses "Claim now", or at the next browser start if the browser closed before then.
2. On install, open the website's setup section: `https://svitspindler.com/free-game-claimer#setup`.
3. A welcome card in the popup explains how it works and when the first claim runs. Someone already
   signed in has nothing to do.
4. A "Log in" click only opens the store's sign-in page; it never claims.
5. The "Claim unfinished" dialog offers "Try again" as its main action, with a small report link.
6. A popup that reads as a plain, native browser tool: the audit's changes below.
7. The website's setup step says the same as the extension (English and Slovenian).

## Non-goals

- No in-extension welcome page (decided: the website, like the Prolific and Microsoft Rewards
  extensions).
- No uninstall URL (`setUninstallURL`): not asked for.
- No change for existing users' schedule, and an update still opens nothing.
- No "What's new" card for this release (the changes are small and visible on their own).
- No custom font, no new dependency.

## Anti-goals (would make this a failure even if it works)

- A new user who never opens the popup never gets a claim.
- An already signed-in user is told they must sign in, or has to click anything.
- A new install-time permission or host (Chrome disables the extension on update for a new host).
- A "Log in" click that still opens claim tabs, or a sign-in recheck that opens any tab.

## Constraints

- Chrome and Firefox (MV3 and MV2 builds). `browser` from `wxt/browser`, never `chrome`.
- Opening a tab and alarms need no new permission (`tabs` and `alarms` are already declared).
- Every new or changed message goes in all 8 locales (`public/_locales/*`); `localeParity.test.ts`
  enforces it. Translations are written by Claude; keep the existing tone of each locale.
- Chrome caps the popup at 600 px tall and it is 360 px wide.
- Gates: `npm run compile`, `npm test`, `npm run build` stay green.

## Approaches considered

**Welcome page.** (a) The website's product page, opened at `#setup` — **picked**: cheapest,
matches the other two extensions, editable without a store release, brings visits to the site.
(b) A page inside the extension — would be translated into all 8 locales and could show live
sign-in status, but costs a new entrypoint and duplicates the website. The popup card covers the
live, translated part instead.

**When the first claim runs.** (a) **30 minutes after install, sooner with "Claim now", or at the
next browser start** — **picked**: signed-in users get games with no action; others get time to
sign in; a too-early claim costs a not-signed-in user a whole day. (b) Next browser start only —
many people never quit the browser, so signed-in users would wait days. (c) When the popup opens —
many never open it, so it needs a timed fallback anyway, and opening the popup to look must not
start claiming.

**Sign-in status after a "Log in" click.** (a) **The store's own page records it** (Epic and Steam
already do on every store page; Epic's sign-in page redirects back to the store), **plus a
check-only recheck when the popup opens** for GOG, IndieGala and Prime Gaming — **picked**. (b) Keep
the click-time recheck but make it check-only — useless, the user hasn't signed in yet at click
time. (c) Watch the sign-in tab until it lands back on the store — more code for what (a) gets.

**Upcoming games.** (a) **A "Coming next" section at the end of the list**, with a heading that
hides or shows it (the existing `showFutureGames` setting) — **picked**: removes the odd filter
and makes the list's structure plain. (b) Keep it as a filter toggle, restyled — keeps a filter
that isn't a store among the store filters.

## Design

### 1. Install and the first claim (`background.ts`, `utils/scheduling.ts`)

- New storage key `firstClaimAt` (ISO time): set on install to install time + 30 minutes
  (`FIRST_CLAIM_DELAY_MINUTES = 30`).
- New one-shot alarm `FIRST_CLAIM_ALARM`, created on install for `firstClaimAt`. Its handler calls
  `checkIfActiveAndDue()`, like the other alarms.
- `handleInstall`, `reason === "install"`, in order: mark What's new seen (as today), log the
  install, set `firstClaimAt` and the alarm, open the website tab
  (`browser.tabs.create({ url: WELCOME_URL, active: true })`), then **list Epic's games without
  claiming** so the Free Games tab shows this week's games on first open. A failed tab or list fetch
  is logged (`logError`) and never stops the rest. No claim, and `lastOpened` stays unset (the
  install does not count as a check).
- **Epic only, not Steam.** Steam (`getSteamGamesList`) and IndieGala (`getIndieGalaGamesList`)
  claim only games whose title isn't already in their stored list, and they store the list even
  when not claiming. Listing Steam at install would make the first claim skip this week's Steam
  game. Epic tracks claims on its own (`epicClaimed`, `epicClaimAttempts`), so listing it is safe.
  Steam's games appear in the popup after the first claim. (Builder check, settled.)
- The Epic listing includes its effective extras (-100% sales, mobile giveaways). Today
  `getEpicGamesList(false)` also turns the extras off, because `shouldClaim` is passed on as
  `isEpicOn` to `loadEpicExtras`; separate the two (list the extras, claim nothing). It must not set
  `lastOpened`, write health, or open tabs.
- The waiting rule lives in one pure function in `scheduling.ts`, e.g.
  `isFirstClaimWaiting(lastOpened, firstClaimAt, now)`: true while `lastOpened` is unset,
  `firstClaimAt` is set and `now` is before it. `checkAndClaimIfDue` returns early while it is true,
  which covers every path into it: the schedule's own alarm, browser start, the "Auto-claim" switch
  turned on.
- **The one-shot alarm is the main trigger.** On the default schedule (once a day, any hour) the
  schedule's alarm repeats every 1440 minutes (`background.ts:331-349`); only a chosen hour gives an
  hourly tick. So `FIRST_CLAIM_ALARM`'s handler must not depend on a time comparison: it removes
  `firstClaimAt` (the wait is over) and then calls `checkIfActiveAndDue()`, where `lastOpened` unset
  makes the claim due. If a run is already going at that moment, it re-creates the one-shot alarm
  5 minutes later instead. (Builder check, settled.)
- When the wait is over, the existing rules apply unchanged: `lastOpened` unset means a check is
  due; a run that reaches no store sets the offline retry alarm and leaves `lastOpened` unset.
- **Browser start during the wait:** alarms may not survive a restart, so `initializeAlarms`
  recreates `FIRST_CLAIM_ALARM` while the wait is on. If the time has passed, the browser start
  removes `firstClaimAt` and claims (lastOpened unset).
- **"Claim now" (or "Try again") during the wait counts as the first claim** — but only when the run
  reached at least one store (the same rule as `getFreeGamesAndSetOpenedFlag`'s offline case). Then
  it removes `firstClaimAt` and the one-shot alarm and stamps `lastOpened` if it is unset, so the
  schedule continues from that run. A run that reached no store leaves the wait as it was.
- A frequency change only calls `initializeAlarms`, which must keep the one-shot alarm.
- Existing users: `firstClaimAt` is never set for them, so nothing changes. Storage with
  `lastOpened` unset and no `firstClaimAt` behaves as today (claims when due).
- Auto-claim switched off: nothing claims, as today; the card still says what happens when it's on.
- Activity log: `installed <version>; first claim at <HH:MM>`.
- `problemReport.ts`: the schedule line shows `first claim <time>` while the wait is on, and
  `describeAlarms` (which reads alarms by name) adds `FIRST_CLAIM_ALARM`.

### 2. Welcome card in the popup

- New prompt choice `'welcome'` in `choosePrompt` (`utils/sponsorPrompt.ts`), checked **first**.
  Shown while `welcomePending === true`; set to `true` only by `handleInstall` on a fresh install.
  Cleared by "Got it", by "Claim now" on the card, and by the first claiming run finishing (any
  trigger). Existing users have no key, so they never see it.
- New component `WelcomeCard.tsx` in the existing `prompt-card` style (flat, see section 5).
  Content (English; wording may be tightened):
  - Title: "How Free Game Claimer works"
  - Text: "It claims free games with the store accounts you're signed in to in this browser. If
    you're signed in already, there's nothing to do."
  - Status line: "First claim at 14:35" while waiting (from `firstClaimAt`, local time, `HH:MM`
    with today/tomorrow wording if it crosses midnight); "First claim running…" while `isClaiming`.
    If Auto-claim is off: "Auto-claim is off: press Claim now to claim."
  - Actions: **Claim now** (primary; sends the existing `claim` message, disabled while
    `isClaiming`), **Got it** (secondary), and a link **How it works** to `WELCOME_URL`.
- It shows on whichever tab the popup opens, like the other cards.

### 3. "Log in" without claiming, and a check-only recheck

- `LoginStatus.tsx`: the "Log in" link only opens the sign-in page. Remove the
  `checkPlatformLogin` message on click.
- Remove `checkPlatformLogin` and its message. Replace it with `recheckLogins()`: for each
  **effective** store among **GOG, IndieGala and Prime Gaming** whose stored sign-in state is not
  `true`, a **sign-in-only** background request. It records only a clear "signed in" answer, and it
  writes no game list, no health, no `lastOpened`, opens no tab, and claims nothing. Writing a list
  here would make the next run skip those games (see section 1).
  - GOG: the status request; a 401 throws `SignedOutError` (`background.ts:1009-1011`): catch it and
    record nothing.
  - IndieGala: fetch the freebies page and read its sign-in state; ignore the freebies.
  - Prime Gaming: new code. `checkPrimeGaming(false)` returns at once and sign-in is recorded only on
    the claiming path, which can also open the regional-site tab. Read the lookup's sign-in answer
    and record only a clear one; a "no verdict" case (regional site known but not granted) records
    nothing.
  - Epic and Steam: skipped. Their content scripts record sign-in on every store page, and both
    sign-in pages land back on the store. (Steam's background fetch also writes its list.)
- The popup sends `recheckLogins` once when it opens. The background throttles it to once per
  2 minutes (stored timestamp, since an idle worker loses memory) and skips it while a run is going.
- **Unknown vs signed out:** today every state but `true` shows an orange "Log in". Since most
  installers are signed in, an **unknown** state (`null`, nothing has checked yet) shows a **muted**
  "Log in" link (same link, not orange), with the existing "not checked yet" tooltip; only a
  confirmed `false` shows the orange "Log in". Known effect (builder check, accepted as a call):
  the background never records `false` for Steam or IndieGala (a worker's request may lack the
  cookie), so a user signed out of those mostly sees the muted link until a store page or a claim
  tab records `false`. The welcome card tells new users to sign in, so this is fine.

### 4. "Claim unfinished" dialog (`HealthStatus.tsx`, `utils/popupText.ts`)

- `canRetryClaim` also allows Epic's `"unfinished"` (only Epic records it; the retry is the
  existing `retryEpicClaim`).
- For a retryable problem: **Try again** (primary), **Close** (secondary), and under them a small
  line "Keeps happening? **Report it**" (link-styled button, opens the prefilled report as today).
- For a non-retryable problem ("Can't reach store", "Store changed"): unchanged actions — "Report
  this problem" primary, Close.
- Title in the normal text colour, not red ("Epic Games: Claim unfinished"); the warning button in
  the store row keeps its colour.
- `healthUnfinishedHelp` reworded to fit the button: "A claim on $STORE$ stopped before the game was
  added. Press Try again, or it's tried again on the next run." (all 8 locales).

### 5. Popup polish (`popup/style.css`, components)

Keep: system font, dark theme, header layout, the two tabs, settings groups, footer.

1. **Filters:** store filters become small rectangular toggles: 4 px corners, one neutral style.
   Off: muted text, thin border. On: raised surface (`--surface-hover`) and normal text colour. No
   green tint, no pills. The "Upcoming" toggle is removed from the filter row.
2. **Upcoming as a section:** after the current games, a "Coming next (n)" heading with a
   "Hide"/"Show" text button bound to `showFutureGames` (stored as today). Hidden: the heading stays
   with "Show". The section appears only when the platform filter leaves at least one upcoming game.
   The empty states stay as they are.
3. **Game list:** flat rows with a 1 px divider between them instead of bordered cards; a hover
   background on the row. Same image size. Meta line for every game: store, then dates — upcoming
   games use it too ("Epic Games · Dec 9 – Dec 16"); no separate orange "Upcoming" line. Claimed
   games: dimmed as today, with "In library" (or Prime's "Collected") in green in the meta line,
   no ✓.
4. **Cards:** the Sponsor, Review, What's new and welcome cards are flat (`--surface`, 1 px border).
   Remove the gradients, the round heart badge and its heartbeat animation. Pink stays only on the
   Sponsor button.
5. **Icons:** replace the ⚠, ✓, ♥ and × characters with a few inline SVG icons drawn at one stroke
   width in `currentColor` (warning, heart, close), in one small `Icon.tsx`; drop the icon where the
   text says it ("In library"). The → in "Prime Gaming → GOG" stays (typography, not an icon).
6. **Colours:** one orange (`--warn`); `--upcoming` goes, and "Needs manual redeem" uses `--warn`.
   Green stays the single accent for actions and success.
7. **Corners:** 6 px for panels, cards, dialog; 4 px for buttons, toggles, inputs. No 999 px pills,
   except the switch's own track and knob.
8. **Header Sponsor:** a small outline button with the 4 px corners and the SVG heart, not a pill.
9. **Sign-in status:** no dots. "Logged in" in muted text; "Log in" as described in section 3.

### 6. Website (`spin311/website`, separate PR, the user merges)

- `CLAIMER.step2` in `en.json` and `sl.json`, e.g. English: "Stay logged in to the stores you want
  games from, in the same browser. The first claim runs 30 minutes after you install it, or straight
  away when you press Claim now in the popup. Then it checks on the schedule you choose."
- The `#setup` section id must stay (the extension opens it).

## Testing

- Unit (Vitest): `isFirstClaimWaiting`; `checkAndClaimIfDue` skips during the wait and claims after;
  `handleInstall` sets `firstClaimAt`, `welcomePending` and the alarm, opens the tab, lists Epic
  (with extras) without claiming, never touches `steamGames`/`indieGalaGames`, and never claims; the
  one-shot handler claims without a time comparison and re-arms while a run is going; a claiming run
  during the wait ends it and stamps `lastOpened` once, an offline one doesn't; `initializeAlarms`
  recreates the one-shot alarm; `recheckLogins` claims nothing, opens no tab, writes no list, skips
  Epic, Steam and stores already signed in, records only `true`, and is throttled; `LoginStatus` no longer
  messages on click and styles unknown vs signed out; `choosePrompt` puts `'welcome'` first;
  `canRetryClaim` includes Epic's unfinished; `GamesList` renders the "Coming next" section and its
  hide/show.
- Live (Chromium via Playwright, built extension): fresh install opens the website tab and no claim
  tab; the popup shows the welcome card with the time; "Claim now" runs a claim and the card goes;
  a forced wait end (alarm) runs the first claim; "Log in" opens only the sign-in page. Firefox: the
  install tab opens and the popup renders. Before/after screenshots of both tabs, the dialog and a
  prompt card.
- No staging exists for this project: test steps go in the PR's test plan.

## Release

- Version 4.1.0 (new behaviour on install). The user decides when to release and packages it.

## Left to the builder

- Exact spacing, the SVG paths, and the wording in the 7 non-English locales.
- Where the list-only fetch and `recheckLogins` share code with `runFreeGamesChecks`.
- The exact time format helper for the card (reuse `formatLocale()`).
