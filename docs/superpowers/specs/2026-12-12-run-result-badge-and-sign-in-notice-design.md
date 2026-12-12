# Run result on the toolbar icon, and a sign-in notice in the popup

Date: 2026-12-12. Small change, on top of 4.2.0 (PR #118).

## Why

Testing 4.2.0 signed out of Epic, the run's claims stopped and nothing said why: the popup only turned
Epic's "Logged in" into a red "Log in" link, and the toolbar icon showed no "!". After a run, the icon
also doesn't say what happened: it keeps the number of claim tabs the last store opened (even when none
claimed anything), and a list-only run or a run with nothing to claim ends blank.

## Goals

- When an enabled store is recorded signed out, the popup says so and that its games weren't claimed,
  for every store (Epic, Steam, GOG, IndieGala, Prime Gaming), with a link to log in.
- After every run the toolbar icon shows the result.

## Non-goals

- No new sign-in detection: each store already records signed out (Epic, Steam and IndieGala from their
  pages and claim tabs, GOG from a gog.com tab, Prime Gaming from its lookup).
- No "!" from ordinary browsing: a store page seen signed out outside a run updates the popup, not the icon.

## The badge

During a run: "…" (orange), as now. The per-store claim-tab count goes: it read as "claimed".

At the end of a run, the first that applies:

| State | Badge |
|---|---|
| An enabled store needs you: a warning the popup shows (health `activeProblem`) or recorded signed out | red "!" |
| Games claimed since the popup was last opened (`counter` minus `badgeSeenCounter`) | green number |
| List-only run: current games not claimed yet, in the enabled stores | blue number |
| Otherwise | green "✓" |

- A claim confirmed after the run ended (Steam, GOG, IndieGala and Prime tabs aren't waited for) raises
  `counter`; the background then works the result out again, so the late claim shows.
- A claim tab that reports a problem or a signed-out store during the run shows "!" at once, as claim
  problems do now.
- Opening the popup clears the badge (as now) and stores `badgeSeenCounter` = `counter`. With no
  `badgeSeenCounter` stored (users updating), a run stores the current `counter` first.

## The popup notice

Above the tabs, so it shows on whichever tab opens: one line per enabled store recorded signed out,
"Epic Games: not logged in, so its free games can't be claimed." with the store's "Log in" link. It
goes as soon as the store records a sign-in. One sentence for both modes and no count, so no plural
forms in ten catalogs (the count first proposed was dropped for that).

"Enabled" is the store's switch on and its site access granted, the rule the background already uses.
"Waiting" (the list-only count) is a current (not upcoming, not ended) game the popup doesn't mark
claimed, and for Epic not behind the region gate.

## Also

Steam's claim tabs stop once Steam is recorded signed out, as Epic's and IndieGala's already do.

## Approaches considered

- Badge from this run's own counters only (claims seen by run end): misses Steam, GOG, IndieGala and
  Prime claims, which land after the run. Rejected.
- Badge from stored state (chosen): the same rules as the popup, and late claims update it.
- Signed-out notice in each store's row instead of above the tabs: hidden when the popup opens on the
  Free Games tab. Rejected.

## Left to the builder

Colours (green `#50ca26` as the update badge, blue for the list-only count), the exact wording in the
nine other catalogs, where the login addresses live (one module both the notice and the settings rows use).

## Follow-up: check feedback, card images, signed-out listing (Dec 12, afternoon)

The user tested list-only mode: "Check now" lists the games while the popup is open, but nothing in the
popup says a check ran or found anything, and card images take a few seconds to show.

- **Check feedback.** "Checked just now · 2 new games" under Check now and at the top of the Free Games
  tab, and a "New" tag on those cards. The user chose "new since last look": a game is new when the popup
  hadn't shown it before it opened, so a daily check's finds are still marked the next day. The time comes
  from `lastCheckAt`, stamped by every run that reached a store. The line is not in the header, as first
  proposed: next to Donate the header has room for about 30 characters.
- **Card images.** Epic's feed links 1920x1080 key art (about 700 KB each); its CDN serves a 320 px copy
  (about 14 KB, cached 30 days). Cards pulse until their image loads and fall back to the full image, then
  the extension's icon. The popup starts the downloads as it opens. Other stores' images are small or few
  and stay as they are.
- **Signed out.** Epic, Steam, GOG and IndieGala list their games signed out. Prime Gaming's lookup returned
  the offers but they were dropped; they are now listed, without claim state.

