# Free Game Claimer for Steam, Epic, GOG, IndieGala & Prime Gaming

![claimer-promo-img](/imgs/claimer-promo-img.png)

Automatically claim free games from Steam, the Epic Games Store, GOG, IndieGala, and Prime Gaming giveaways with a browser extension.  
This project helps users discover and claim free games with minimal effort.

## Download

- [Chrome Web Store](https://chromewebstore.google.com/detail/free-game-claimer-for-ste/mndghaafpgiinfecbbbcppppiblmjepk?utm_source=epic-free-games-claim-readme)
- [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/free-game-claime-steam-epic/?utm_source=epic-free-games-claim-readme)

## Features

- **Automatic Claiming:** Configurable frequency options - claim games every hour, 6 hours, 12 hours, daily, or only on browser start.
- **Claim now:** Instantly claim available free games with a button.
- **Platform Selection:** Enable/disable Steam, Epic Games, GOG, IndieGala, or Prime Gaming checks.
- **More free Epic games:** Besides Epic's weekly free games, also claim games a publisher has put on sale at 100% off (on by default) and Epic's weekly free mobile games, opt-in per platform: Android, and iPhone/iPad (EU only).
- **Games List:** View all currently available free games.
- **Counter:** Track the number of games claimed.
- **React UI:** Modern, responsive popup interface.

## Technologies

- TypeScript & JavaScript
- React 19
- WXT (Web Extension Toolkit)
- Browser APIs (storage, tabs, scripting, alarms)

## Getting Started

### Prerequisites

- Node.js (v18+ recommended)
- npm
- wxt CLI

### Installation

1. Clone the repository:

git clone https://github.com/spin311/epic-free-games-claim.git cd epic-free-games-claim/wxt-dev-wxt

2. Install dependencies:
   
`npm install`

3. Start development mode:

`npm run dev -- --browser=chrome` or `npm run dev -- --browser=firefox`

4. Build for production:

`npx wxt build --browser=chrome` or `npx wxt build -b firefox --mv3 ` 

### Load Extension

- Load the `dist` or zipped build into your browser's extensions page (e.g., Chrome or Firefox).

## Usage

- Open the extension popup.
- Configure your preferred platforms and claim frequency:
  - **On browser start:** Only checks when the browser is fully restarted
  - **Every hour:** Checks for new games every hour
  - **Every 6 hours:** Checks every 6 hours
  - **Every 12 hours:** Checks every 12 hours
  - **Once a day:** Checks once per day, at the hour you pick or any time (default)
- Turn **Auto-claim** off to pause the scheduled checks.
- Click "Claim now" to fetch and claim free games instantly.
- Switch to the "Free Games" tab to view all available free games.

## Support

Donations help me make tools like this for free in my spare time. Any amount helps! ❤️

Sponsor me on GitHub, or donate with PayPal or any credit card:

[![Sponsor on GitHub](https://img.shields.io/badge/Sponsor-GitHub-ea4aaa?style=for-the-badge&logo=githubsponsors&logoColor=white)](https://github.com/sponsors/spin311?metadata_source=epic-free-games-claim-readme)

[![Donate with PayPal button](https://www.paypalobjects.com/en_US/i/btn/btn_donateCC_LG.gif)](https://www.paypal.com/donate/?hosted_button_id=4WXEWMN3QGLGY)

### Sponsors

<!-- Cards follow the GitHub Sponsors tiers.
     Top row, $15 a month: picture 120px (s=240), name in <b>, cell width 200, optional message and link.
       The open-spot card stays last in this row.
     Second row, $5 a month: picture 64px (s=128), name in <sub>, cell width 96. Name and picture only.
     Past sponsors, $50 or more once (GitHub Sponsors or PayPal): picture 96px (s=192), name in <b>, cell width 180,
       optional message and link. A PayPal donor without a GitHub name gets a card without a picture.
     Messages and links come through svitspindler.com/contact or a PayPal note. One short line in the sponsor's words,
       read before adding. Put it after the name's </a>:
       <br><sub>Their message</sub><br><sub><a href="https://example.com">example.com</a></sub>
     Every <td> gets valign="top" so the cards in a row line up. -->

These people keep my extensions free and maintained. Thank you! [Become a sponsor](https://github.com/sponsors/spin311?metadata_source=epic-free-games-claim-readme) to join them.

<table>
  <tr>
    <td align="center" valign="top" width="200">
      <a href="https://github.com/sponsors/spin311?metadata_source=epic-free-games-claim-readme-spot"><img src=".github/assets/sponsor-spot.svg" width="120" height="120" alt="Open sponsor spot"><br><b>Your name here</b></a><br><sub>with your own message and link</sub>
    </td>
  </tr>
</table>

<table>
  <tr>
    <td align="center" valign="top" width="96">
      <a href="https://github.com/ThudMackie"><img src="https://avatars.githubusercontent.com/u/354200217?v=4&s=128" width="64" height="64" alt="ThudMackie"><br><sub>ThudMackie</sub></a>
    </td>
  </tr>
</table>

#### Past sponsors

<table>
  <tr>
    <td align="center" valign="top" width="180">
      <a href="https://github.com/Borsckor"><img src="https://avatars.githubusercontent.com/u/131564239?v=4&s=192" width="96" height="96" alt="Borsckor"><br><b>Borsckor</b></a>
    </td>
  </tr>
</table>

#### What sponsors get

Hundreds of people open these repos every week, so your card gets seen.

- **$5 a month:** your name and picture here and in the READMEs of my other two extensions.
- **$15 a month:** the top spot in all three READMEs. The biggest card, your name in bold, and your own message and link under it: your project, your channel, or just a hello.
- **$50 once**, with [GitHub Sponsors](https://github.com/sponsors/spin311?metadata_source=epic-free-games-claim-readme) or [PayPal](https://www.paypal.com/donate/?hosted_button_id=4WXEWMN3QGLGY): a big card under Past sponsors, with your own message and link. It stays there.

Send your message and link through the [contact form on my site](https://svitspindler.com/contact), or write them in the PayPal note. I read each one and add it by hand.

## Contributing

Pull requests and issues are welcome!  
Please follow conventional code styles and test new version before submitting pull request.

## License

GPL-3.0



