# Epic checkout pages

Real Epic checkout pages, saved by the capture build during a live claim. `entrypoints/tests/epicCheckoutFixtures.test.ts`
reads every `.html` file here and checks that `readOrder` gives the result its name says, also with noise added: a free
page reads free with its "Add to library" button, any other page not yet. With no pages here, the test is skipped.

Hand-typed checkouts in tests miss how Epic cuts its text: its server-rendered React writes each value in a sentence
as a text node of its own, between `<!-- -->` marks. 4.3.0 read every free checkout as unreadable because of that, and
its tests passed. These pages keep the marks.

## Capture

1. From `wxt-dev-wxt/`: `npm run build:capture`. It builds to `dist/chrome-mv3-capture`. Only this build saves
   checkouts: the production build has none of the code.
2. `npm run live-claim -- dist/chrome-mv3-capture`, and claim as RELEASING.md step 4 says. When the claim is about
   to click a free order's button, the build saves the checkout's page with the game's page, the checkout frame's
   path and the time (storage key `checkoutCaptures`), and stops without ordering. A checkout that never reads free
   before the deadline (another language, a reworded label) is saved too, as held. It keeps the last 10.
3. After the run, live-claim writes this run's pages to `~/.fgc-test/captures/<version>/<n>-<free|held>.html`,
   outside the repo. The comment at the top says the game's page, the frame's path and the time.

A pass with the capture build doesn't count for the release gate, which needs the build from `npm run build`.

## What the capture build already removes

- The contents of `<script>`, `<style>`, `<noscript>` and `<svg>`, and every inline `style` attribute.
- The query and fragment of every `href`, `src` and `action`.
- The display name in the account's avatar (`.purchase-avatar`), and that name anywhere else on the page: it becomes
  `PlayerName1234`, its initial `P`.
- Anything that looks like an e-mail address, in text and attributes: it becomes `user@example.com`.
- IPv4 addresses (Epic's security check shows the visitor's) become `192.0.2.1`, session ids (UUIDs) become zeros, and
  every hidden input's value (the purchase token) is emptied.
- IPv6 addresses become `2001:db8::1`.
- In the kept messages script, which also sets the checkout's page state: the account's id (`identityId`), the
  purchase token (`window.purchaseToken`) and Epic's payment and analytics client keys (`adyenClientKey`,
  `statsigClientKey`) become `removed`, and so does the `token` in Cloudflare's `data-cf-beacon` attribute.

## What the capture build keeps

- The inline script that sets Epic's messages (`window.i18n`, texts keyed like `add.to.library`), scrubbed like
  the page's text. Every other script stays empty. A later reader takes button labels in any language from it.
- `frame`: the checkout document's own path (`location.pathname`), saved next to `page`.

To use a capture as a fixture, copy the page to `<label>-free.html` (see Name below).

An empty `<!---->` marks where the live page had two text nodes side by side, which markup would merge. React's own
marks are `<!-- -->`, with a space.

## Check before copying

A person reads each page before it goes into the repo, which is public. Search it for the account's display name and
e-mail address, a real name, a postal address, payment details, and long random strings (tokens) in attributes
and hidden inputs. Replace anything you find with a placeholder. If a replacement changes what `readOrder` reads, say
so in the comment at the top.

## Name

`<label>-<expected>.html`, in lower case with dashes:

- `label` says where and what: the account's country, the currency, the game or kind of offer, for example
  `si-eur-weekly-free` or `si-eur-celeste`.
- `expected` is what `readOrder` should read: `free`, or `paid` or `unreadable` for a checkout it must not click. That
  is not always what it read: when they differ, the test fails until the reader is fixed.

Pages typed by hand start with `handmade-`. Only pages captured live go without it.
