# Releasing Free Game Claimer

More than 20,000 people run this extension, most of them on Chrome (Firefox Add-ons counts about 900 a day).
An update reaches all of them within a day or two, and only Chrome can roll one back. These rules and steps keep
an update from breaking what already works for them.

## Rules for every change

1. Add no required permission, required host or static content-script match. On update, Chrome turns the
   extension off until each user approves a new one, and Firefox holds the update until they do. A new host
   goes in an optional group (see `wxt.config.ts` in CLAUDE.md).
2. Keep the Firefox add-on id. Raise a minimum browser version, or change `data_collection_permissions`,
   only as a release decision of its own: users on an older browser stop getting updates, and Mozilla asks
   every user to consent to data collection.
3. Keep stored data readable. Never rename, drop or reshape a key in `storage.local`: read the old shape
   too, or convert it in `handleInstall`'s update branch. Once a release stores a new key, add it to
   `wxt-dev-wxt/release/userState.ts`.
4. A new setting starts with what current users have now. A new behavior that could surprise them starts
   off, or only for new installs.
5. Check popup changes in Firefox too, and on Firefox for Android when the layout changes
   (`npx web-ext run -t firefox-android`, see CLAUDE.md).
6. When a store's API or page changes, change the canary in the same pull request.

## What CI checks

`.github/workflows/checks.yml` runs two jobs on every pull request and on main.

- `checks`: the type-check, the unit tests and both builds.
- `release-checks`: `npm run release-check` on both builds, in Chromium and Firefox.
  - Manifests: each build against the version the Chrome Web Store and Firefox Add-ons serve today. It
    fails on what rules 1 and 2 forbid. A change made on purpose goes in `ACCEPTED_CHANGES` in
    `release/manifestGuard.ts`, with its reason.
  - Popup: a fresh install opens the popup and both tabs, and fails on any error in the popup or the
    background, or on content wider than the popup. In Chromium it opens in every catalog's language too, with games,
    a sign-out and a warning on show, and fails on anything cut off or left untranslated.
  - Update: Firefox installs the store's version, stores a long-time user's data (`release/userState.ts`)
    and updates to the build. It fails when a stored key changed or went missing (other than those
    `MAY_CHANGE_ON_UPDATE` names, each with its reason), or when the popup doesn't show the stored games.
    Chrome can't run an update under automation; the update code is the same.
  - Claims: `npm run offline-claims` runs whole Epic, Steam, GOG, IndieGala and Prime Gaming claims in Chromium against
    local stand-ins for the stores. It shows that the claim code works on the pages it knows, not that the stores
    still serve them: the canary and the live claim do that.

To run them locally, from `wxt-dev-wxt/`: `npm run build && npm run build:firefox && npm run release-check && npm run offline-claims`.
They need Firefox installed and `npx playwright install chromium`.

## Before a release

1. Bump the version in `wxt-dev-wxt/package.json`.
2. Both CI jobs pass on the pull request.
3. `npm run canary` passes on a home connection. Epic blocks GitHub's runners, so CI skips its checks.
4. Test the zips by hand in Chrome and Firefox with signed-in store accounts: each changed feature, and one
   claim on each store whose code changed. A claim counts only when the game lands in the library: a check
   that stops before the order proves nothing about the order. For Epic, `npm run live-claim` copies the
   Chrome build to `~/.fgc-test/build` and starts Google Chrome on the lasting test profile with no debugging
   connection, since Epic's checks catch one. You load the build there once ("Load unpacked"), sign in and
   press "Claim now"; the script reads the result from the extension's storage on disk. It waits for that "Claim
   now" run (a scheduled run when Chrome starts doesn't count), and when Chrome is already open on the test profile
   with the same build it watches that window instead of starting one. Chrome keeps running the background script it
   loaded before, restarts included, while the version number stays the same: the script says so until you press
   Reload on the extension's card, and fails a run made on the old one. It exits 0 only when
   a claim was confirmed and no problem is left, and 2 when the account already had every game. If Epic
   blocks the test (a captcha that won't pass, Cloudflare's check), the release waits until it runs.
   On a pass it prints `live-claim: PASS <version> build <hash>`: paste that line into the pull request's
   description. On any pull request that changes the version, `.github/workflows/release-gate.yml` builds the
   pull request merged with main, hashes the Chrome build (`release/buildHash.mjs`) and fails unless the
   description has that line with the same hash. So rebase onto main first and run the live claim on the last
   commit.
   `npm run unattended-claim -- --profile <test profile> --loaded <folder it loads the build from>` runs a claim
   with nobody at the keyboard, for a profile that is already signed in: while Chrome is closed it writes what the
   test needs into the extension's storage (`--seed <json>`: a check that is due, a recorded sign-out), starts plain
   Chrome in the background and lets the extension's own scheduled run claim, then quits that Chrome. When the profile
   runs an older background it first starts Chrome with a debugging port and only chrome://extensions open, reloads
   the extension and quits. It prints no release-gate line: that comes from `npm run live-claim`.
   A run starts only when a check is due, so seed `{"active": true, "lastOpened": "2026-01-01T00:00:00.000Z"}`.
   The `--loaded` folder is deleted and replaced with the build: give each test profile a folder of its own, never one
   the user's own Chrome loads.
   A release that changes Epic's claim code runs the capture build first (`npm run build:capture`, then
   `npm run live-claim -- dist/chrome-mv3-capture`): its claim tabs save each checkout page and stop before
   ordering, so the production build's live claim still has the games to claim. Fab's -100% sales go through the
   same checkout, so a release that changes Fab's checkout does both too, with Fab switched on. Add the checked
   captures to `entrypoints/tests/fixtures/epic-checkout/` (see its README).
   For popup changes, also Firefox for Android.
5. Build the zips from the merged commit (`npm run zip`, `npm run zip:firefox`), and the sources zip
   Firefox Add-ons asks for.

## Rollout

How fast a release goes out depends on what it is for and what it changes.

A release that changes claiming (the store content scripts, the claim logic in `background.ts` and the
utilities they use) goes to Chrome at 10% for a day first, even when it also fixes reported problems: a fix
that reaches everyone at once can break claiming for everyone (4.3.0, #202). Only a critical fix skips that
day: claims failing for many users now, or an order or charge that must not happen.

A fix for a problem users have now (open issues, problem reports) that doesn't change claiming, or a critical
one that does, goes to everyone at once: Chrome at 100%, and Firefox Add-ons and Edge the same day. Each day of
waiting leaves the problem with the users who have it. CI and the manual test of the fix are what protect this
release, so skip neither, and watch the issues for the first day.

A release of new features or changes nobody is waiting for goes out in steps:

1. Chrome Web Store: publish to 10% of current users (Distribution, Percentage rollout; offered to items
   with more than 10,000 weekly users). New installs get the new version at once.
2. Wait two days, or one day for a release that only fixes claiming. Watch new issues and problem reports
   naming the version (the problem-report watch opens an alert issue when three name the same problem), and
   the uninstall numbers.
3. Raise Chrome to 100%, which needs no new review. Then submit to Firefox Add-ons and Edge. Firefox Add-ons
   has no staged rollout.

A release with both goes out like a fix, unless it changes claiming. When its new features are big, a patch
with only the fix can go first, so the fix isn't held back and the features still get their steps.

Either way, create the GitHub release with the zips once the stores have it.

## When an update breaks something

The Chrome Web Store can roll back without a review: "Roll back to previous version" on the Package page
publishes the last published version again, under a higher version number you give it, within a minute by
Google's docs (https://developer.chrome.com/docs/webstore/rollback). It discards any version in review and any
partial rollout, and the old version then runs on the data the broken one stored, so check that it still reads
it. Firefox Add-ons and Edge have no rollback: publish a fix as the next patch version, or the previous
release's code with a higher version number, to 100%. On Chrome, publishing a fix ends the broken version's
partial rollout. Keep each release's zips until the next release is out.
