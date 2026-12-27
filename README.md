# Free Game Claimer

![Free Game Claimer claims free games from Epic Games, Steam, GOG, Prime Gaming and IndieGala](docs/readme/banner.png)

A browser extension that claims free games from the Epic Games Store, Steam, GOG, IndieGala and Prime Gaming. It checks the stores on a schedule and adds new free games to the accounts you are signed in to.

[Chrome Web Store](https://chromewebstore.google.com/detail/free-game-claimer-for-ste/mndghaafpgiinfecbbbcppppiblmjepk?utm_source=epic-free-games-claim-readme) · [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/free-game-claime-steam-epic/?utm_source=epic-free-games-claim-readme)

See what's free right now on Epic Games, Steam, GOG and other stores: [svitspindler.com/free-games](https://svitspindler.com/free-games). No extension needed.

On a phone? On Android it runs in Firefox for Android: install it from the same Firefox Add-ons page (version 4.2.0 and later). There's no version for Chrome on Android or for iPhone.

## Features

- Checks on browser start, every 1, 6 or 12 hours, or every day at a set hour, and when a new free Epic game comes out. Claim now runs a check immediately.
- Epic Games Store: weekly free games, 100%-off sales, and free mobile games for Android and iOS (iOS in the EU only).
- Fab: the limited-time free assets on Epic's asset store, off by default. It accepts Fab's license agreement for your account if you haven't yet.
- Steam: free-to-keep games, with an optional minimum review score.
- GOG: giveaways.
- IndieGala: freebies and the daily Wheel of Fortune. Steam keys won on the wheel are activated automatically.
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
2. Open the popup and choose your stores and schedule. Steam and Epic Games are on by default. GOG, IndieGala, Prime Gaming and Fab ask for access to their site when you turn them on.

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

[![Sponsor on GitHub](https://img.shields.io/badge/Sponsor-GitHub-ea4aaa?style=for-the-badge&logo=githubsponsors&logoColor=white)](https://github.com/sponsors/spin311?metadata_source=epic-free-games-claim-readme)

[![Donate with PayPal button](https://www.paypalobjects.com/en_US/i/btn/btn_donateCC_LG.gif)](https://www.paypal.com/donate/?hosted_button_id=4WXEWMN3QGLGY)

### Sponsors

<!-- sponsors:start: written daily from GitHub Sponsors and the marketing workspace's sponsor-extras.json.
     Edits between the markers are overwritten. -->

Thank you to everyone who sponsors these extensions. [Become a sponsor](https://github.com/sponsors/spin311?metadata_source=epic-free-games-claim-readme).

<table>
  <tr>
    <td align="center" valign="top" width="240">
      <sub>Sponsor</sub><br>
      <a href="https://store.steampowered.com/app/3422100/Neon_Hyperdrive/?utm_source=github&amp;utm_medium=readme&amp;utm_campaign=sponsor&amp;utm_content=spin311"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/spin311/epic-free-games-claim/main/docs/readme/sponsors/neon-hyperdrive-dark.png"><img src="https://raw.githubusercontent.com/spin311/epic-free-games-claim/main/docs/readme/sponsors/neon-hyperdrive.png" height="64" alt="Neon Hyperdrive"></picture><br><b>Neon Hyperdrive</b></a>
      <br><sub>An action game where every level is a playable music video. Wishlist it on Steam.</sub>
    </td>
  </tr>
</table>

<table>
  <tr>
    <td align="center" valign="top" width="200">
      <a href="https://github.com/Angelwolf97"><img src="https://avatars.githubusercontent.com/u/30162017?v=4&s=240" width="120" height="120" alt="Angelwolf97"><br><b>Angelwolf97</b></a>
    </td>
  </tr>
</table>

<table>
  <tr>
    <td align="center" valign="top" width="96">
      <a href="https://github.com/ThudMackie"><img src="https://avatars.githubusercontent.com/u/354200217?v=4&s=128" width="64" height="64" alt="ThudMackie"><br><sub>ThudMackie</sub></a>
    </td>
    <td align="center" valign="top" width="96">
      <a href="https://github.com/Mryhc"><img src="https://avatars.githubusercontent.com/u/68847845?v=4&s=128" width="64" height="64" alt="Mryhc"><br><sub>Mryhc</sub></a>
    </td>
    <td align="center" valign="top" width="96">
      <a href="https://github.com/jpguz"><img src="https://avatars.githubusercontent.com/u/523759?v=4&s=128" width="64" height="64" alt="jpguz"><br><sub>jpguz</sub></a>
    </td>
  </tr>
</table>

#### Past sponsors

<table>
  <tr>
    <td align="center" valign="top" width="180">
      <a href="https://github.com/Borsckor"><img src="https://avatars.githubusercontent.com/u/131564239?v=4&s=192" width="96" height="96" alt="Borsckor"><br><b>Borsckor</b></a>
    </td>
    <td align="center" valign="top" width="180">
      <a href="https://github.com/taka0405"><img src="https://avatars.githubusercontent.com/u/54236769?v=4&s=192" width="96" height="96" alt="taka0405"><br><b>taka0405</b></a>
    </td>
  </tr>
</table>

<!-- sponsors:end -->

#### What sponsors get

- $5 a month (Backer): your name and avatar in this list, in all three extension READMEs.
- $15 a month (Champion): the biggest personal card in this section (your avatar, your name in bold, a short message and a link to you) and your name in the thank-you line of every release's notes.
- $100 a month (Sponsor), for an app, game, tool or company: your logo, one line and one link at the top of this section, marked "Sponsor", and the same line in every release's notes and its Ko-fi post. Also a card on my [free games page](https://svitspindler.com/free-games). At most three at a time. I review each one first; the tier lists what I don't accept.
- $50 once, through [GitHub Sponsors](https://github.com/sponsors/spin311?metadata_source=epic-free-games-claim-readme) or [PayPal](https://www.paypal.com/donate/?hosted_button_id=4WXEWMN3QGLGY): a card under Past sponsors, with a short message and a link.

Send your message and link, or your logo for the Sponsor tier, through the [contact form](https://svitspindler.com/contact) or in the PayPal note. I review each one before adding it.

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
