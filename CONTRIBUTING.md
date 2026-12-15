# Contributing

Issues and pull requests are welcome. If a store stopped working, use Report a problem in the popup: it fills in the details needed to fix it.

## Code

The extension is in `wxt-dev-wxt/`. Before you open a pull request, run `npm run compile` and `npm test` there. The Checks workflow runs both, plus the Chrome and Firefox builds, on every pull request.

## Translations

The extension's text is in `wxt-dev-wxt/public/_locales/<locale>/messages.json`, with English in `en/`. The folder name is the browser's code for the language, such as `pl`, `pt_BR` or `es_419` (see "Locales" in [Chrome's i18n documentation](https://developer.chrome.com/docs/extensions/reference/api/i18n)).

### Add a language

1. Copy `en/messages.json` to `<locale>/messages.json`.
2. Set `catalogLocale` to the folder name.
3. Translate each `message`. Its `description` says where the text appears and how long it can be. You can leave the descriptions out of your file.
4. Keep every `$NAME$` placeholder and its `placeholders` entry as they are in English. Write a dollar sign as `$$`.
5. Messages with a count come as `_one` and `_other`. If your language has more forms for whole numbers (Polish has `_few` for 2 to 4 and `_many` for 5 to 21), add those keys as well. `npm test` lists the keys it expects.
6. Use each store's own words for its buttons and pages (the descriptions say where), keep switch and button labels short, and don't use em dashes.
   Name game categories, such as Steam's tags, as a store in your language does: Steam's own name for the tag, or another store's name for the same category. If no store has one, keep the English name rather than translating it word for word.
7. Update the number in "Available in N languages" in `README.md`.
8. Run `npm ci` once, then `npm test`, in `wxt-dev-wxt/`.

### Update a translation

When a release adds or removes English messages, `npm test` fails for the other languages and names the keys each catalog is missing or no longer needs.

### Store screenshots (optional)

The Chrome Web Store can show the listing's screenshots in your language. To add their captions, run this from the repository's root:

```bash
node store-assets/tools/captions.mjs <locale>
```

It writes `store-assets/source/i18n/<locale>.json` with the English captions to translate, and adds the language to `store-assets/source/i18n/locales.json`. Each headline and subline has to fit on one line, so keep them short. `npm test` checks the file. You don't need to render the images: that happens before a release. To see them anyway, follow `store-assets/README.md`.
