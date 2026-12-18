# Schedule fixes, the daily-unlock check and region-blocked games (4.4.0)

Svit, 18 Dec 2026. Short design: three small changes for 4.4.0, next to the claim-speed work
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

## Testing

- Unit: the slack (59, 55 and 54 minutes after an hourly run); the unlock rule (no upcoming game, one unlocked
  before and after `lastOpened`, one still ahead); the alarm time (earliest start, none, one already passed);
  the popup's list with marked, marked-and-claimed and unmarked games.
- Live: an hourly schedule over a few hours in Chrome, reading the activity log; the unlock alarm with a stand-in
  upcoming game a few minutes ahead.
- Popup checked in Chromium and Firefox, including the Android layout.
