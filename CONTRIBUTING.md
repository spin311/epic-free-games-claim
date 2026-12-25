# Contributing

Issues and pull requests are welcome. If a store stopped working, use Report a problem in the popup: it fills in the details needed to fix it.

Report a security problem privately, as described in [SECURITY.md](SECURITY.md). Everyone here follows the [code of conduct](CODE_OF_CONDUCT.md).

## Code

The extension is in `wxt-dev-wxt/`. Before you open a pull request, run `npm run compile` and `npm test` there. The Checks workflow runs both, plus the Chrome and Firefox builds, on every pull request.

## Translations

The extension's text is in `wxt-dev-wxt/public/_locales/<locale>/messages.json`, with English in `en/`. The folder name is the browser's code for the language, such as `pl`, `pt_BR` or `es_419` (see "Locales" in [Chrome's i18n documentation](https://developer.chrome.com/docs/extensions/reference/api/i18n)).

A language goes in once a native speaker has read every message in the popup. A translation tool is fine for a first draft, but say in the pull request that you used one and whether you are a native speaker. Before a language goes in, its text may also get a review posted in the pull request: please confirm or correct each point.

### Add a language

Before you start, comment on [#142](https://github.com/spin311/epic-free-games-claim/issues/142) with the language you're taking, so two people don't translate the same one.

1. Branch from the latest `main`. A release can add dozens of messages, and a catalog made from an older copy misses them. If your pull request is still open when a release comes out, rebase it on `main`: `npm test` then names the new keys.
2. Copy `en/messages.json` to `<locale>/messages.json` and set `catalogLocale` to the folder name.
3. Translate each `message`. Its `description` says where the text appears and how long it can be. You can leave the descriptions out of your file.
4. Keep every `$NAME$` placeholder and its `placeholders` entry as they are in English. Write a dollar sign as `$$`.
5. Messages with a count come as `_one` and `_other`. If your language has more forms for whole numbers (Polish has `_few` for 2 to 4 and `_many` for 5 to 21), add those keys as well. `npm test` lists the keys it expects.
6. From the repository's root, run `node store-assets/tools/captions.mjs <locale>`. It writes `store-assets/source/i18n/<locale>.json` with the store screenshots' captions to translate (each headline and subline stays on one line, so keep them short), and adds your language to `store-assets/source/i18n/locales.json`, which the popup check below needs.
7. Update the number in "Available in N languages" in `README.md`.

### Check it

1. In `wxt-dev-wxt/`, run `npm ci` once, then `npm test`. It fails on a missing or extra key, a changed placeholder, a missing plural form, an extension name over 45 characters, a description over 132, a badge word over 4 characters and an em dash.
2. See the popup in your language. Once, run `npx playwright install chromium`. Then, in `wxt-dev-wxt/`, run `npm run build` and `node ../store-assets/tools/capture.mjs --locale <locale>`. It starts Chrome in your language with sample games (nothing is checked or claimed) and saves the popup's views as images in `store-assets/raw-ui/chrome/<locale>/`. Attach them to your pull request.
3. In those images, look for text that is cut off, or that takes two lines where English takes one.
4. Read each message where it appears, with its placeholders filled in. A sentence with `$BUTTON$` or `$STORE$` must still read as a whole sentence with the button's label or a store's name in it.

### What to look out for

These come from reviews of earlier translations.

- Say what the English says, no more and no less. "The game is already in your library" is not "the key already exists". A short question under a "Try again" button must not read like another button.
- Use the words each store shows in your language: Epic's "Get" and "In Library", Steam's review scores and the name of its AI-generated content disclosure. Steam's tags and genres take Steam's own name in your language or another store's name for the same category, or the English one if no store has one, never a word-for-word translation.
- Redeeming a code and claiming a free game are often different verbs. Use the one the stores use for codes.
- Keep store and product names as they are: Steam, Epic Games, GOG, IndieGala, Prime Gaming, Amazon, Luna, Legacy Games, and game titles. If your language adds endings to names or gives them a gender, write the sentence so it works with every store `$STORE$` can stand for, for example "the store $STORE$".
- Translate the same English word the same way everywhere, and address the user the same way (formal or informal) in every message, as the browser does in your language.
- Keep it short. The popup is 360 px wide. The tightest places are a store's row in Settings (its name, the sign-in state and a warning share one line, so a warning has room for about 15 letters), the toolbar badge (4 characters), the tabs, and buttons that share a row.
- Write plain sentences, and no em dashes.

### Update a translation

When a release adds or removes English messages, `npm test` fails for the other languages and names the keys each catalog is missing or no longer needs. Translate the new ones as above and check them in the popup.

To fix a few messages in a language that's already in, comment on [#150](https://github.com/spin311/epic-free-games-claim/issues/150) or open a pull request that changes them.

### Store images

You don't need to render the store images: that happens before a release. To see them anyway, follow `store-assets/README.md`.
