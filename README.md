# Free Game Claimer

![Free Game Claimer claims free games from Epic Games, Steam, GOG, Prime Gaming and IndieGala](docs/readme/banner.png)

A browser extension that claims free games from the Epic Games Store, Steam, GOG, IndieGala and Prime Gaming. It checks the stores on a schedule and adds new free games to the accounts you are signed in to.

[Chrome Web Store](https://chromewebstore.google.com/detail/free-game-claimer-for-ste/mndghaafpgiinfecbbbcppppiblmjepk?utm_source=epic-free-games-claim-readme) · [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/free-game-claime-steam-epic/?utm_source=epic-free-games-claim-readme)

<!-- sponsor-line:start -->
<sub>Sponsored by <a href="https://store.steampowered.com/app/3422100/Neon_Hyperdrive/?utm_source=github&amp;utm_medium=readme&amp;utm_campaign=sponsor&amp;utm_content=spin311">Neon Hyperdrive</a> (a game on Steam) · <a href="#become-a-sponsor">Become a sponsor</a></sub>
<!-- sponsor-line:end -->

See what's free right now on Epic Games, Steam, GOG and other stores: [svitspindler.com/free-games](https://svitspindler.com/free-games). No extension needed.

On a phone? On Android it runs in Firefox for Android: install it from the same Firefox Add-ons page (version 4.2.0 and later). There's no version for Chrome on Android or for iPhone.

<p align="center">
  <img src="docs/readme/claim.webp" width="420" alt="A real claim on a test account: Claim now is pressed in the popup, Epic's checkout opens at 0.00, and the game shows as in the library.">
</p>

## Features

- Checks on browser start, every 1, 6 or 12 hours, or every day at a set hour, and when a new free Epic game comes out. Claim now runs a check immediately.
- Epic Games Store: weekly free games, other paid games while they are 100% off (off by default on new installs), and free mobile games for Android and iOS (iOS in the EU only).
- Fab: the limited-time free assets on Epic's asset store, off by default. It accepts Fab's license agreement for your account if you haven't yet.
- Steam: free-to-keep games, with an optional minimum review score.
- GOG: giveaways.
- IndieGala: freebies and the daily Wheel of Fortune. Steam keys won on the wheel are activated automatically.
- Meta Horizon+: redeems the month's games and the catalogues' games into your Meta account. Requires a Horizon+ subscription.
- Prime Gaming: claims offers and redeems the codes on Amazon Games, Epic Games, GOG, Microsoft Store or Legacy Games. Requires Amazon Prime.
- Lists current and upcoming free games, filterable by store. Hide the ones you don't want to see; they are still claimed.
- List-only mode: checks the stores and lists their free games without claiming any; claim the ones you want from their cards.
- Keeps codes that could not be redeemed automatically in the popup, ready to copy.
- Shows sign-in status for each store and explains store errors. Problems can be reported to GitHub from the popup.
- Available in 21 languages.

<p>
  <img src="docs/readme/screenshot-2-settings.png" width="49%" alt="Settings: stores and schedule">
  <img src="docs/readme/screenshot-3-prime.png" width="49%" alt="Prime Gaming: where each code is redeemed">
</p>
<p>
  <img src="docs/readme/screenshot-4-library.png" width="49%" alt="Current and upcoming free games">
  <img src="docs/readme/screenshot-5-pending.png" width="49%" alt="Codes waiting for a manual redeem">
</p>

## Setup

1. Sign in to the stores you use, in the same browser.
2. Open the popup and choose your stores and schedule. Steam and Epic Games are on by default. GOG, IndieGala, Prime Gaming, Fab and Meta Horizon+ ask for access to their site when you turn them on.

The first claim runs 30 minutes after installation.

It claims while the browser is running. On Android, Firefox is stopped in the background, so the check runs when you open Firefox again. To claim while your computer is off, the browser has to run on a machine that stays on, in a normal window (Epic blocks headless browsers). [vogler/free-games-claimer](https://github.com/vogler/free-games-claimer) is a command-line tool made for servers.

## What it can and can't access

It claims with the store accounts you're already signed in to, by clicking the same buttons you would.

| Permission | Why |
|---|---|
| Steam and Epic Games | To find and claim their free games |
| Other stores (GOG, IndieGala, Prime Gaming, Fab and more) | Only asked for when you turn one on |
| Tabs | To open a store page in the background and close it after the claim |
| Scripting | To click the claim button on that page |
| Alarms | To check on your schedule |
| Storage | To keep your settings and claimed games |
| Request headers | To make its own requests to Amazon Luna work |

- It never sees your passwords.
- It can't read other websites.
- It doesn't read your browsing history. Chrome and Edge show that warning for the tabs permission.
- Your sign-ins, settings and claimed games stay in your browser. There's no server and no analytics.

## Privacy

The extension uses your existing browser sessions and never handles passwords. It has no analytics or tracking, and settings stay in your browser. A Legacy Games email, if you enter one, is sent only to Legacy Games. On uninstall, a feedback page on svitspindler.com opens with the extension version and browser in its address (on Chrome also the browser language and install date). Report a problem opens a GitHub issue form for diagnostics, and nothing is posted until you submit it: on Chrome they're filled into the form through its address, so GitHub receives them when it opens; on Firefox the popup copies them for you to paste.

## Compared to free-games-claimer

[vogler/free-games-claimer](https://github.com/vogler/free-games-claimer) is a command-line tool that runs with Node or Docker. Free Game Claimer runs in your browser, needs no server, and also supports Steam and IndieGala.

## Support

I maintain Free Game Claimer in my spare time. Sponsorships and donations help keep it free, and so do ratings on the [Chrome Web Store](https://chromewebstore.google.com/detail/free-game-claimer-for-ste/mndghaafpgiinfecbbbcppppiblmjepk?utm_source=epic-free-games-claim-readme) and [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/free-game-claime-steam-epic/?utm_source=epic-free-games-claim-readme).

If it's useful to you, a star here helps others find it.

[![Sponsor on GitHub](https://img.shields.io/badge/Sponsor-GitHub-ea4aaa?style=for-the-badge&logo=githubsponsors&logoColor=white)](https://github.com/sponsors/spin311?metadata_source=epic-free-games-claim-readme) [![Donate with PayPal](https://img.shields.io/badge/Donate-PayPal-0070ba?style=for-the-badge&logo=paypal&logoColor=white)](https://www.paypal.com/donate/?hosted_button_id=4WXEWMN3QGLGY)

<!-- sponsors:start: written daily from GitHub Sponsors and the marketing workspace's sponsor-extras.json.
     Edits between the markers are overwritten. -->

<h4 align="center">Sponsors</h4>

<p align="center">
  <a href="https://store.steampowered.com/app/3422100/Neon_Hyperdrive/?utm_source=github&amp;utm_medium=readme&amp;utm_campaign=sponsor&amp;utm_content=spin311"><img src="https://raw.githubusercontent.com/spin311/epic-free-games-claim/main/docs/readme/sponsors/neon-hyperdrive-banner.png" width="640" alt="Neon Hyperdrive"></a><br>
  <b>Neon Hyperdrive</b> · a game on Steam<br>
  <a href="https://store.steampowered.com/app/3422100/Neon_Hyperdrive/?utm_source=github&amp;utm_medium=readme&amp;utm_campaign=sponsor&amp;utm_content=spin311"><img src="https://img.shields.io/badge/Wishlist%20on%20Steam-1b2838?style=for-the-badge&amp;logo=steam&amp;logoColor=white" alt="Wishlist on Steam"></a>
</p>

<h4 align="center">Champions</h4>

<p align="center">
  <a href="https://github.com/Angelwolf97"><img src="https://raw.githubusercontent.com/spin311/epic-free-games-claim/main/docs/readme/sponsors/people/champion-Angelwolf97.svg" width="152" alt="Angelwolf97"></a>
</p>

<h4 align="center">Backers</h4>

<p align="center">
  <a href="https://github.com/ThudMackie"><img src="https://raw.githubusercontent.com/spin311/epic-free-games-claim/main/docs/readme/sponsors/people/backer-ThudMackie.svg" width="104" alt="ThudMackie"></a>
  <a href="https://github.com/Mryhc"><img src="https://raw.githubusercontent.com/spin311/epic-free-games-claim/main/docs/readme/sponsors/people/backer-Mryhc.svg" width="104" alt="Mryhc"></a>
  <a href="https://github.com/jpguz"><img src="https://raw.githubusercontent.com/spin311/epic-free-games-claim/main/docs/readme/sponsors/people/backer-jpguz.svg" width="104" alt="jpguz"></a>
  <a href="https://github.com/NorbertSandor"><img src="https://raw.githubusercontent.com/spin311/epic-free-games-claim/main/docs/readme/sponsors/people/backer-NorbertSandor.svg" width="104" alt="NorbertSandor"></a>
</p>

<h4 align="center">Past sponsors</h4>

<p align="center">
  <a href="https://github.com/Borsckor"><img src="https://raw.githubusercontent.com/spin311/epic-free-games-claim/main/docs/readme/sponsors/people/past-Borsckor.svg" width="120" alt="Borsckor"></a>
  <a href="https://github.com/taka0405"><img src="https://raw.githubusercontent.com/spin311/epic-free-games-claim/main/docs/readme/sponsors/people/past-taka0405.svg" width="120" alt="taka0405"></a>
</p>

<!-- sponsors:end -->

### Become a sponsor

My extensions are free, and they never show sponsors. Sponsors pay for the time it takes to keep them working. You are credited in the READMEs of all three.

| Tier | What you get |
|---|---|
| **Backer**<br>$5&nbsp;a&nbsp;month | Your picture and name under Backers |
| **Champion**<br>$15&nbsp;a&nbsp;month | A bigger picture under Champions, with a short message and a link to you, and a thank-you in every release's notes |
| **Sponsor**<br>$100&nbsp;a&nbsp;month | For an app, game, tool or company: your logo, one line and a link at the top of the list and in every release's notes and its Ko-fi post. At most three at a time |
| **Big thanks**<br>$50&nbsp;once | Your picture under Past sponsors for good, with a short message and a link. Also through [PayPal](https://www.paypal.com/donate/?hosted_button_id=4WXEWMN3QGLGY) |

**[Choose a tier on GitHub Sponsors](https://github.com/sponsors/spin311?metadata_source=epic-free-games-claim-readme)**

Send your message, link or logo through the [contact form](https://svitspindler.com/contact) or in the PayPal note. I read each one before adding it. For the Sponsor tier, ask first: I review every sponsor, and the tier lists what I don't accept.

## Development

Built with [WXT](https://wxt.dev/), React and TypeScript. One codebase produces the Chrome (MV3) and Firefox (MV2) builds. Requires Node.js 20 or newer.

```bash
git clone https://github.com/spin311/epic-free-games-claim.git
cd epic-free-games-claim/wxt-dev-wxt
npm install

npm run dev              # Chrome, hot reload
npm run dev:firefox      # Firefox, hot reload
npm run compile          # type check
npm test                 # unit tests (Vitest)
npm run build            # dist/chrome-mv3
npm run build:firefox    # dist/firefox-mv2
npm run zip              # store zip (zip:firefox for Firefox)
```

To load a build, open `chrome://extensions`, enable Developer mode and choose Load unpacked with `dist/chrome-mv3`. In Firefox, open `about:debugging`, select This Firefox and load `dist/firefox-mv2/manifest.json` as a temporary add-on.

## Contributing

Issues and pull requests are welcome. For a broken store, use Report a problem in the popup; it includes the details needed to fix it. If a comment on your issue tells you to run a command or download a fix, don't: Free Game Claimer never needs you to run anything in PowerShell, Terminal or the Run box, so that comment is a scam. Run `npm run compile` and `npm test` before opening a pull request. To add or update a translation, see [CONTRIBUTING.md](CONTRIBUTING.md#translations): a new language goes in once a native speaker has read it in the popup.

## License

[GPL-3.0](LICENSE)

The name "Free Game Claimer" and the icon are not part of that license. If you publish a changed version, give it your own name and icon and say that it is not the original.
