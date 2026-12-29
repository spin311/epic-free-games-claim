# Safari (iPhone, iPad, Mac)

Not in the App Store yet. `npm run safari-app` (in `wxt-dev-wxt/`, needs Xcode) builds `dist/safari-mv3` and generates the Xcode
project around it in `dist/safari-app`. The project is never committed: change the extension, then generate it again.

What the Safari build does differently (`entrypoints/utils/safari.ts`, `isSafari()`; the other builds drop this code):

- Safari grants no site at install. `SiteAccessNotice` asks for Steam's and Epic's sites in one prompt, and
  `handleEpicSiteGranted` then lists Epic's games. `wxt.config.ts` declares Epic's page hosts for Safari only.
- No notifications, so no switch for them. No uninstall page.
- No Donate button or donation card: App Store rule 4.4 allows no marketing in an extension.
- `safariCatalog.ts`: Safari's `getMessage` loses values in some messages, so its catalogs carry `{1}` markers that `t` fills.
- On iPhone the popup fills the sheet's width (`phone` class, shared with Firefox for Android).

Checked 29 Dec 2026 on an iPhone 17 Pro simulator (iOS 26.5): the access prompt, the popup's texts and width, the game list and a
scheduled check, signed out; then signed in to Epic, the sign-in showing up in the popup, eight games already owned, and one Epic
order from a game's Claim button (Globulation 2, "In Library" on Epic afterwards).

Not checked: a claim by the schedule or "Claim now", Epic's captcha, claims in any other store, the first listing right after access is given on a new install, the optional stores'
prompts, a real device, iPad, and Safari on a Mac (that app only compiles).

Before the App Store: a paid Apple Developer account and signing, a way for Apple's reviewers to test, and the outside
contributors' agreement if the GPL-3.0 code is to go there. The generated app's own screen is still Apple's template.
