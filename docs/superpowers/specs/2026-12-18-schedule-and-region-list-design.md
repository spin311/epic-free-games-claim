# Schedule fixes, the daily-unlock check, region-blocked games and warnings that clear (4.4.0)

Svit, 18 Dec 2026 (parts 5 and 6: 19 Dec). Short design: small changes for 4.4.0, next to the claim-speed work
(`2026-12-18-epic-claim-track-and-order-window-design.md`), Fab, Hide and the store-filter fix.

## 1. Periodic checks skip a period (#384)

**Why.** A check on "Each hour", "Every 6 hours" or "Every 12 hours" runs only when `didEnoughTimePass` finds the full
period since `lastOpened`, which is stamped when the last run began. The alarm can fire a few seconds short of that
(alarm timing and the worker waking up vary), and then the check waits for the next alarm. The report logs show it:
hourly runs skip about one hour in three (#381: 06:30, 07:31, 09:31, 10:31, 12:31; #259 the same), and 12-hour runs
come 24 hours apart (#397: 17:05, 17:06, 17:06 on three days).

**Design.** A check is due once the period less 5 minutes has passed (`PERIODIC_CHECK_SLACK_MINUTES`). "Each hour"
then runs from 55 minutes on. Daily is untouched (it compares calendar days).

**Approaches.** Stamping `lastOpened` with the alarm's `scheduledTime` instead of the run's start would also work,
but "Claim now" and browser starts stamp it too, without an alarm. Slack is one line and covers every path. (My call.)

## 2. "On browser start" stays once a day

Svit's call (18 Dec 2026): it keeps checking at the first browser start of each day. Only the English catalog's
translator note changes: it says "check each time the browser starts", which is wrong. The #384 reply says how it
works.

## 3. A check when an upcoming Epic game unlocks

**Why.** A Daily check runs once per calendar day, so a game free for 24 hours from 17:00 CET is missed by a browser
that checks at 10:00 one day and next at 19:00 the day after (#346, My Time at Sandrock). Svit asked for this on
16 Dec 2026: "a check is due once a listed upcoming Epic game has unlocked since the last run".

**Design.**
- A check is also due when a stored Epic game marked upcoming (`future`) has a `startDate` after `lastOpened` and at
  or before now. This adds to every schedule's own rule; it doesn't replace it.
- So it happens on time, after each run and at every background start the background sets a one-shot alarm for the
  earliest such `startDate`, plus a minute (Epic's feed can lag the unlock). Firefox keeps no alarms across a
  restart, so it is set again at start, like the first-claim alarm.
- "On browser start" gets no alarm: its users chose to check only when the browser starts. A start after an unlock
  checks, even on the same day.
- Auto-claim off means no check, as for any schedule. List-only mode lists and claims nothing, as for any run.
- *Plan details (my calls, 19 Dec 2026).* The alarm firing is itself the signal, like the first-claim alarm: it runs
  the check without comparing times, and waits 5 minutes while a run is going. If the feed still lists the game as
  upcoming after its start (Epic's feed lagging), the next unlock check comes 15 minutes later, for up to an hour
  after the start. The alarm time gets a random 0 to 5 minutes on top of its minute, so 20,000 browsers don't all
  open Epic in the same minute.

**Left to Svit to object to (my call):** a user with a chosen daily hour also gets the unlock check at unlock time,
outside that hour. The hour usually means "when I'm at the computer"; the unlock game is often free for only
24 hours, so waiting for the hour can miss it.

## 4. Region-blocked Epic games leave the Free Games list

**Why.** A game Epic doesn't sell in the user's region can't be claimed there by anyone. Since 4.3.3 it is marked
"Not available in your region", and runs skip it, but it still fills the list (#276, #293, #353). Svit's call
(18 Dec 2026): "better to just skip if they can't claim them", over a separate section. This replaces the earlier
4.4 plan of hiding only the card's Claim button.

**Design.** The popup leaves out every Epic game that is marked unavailable and not claimed: the search's mark
(`unavailable`, from the game's blocked countries and the visitor's IP country) or a claim tab that met the region
page (`epicUnavailable`). It is done once, where the popup reads its games (`useCurrentGames`), so the list, Coming
next, the store chips, the "New" tags and the check line's count all follow. Nothing else changes:
- Runs still skip those games, and the badge's waiting count and new-game notices already leave them out.
- Problem reports still list them, as "not available here", for diagnosis.
- A claimed game is never hidden.

**Trade-off.** Until now a card's Claim was the way to try a marked game again (whether Epic's region page follows
the IP address or the account's country is unverified). That goes with the card. A mark from the search is worked
out again on every run from the current IP; a mark from a claim tab stays until the game leaves the list. Someone
who once ran through a VPN exit in a blocked country loses that game from the list until the week's list changes.
Accepted: it's rare, and the user chose to skip.

## 5. Every warning clears, or can be dismissed

**Why.** A warning nobody can get rid of makes the extension look broken and turns into false reports. #408 (4.3.3,
list-only mode) still showed a "Store changed" claim warning from a 4.3.0 claim three days later, for a game no longer
listed. Svit's call (19 Dec 2026): both rules and a Dismiss button. The audit of every warning, notice and badge is
in `.handoff-4.4/warnings-audit-2026-12-19.md` (local).

**Today.** Each store has a check record and a claim record (`health.ts`). A warning clears only when a newer OK is
written for the same stage. Check warnings clear on every run that reaches the store. Claim warnings (Epic and
Steam only) clear only on a claim tab's OK or, for Epic, `clearSettledEpicClaimWarning`, which runs only when claiming
and never clears "notFree". No update, switch or button clears one.

**Approaches.** Rules only (each warning clears itself once its cause is gone) leaves any case nobody foresaw stuck
again. Dismiss only leaves #408's user looking at the warning until they find the button, and lets real problems be
waved away. Svit picked both: rules for every stuck case found, Dismiss as the safety net.

**Design.**
- *Set aside, not OK (my call).* The rules and Dismiss store when a warning was set aside (`dismissedAt` on the
  health record) and why, and log it in the activity log. `activeProblem` ignores an error recorded at or before
  `dismissedAt`, so the warning and the "!" go, and a newer error shows again at once. Nothing records an OK: a
  dismissal is no proof the store works, so the network and missing-button streaks aren't reset, and a problem report
  still shows the last error, with "set aside at ... (dismissed / game no longer listed / update / store off)".
- *Claim warnings name their game.* An Epic or Steam claim tab's report stores which game it was about (Epic's
  product key, Steam's app id, from the tab's address as the background sees it).
- *Rule 1, game gone or settled.* After each listing of a store, list-only runs included, a claim warning whose game
  is no longer listed, or is listed as claimed, in the library or not available here, is set aside. This covers
  #408, "notFree" once its game has left, and Steam, which has no settle check. "notFree" for a game still listed
  stays (Svit wanted the user to see it), with Dismiss.
- *Rule 2, update.* Every update sets aside the claim warnings recorded before it, for Epic and Steam. The new
  version tries again and records a fresh warning if the problem is still there. This drops old versions'
  misreads (4.3.0 and 4.3.1) and the records that name no game. Check warnings are left to the next run.
- *Rule 3, store off.* Switching a store off sets aside both its warnings, so switching it back on starts clean.
- *Rule 4, region marks.* `epicUnavailable` is pruned to the listed games on every Epic listing, list-only runs
  included (today only `claimEpicGames` prunes it), so a game that comes back weeks later isn't still marked.
- *Rule 5, Prime's regional site (my call on how).* A stored Luna site that the user no longer reaches is cleared,
  with its "Allow access" prompt and "!", once the daily region check sees luna.amazon.com stay on .com. Today a
  signed-out .com answer keeps it for good (`background.ts`, "signed out proves nothing"). The prompt itself gets no
  Dismiss: granting the site or turning Prime off already clears it, and hiding it would hide why Prime fails.
- *Pending codes (my call).* The toolbar "!" stays while a code waits for redeeming (the run-result badge counts
  them; today the next run shows a check mark), and the list moves above the tabs, next to the sign-in notice, so it
  shows on either tab. Each entry keeps its X.
- *Update badge (my call).* After an update the badge shows "!" instead of the update text when a store needs the
  user.
- *Dismiss.* Every store warning's dialog, both stages and every problem, gets a "Dismiss" button next to its others
  ("Try again", "Report a problem"). It sets the warning aside, works the badge out again and closes the dialog. One
  new string in all 17 catalogs.

**Not changed.** What counts as a problem, the grace periods, the warnings' texts. The blue list-only count of games
claimed by hand on Epic's site stays until the game leaves the list. Prime's "No Prime" clears at the next scheduled
check, as today.

**Anti-goal.** A real problem that keeps happening must never vanish for good: every rule and Dismiss set aside only
what is recorded, and the next failure shows it again.

**Current users.** `dismissedAt` and the game on a claim error are new stored fields: older records lack them and
read as today (no game: only the update rule and Dismiss apply). Add them to `release/userState.ts` once shipped.

Built on feat/warnings-clear (19 Dec 2026).

## 6. The popup says when the next check is

**Why.** Svit, 19 Dec 2026: show when the last check ran and when the next one comes, without cluttering the popup.
Today the line under Auto-claim and the one atop the Free Games tab both say when the last check ran and what it
found ("Checked at 14:05, 2 new games"). Nothing says when the next check comes, so #384's users couldn't tell
their hourly checks were skipping.

**Design (my call on where).** No new line. On the Settings tab the line under Auto-claim says when the last check
ran and when the next one comes: "Checked at 14:05, next at 20:05". The schedule is set right there; the games a
check found are on the Free Games tab, whose line stays as it is, and the Settings tab's own tab label already shows
the new-game count.
- The next check is worked out the way the background decides: the next time the schedule's alarm fires and the
  check is due (the same rule, slack included), or an earlier unlock check or offline retry. "next on Dec 20, 08:00"
  for another day, "next when the browser starts" on that setting, "next check soon" for one due within a minute.
- Auto-claim off, or no alarm to read: the line says only when the last check ran. During the first-claim wait the
  welcome card already says when the first claim comes, so the line shows nothing new.

## Testing

- Unit: the slack (59, 55 and 54 minutes after an hourly run); the unlock rule (no upcoming game, one unlocked
  before and after `lastOpened`, one still ahead); the alarm time (earliest start, none, one already passed);
  the popup's list with marked, marked-and-claimed and unmarked games; the next check for each schedule (hourly
  between alarms, daily with and without an hour, browser start, Auto-claim off, an earlier unlock or offline retry).
- Live: an hourly schedule over a few hours in Chrome, reading the activity log; the unlock alarm with a stand-in
  upcoming game a few minutes ahead.
- Popup checked in Chromium and Firefox, including the Android layout.
- Warnings, unit: set aside versus a newer error; each rule (game gone, claimed, unavailable, still listed; update;
  store off; region marks pruned in list-only); a record without a game or `dismissedAt`; the badge with a pending
  code and after an update.
- Warnings, live: a test profile seeded with #408's state (list-only, an Epic claim warning for a game not listed):
  "Check now" clears it and the "!". Dismiss in Chromium, Firefox and the Android layout.
