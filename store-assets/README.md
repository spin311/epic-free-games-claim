# Store listing images

Ready to upload, all 24-bit RGB PNGs with no alpha (except the icon):

- `chrome/`: Chrome Web Store. Five 1280×800 screenshots, the 440×280 small promo tile
  and the 1400×560 marquee.
- `chrome/store-icon-128.png`: the dashboard's "Store icon", a copy of the extension's
  `wxt-dev-wxt/public/icon/128.png`. The store doesn't take it from the zip: upload it
  whenever the icon changes, or the listing keeps showing the old one.
- `chrome/<locale>/`: the same screenshots per language (zh_CN, zh_TW, pt_BR, es,
  es_419, fr, vi, pl, it, sl), with translated captions and the popup as Chrome shows it in that
  language. zh_CN, zh_TW and vi have no `3-prime`. See "Localized screenshots" below.
- `firefox/`: Firefox Add-ons. The same five screenshots with the popup as Firefox
  renders it (Add-ons has no promo tiles).

The README's images (`docs/readme/`) are copies of the marquee and screenshots 2 to 5.

## The template

Every screenshot is one step of what the extension does, in the same frame:

- a flat purple background (`--canvas` in `source/store.css`), one headline and one line
  on the left, no labels, arrows, badges or mock page content;
- the real popup on the right, captured from the built extension, at `UI_SCALE` (1.55):
  big enough to read in the store's gallery;
- a browser window only in the first image (where the popup comes from); the others
  show the popup alone, on the part the caption is about.

`source/layout.js` places a popup without a window like this: one up to 720 px tall is
centred whole; one a little taller (down to 0.8 of its size) is scaled to 720 px, so no
image has a sliver of gap; a taller one runs off the bottom with its header in view, if
the element its `data-focus` names (positions in `raw-ui/<browser>/rects.js`, from
`tools/views.mjs`) still fits above the bottom; if not, that element goes to the middle.
Translations change the height, so this is decided per render.

The promo tiles have the icon, the name and a few words; the marquee adds the popup in
its window. The icon in the tiles and the toolbar is the extension's own
(`wxt-dev-wxt/public/icon/128.png`). Captions use Mona Sans (SIL Open Font License,
`source/fonts/OFL.txt`).

## Making them

One command, from `wxt-dev-wxt/`:

```bash
npm run store-images              # everything: English (Chrome, Firefox, README, store icon) and every language
npm run store-images -- pl it     # only those languages (es_419 renders es)
npm run store-images -- en        # only the English set
```

It builds the extension, captures the popup in each view and renders the images
(`tools/make-images.mjs` runs the steps below). Once per machine:

- `npx playwright install chromium` (Playwright comes from `wxt-dev-wxt/node_modules`);
- `pip install pillow selenium` (Selenium Manager fetches geckodriver), and Firefox in
  /Applications, for the Firefox captures.

The committed images were made with Chrome for Testing 156; a newer or older Chromium
can shift anti-aliasing slightly. Look at every image before uploading.

The steps, if you need one on its own (from `wxt-dev-wxt/`, after `npm run build` and
`npm run build:firefox`):

```bash
node ../store-assets/tools/capture.mjs                       # Chrome captures -> raw-ui/chrome/
MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1 python3 ../store-assets/tools/capture_firefox.py   # -> raw-ui/firefox/
node ../store-assets/tools/render.mjs                        # -> chrome/ and firefox/
node ../store-assets/tools/capture.mjs --locale pt_BR        # -> raw-ui/chrome/pt_BR/
node ../store-assets/tools/render.mjs --locale pt_BR         # -> chrome/pt_BR/ (--locale all: every language)
```

- `tools/showcaseGames.mjs` is the games the popup shows: well-known titles that really
  were given away through the store each card names (GTA V, Death Stranding and
  Civilization VI on Epic; Fallout 3, Fallout: New Vegas and XCOM 2 as Prime Gaming GOG
  codes; Total War: SHOGUN 2 on Steam), with when, in comments. Their dates are
  illustrative. Keep it to games that were really free there.
  Epic's offers are dated from the capture day, so they show as current whenever the
  images are made.
- `tools/views.mjs` is the popup states the images show (storage for each, and the
  elements a screenshot can focus on), shared by both captures. A view whose part is
  below the popup's 600 px sets `scrollTo`, and the capture scrolls that element to the
  bottom of the popup, as the Prime view does for Prime Gaming's section.
- `tools/capture.mjs` (Chrome) and `tools/capture_firefox.py` (Firefox) load a copy of
  the build with no background (nothing is checked or claimed) and the optional hosts
  granted, seed storage for each view, and save the popup at 2x plus the positions of
  those elements (`raw-ui/<browser>/rects.js`).
- `tools/render.mjs` renders each `source/*.html` at its exact size, with Chrome's
  captures and then Firefox's (`?browser=firefox`), and saves it through
  `tools/finalize.py` (Pillow), which drops the alpha channel. A render fails if a
  caption leaves the image, is wider than its column, or runs into the window or popup.

## Localized screenshots

In the Chrome Web Store dashboard each language of the listing can have its own
screenshots. A user browsing in that language sees those first, then the global
(English) ones.

- `source/i18n/locales.json` lists the locales: the Chrome language each is captured
  in (`tag`), the screenshots it skips (`skip`: `screenshot-3-prime` for zh_CN, zh_TW
  and vi, where Prime Gaming isn't offered) and the locales copied from another one
  (`copies`: es_419 from es).
- `source/i18n/<locale>.json` holds the captions, keyed by page: `h` headline and `s`
  subline. English stays in the HTML. Use the words the popup uses in that language
  (`wxt-dev-wxt/public/_locales/<locale>/messages.json`), and have a native speaker
  check new text before upload.
- The popup is captured with Chrome itself running in that language, so it shows the
  translated catalogue and local date and hour formats (zh_TW's hour reads 下午6:00),
  not English text with a swapped catalogue. On macOS Chrome ignores `--lang`, so
  `tools/chrome-applelanguages.sh` starts it with `-AppleLanguages "(<tag>)"`; on Linux
  and Windows `capture.mjs` passes `--lang=<tag>` (and `LANGUAGE` on Linux). The
  capture stops if `chrome.i18n.getUILanguage()` reports another language. Only the
  macOS route has been run so far.
- A headline or subline may take up to three lines; past that it shrinks in 0.5 px
  steps (not below 44 px and 21 px; the render fails past that, so shorten the text).
- Chinese captions use PingFang SC/TC (Noto Sans SC/TC or Microsoft YaHei/JhengHei
  elsewhere) for the characters Mona Sans doesn't have. They break only at the
  zero-width spaces (U+200B) the captions put between phrases, so a word is never split
  across lines. Vietnamese uses Mona Sans' vietnamese subset.

To add a language, run `node store-assets/tools/captions.mjs <locale>` from the
repository's root (`--tag <Chrome language>` if it isn't the locale with a dash). It
writes `<locale>.json` with the English captions to translate and adds the locale to
`locales.json`. `npm test` in `wxt-dev-wxt/` checks every captions file against the
pages (`entrypoints/tests/storeCaptions.test.ts`), so a contributor's pull request
needs no rendering; `npm run store-images -- <locale>` makes its images before the release.

## Uploading

- **Chrome** (Developer Dashboard, the item's Store listing): the five screenshots, the
  small promo tile and the marquee from `chrome/`, the Store icon from
  `chrome/store-icon-128.png`, and each language's screenshots from `chrome/<locale>/`
  in that language's listing.
- **Firefox** (Add-ons Developer Hub, Edit product page, Images): the five screenshots
  from `firefox/`.
