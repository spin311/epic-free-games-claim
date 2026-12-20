# Popup links open in a tab on Firefox for Android (4.4.0)

Short design, approved by the user on Dec 20 2026 ("proceed with recommended path for links").

## Why

On Firefox for Android the popup is a full-screen page, and a link with `target="_blank"` (Log in, a game's page,
Donate, How it works and the rest) loads inside that page instead of a tab. Users miss it, and the #383 reply said
the next version opens these links in a normal tab.

## Approaches

1. **One click listener in `popup/main.tsx`, Android only (picked).** It takes any click on an `a[target="_blank"]`
   with an http(s) address, opens it with `browser.tabs.create` and closes the popup. It covers the 12 such links in
   11 components and any added later.
2. A shared link component used by every component. Same result, more changes, and a new plain link brings the bug
   back.
3. `tabs.create` on every browser. Changes desktop, where these links already open in tabs.

## Rules

- Only where `isAndroid(navigator.userAgent)` is true, as the `android` class already is.
- A click another handler already took (`defaultPrevented`) is left alone, as are same-page links and other schemes.
- The popup closes only after the tab opened; if `tabs.create` fails, the error is logged and the popup stays.

## Verified

Dec 20 2026 on the Android 16 emulator, Firefox 162, the build loaded with `web-ext run -t firefox-android`:
"See all free games" and a game card's title (a tap inside the link) each opened a normal tab and closed the popup;
Back then went to Firefox's home, not to the popup.
