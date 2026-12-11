# User feedback: what users ask for and why they uninstall

As of 11 Dec 2026 (4.1.5 live on Chrome and Firefox). Read this before planning a feature or changing what a run
claims. When a change ships a request, update its row and answer where it was asked (the issue, the Reddit thread).

**Privacy:** this repo is public. Uninstall answers are private: write counts and paraphrased themes here, never a
message's text, an email address or an account name. For public feedback, link the thread or issue instead of
quoting people.

## Sources

- **GitHub:** Issues (the popup's "Report a problem" opens the `problem-report` template) and Discussions
  ([#69](https://github.com/spin311/epic-free-games-claim/discussions/69) asks which store to support next).
- **Reddit, Dec 2026:** threads on r/BestGitHubRepos, r/foss, r/TrueOpenSource and r/firefox. The comments are the
  main source for the requests below.
- **Uninstall page** (`svitspindler.com/uninstall`, set by `utils/uninstallPage.ts` since 4.1.0, 5 Dec 2026): one
  reason and an optional message. Raw answers stay in the maintainer's private tracking workspace
  (`~/Personal/marketing`: `python3 -I tracking/uninstall.py` fetches them, `tracking/summary.md` "Uninstall answers"
  has the current counts), never in this repo.
- **Store reviews:** mostly short praise; no requests so far.

## Requests, most asked first

| Request | Asked in | Status (11 Dec) |
|---|---|---|
| **Choose which games get claimed:** a list-only mode (see the free games, claim nothing by itself), or skip a game | Reddit (r/BestGitHubRepos, promised there for the weekend of 12–13 Dec "in the new version"); 1 uninstall answer (it claims games I don't want); [#6](https://github.com/spin311/epic-free-games-claim/issues/6) (filters; the Steam review filter shipped) | Local branch `feat/list-only-mode` (claim each game from its card; not pushed). A per-game Skip / Restore was offered in [PR #111](https://github.com/spin311/epic-free-games-claim/pull/111) (outside contributor); not merged, decided after list-only ships. Reply on the Reddit thread when it ships |
| **Region-locked Epic games:** close the tab, treat the game as not claimable, stop retrying it | [#103](https://github.com/spin311/epic-free-games-claim/issues/103), [#106](https://github.com/spin311/epic-free-games-claim/issues/106); 1 uninstall answer (lists games I can't claim) | Being built by the maintainer on top of the local branches. [PR #111](https://github.com/spin311/epic-free-games-claim/pull/111) does it too; the maintainer chose to write it rather than merge that PR |
| **Slower Epic claiming:** a captcha on every claim | Reddit (r/TrueOpenSource: about 10 captchas in a row, promised for "the next patch"; r/BestGitHubRepos: "captcha locked it") | Local branch `feat/epic-one-at-a-time` (one game at a time with a pause; not pushed) |
| **Notifications:** a claimed game, a failed claim, an expired store session, a waiting captcha, a Prime Gaming code ready to redeem | Reddit (r/firefox, 2 people; one uses another extension next to this one just for the notices) | Not started. Today: the popup's warnings and the red "!" badge only |
| **Fab's limited-time free assets** (Epic's asset marketplace) | Reddit (r/foss); [#18](https://github.com/spin311/epic-free-games-claim/issues/18) | [#102](https://github.com/spin311/epic-free-games-claim/issues/102) open, with research notes |
| **Switch accounts:** change the Prime Gaming account, log out, claim on a second account | 3 uninstall answers; [#10](https://github.com/spin311/epic-free-games-claim/issues/10) | Several accounts in one browser was declined in #10 (use separate browser profiles). Nothing explains how to switch the store account (suggestion: a help line or FAQ entry) |
| **A daily report of claimed games** (sorted by genre or popularity) | Reddit (r/BestGitHubRepos) | Not started. The activity log has the data but only goes into problem reports |
| **A weekly check** instead of daily | [#114](https://github.com/spin311/epic-free-games-claim/issues/114) | Open. The schedule offers browser start, hourly, 6 h, 12 h and daily; only Epic gives away weekly |
| **Steam DLCs at 100 % off** | [#82](https://github.com/spin311/epic-free-games-claim/issues/82) | Open |
| **Run on a server 24/7** | [#115](https://github.com/spin311/epic-free-games-claim/issues/115) | Open, not decided. The extension needs a running browser; `vogler/free-games-claimer` is the CLI and Docker route. Firefox for Android works (a Reddit user confirmed) |
| **Polish translation** | [PR #113](https://github.com/spin311/epic-free-games-claim/pull/113) (outside contributor) | Open. Poland was the biggest install country on 10 Dec |
| "Twitch Prime" | Reddit | Already supported: it's Prime Gaming (Luna) |

## Bugs users hit (open on 11 Dec)

- **Steam:** a game behind Steam's age check is never claimed: the claim tab lands on the age check, finds no
  "Add to Account" and closes ([#116](https://github.com/spin311/epic-free-games-claim/issues/116); the claim loop goes on
  to the next game, so it doesn't stop the rest); a game claimed by hand keeps being retried
  (comment on [#100](https://github.com/spin311/epic-free-games-claim/issues/100)); Steam blocked in the user's
  country ([#112](https://github.com/spin311/epic-free-games-claim/issues/112), Vietnam: the Steam switch can be
  turned off). Local branch `fix/steam-claim-request` (4.1.6) changes how Steam claims and retries a game; it
  doesn't handle the age check.
- **IndieGala:** claimed freebies not marked "In Library" ([#100](https://github.com/spin311/epic-free-games-claim/issues/100)).
  Local branch `fix/indiegala-in-library-marks`.
- **Prime Gaming:** sign-in not seen on `luna.amazon.co.uk` ([#104](https://github.com/spin311/epic-free-games-claim/issues/104));
  "No Prime" for a signed-in account ([#78](https://github.com/spin311/epic-free-games-claim/issues/78), waiting on the user).
- **Epic:** "Can't reach store" and "Claim unfinished" warnings while the claims worked
  ([#87](https://github.com/spin311/epic-free-games-claim/issues/87), [#99](https://github.com/spin311/epic-free-games-claim/issues/99),
  [#105](https://github.com/spin311/epic-free-games-claim/issues/105)): the warning came from an extra source answering slowly
  (the -100 % sale search, Epic's Android store) or from an Android game. Local branches `fix/network-warning-grace` and
  `fix/epic-claim-warnings`. Region-locked games leave their claim tab open as a gate waiting for the user
  ([#103](https://github.com/spin311/epic-free-games-claim/issues/103), [#106](https://github.com/spin311/epic-free-games-claim/issues/106)): see the requests above.
- **Firefox:** one uninstall answer: Prime Gaming sign-in not recognised, Epic games already owned not recognised,
  and a claim had to be confirmed on the page.

## Worries users raise

Answer these in the README, the store listings and posts before people ask.

- **Will my account get banned?** Asked 3 times on Reddit and in 1 uninstall answer; another commenter says it likely
  breaks the stores' terms, and one asked whether it could leak account details.
  Honest answer: it uses the user's own signed-in browser and the stores' normal claim pages; no ban has been
  reported to us. Don't call it safe or allowed: each store's terms differ.
- **Is it new or "vibe-coded"?** The GitHub releases were created in Dec 2026, so v1.0.0 showed "5 days ago" and
  read as a made-up history. The first commit is 1 Jul 2025; point to the commit history and the store listings.
  One uninstall answer called it vibe-coded and doubted its data safety.
- **Being signed in to every store:** 1 uninstall answer wasn't comfortable staying signed in to all those accounts.
  Say plainly that it works through the browser's own store sessions and keeps no account passwords or sign-in
  tokens (it does keep Prime Gaming codes waiting to be redeemed and IndieGala gift passcodes).
- **How do I switch the account?** 3 uninstall answers (Prime, a second account, signing out). The extension uses
  whichever account the browser is signed in to on each store: sign out there and sign in with the other one.
- **Captchas on Epic:** the claim tab shows a banner and waits up to 10 minutes for the user to solve it (see
  above for slowing down).
- **Does it work while I'm away?** Only while the browser is open.
- **Will I know if a claim failed?** Only from the popup's warning or badge (see Notifications).

## Uninstall reasons

Since 5 Dec 2026 (4.1.0 and later; earlier builds set no uninstall page), counted on the evening of 11 Dec: **661 page
opens, 281 answers (43 %).** On Chrome and Edge, 97 % of uninstalls came within a day of installing: mostly people who
tried it after the 9–10 Dec Reddit posts and a Polish wave of Google searches (1,637 Chrome installs on 10 Dec, 667 of
them from Poland), and left. Firefox sends no install date.

| Reason (code, label on the page) | Answers | Share |
|---|---|---|
| `not_needed`, Don't need / use it anymore | 128 | 46 % |
| `other`, Other | 74 | 26 % |
| `stopped_working`, Stopped working | 20 | 7 % |
| `unclear`, Unclear how to use / bad design | 18 | 6 % |
| `fgc_game_missed`, A game wasn't claimed | 18 | 6 % |
| `performance`, Performance issues | 14 | 5 % |
| `missing_feature`, Missing features I want / found something better | 9 | 3 % |

By day: 95 answers on 10 Dec and 94 on 11 Dec, against 5 to 31 a day before. By browser: Chrome 238, Firefox 27,
Edge 16. By version: 4.1.5 197, 4.1.4 37, 4.1.0 34, 4.1.3 13.

46 answers have a message; about 16 say something, the rest are single letters or keyboard mashing. Paraphrased:

- account trouble: the wrong Prime account set, can't sign out, a second account not claimed (3);
- no problem: moving to another browser, a work laptop or PC, switching from a dev build (5);
- doesn't use it, or says it doesn't work with no detail (2);
- wants to pick the games, not have everything claimed (1): list-only mode;
- games listed that can't be claimed in their region (1);
- Firefox sign-in and ownership not recognised (1);
- afraid of a ban (1), not comfortable being signed in to every store (1);
- calls it vibe-coded, says it makes too many requests and doubts it keeps data safe (1).

What to act on: choosing games, help with switching accounts, region-locked games, Firefox sign-in detection, and a
plain answer on ban risk and what the extension keeps. The "game wasn't claimed" and "stopped working" answers came
without messages; the problem reports on GitHub are where those cases show their detail.

## Already answered or shipped

Don't re-propose these without a new reason: login status per store ([#13](https://github.com/spin311/epic-free-games-claim/issues/13)),
Prime Gaming / Amazon Luna, GOG and IndieGala ([#14](https://github.com/spin311/epic-free-games-claim/issues/14),
[#17](https://github.com/spin311/epic-free-games-claim/issues/17), [#18](https://github.com/spin311/epic-free-games-claim/issues/18), 3.0.0),
the Steam review filter ([#6](https://github.com/spin311/epic-free-games-claim/issues/6)), runs on browser start
([#9](https://github.com/spin311/epic-free-games-claim/issues/9), [#15](https://github.com/spin311/epic-free-games-claim/issues/15)),
several accounts in one browser declined ([#10](https://github.com/spin311/epic-free-games-claim/issues/10)).
