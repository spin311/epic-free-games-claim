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

<!-- Cards follow the GitHub Sponsors tiers. Bigger tiers get a bigger picture and name, and can add a message and a link.
     $15 a month: own row above the $5 row. Picture 120px (s=240), name in <b>, cell width 200.
     $5 a month: this row. Picture 64px (s=128), name in <sub>, cell width 96. Name and picture only.
     $50 one time: under Past sponsors. Picture 96px (s=192), name in <b>, cell width 180.
     Message and link ($15 a month and $50 one time only): one short line in the sponsor's words, read before adding.
     Put it after the name's </a>: <br><sub>Their message</sub><br><sub><a href="https://example.com">example.com</a></sub>
     Every <td> gets valign="top" so the cards in a row line up. -->

These people keep my extensions free and maintained. Thank you! [Become a sponsor](https://github.com/sponsors/spin311?metadata_source=epic-free-games-claim-readme) to join them.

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

## Contributing

Pull requests and issues are welcome!  
Please follow conventional code styles and test new version before submitting pull request.

## License

GPL-3.0



