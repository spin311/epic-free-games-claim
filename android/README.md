# Free Game Claimer for Android

Lists the free games the browser extension finds, tells you once a day about new ones, and claims them the way you choose: in the background, when you open the app, or only when you tap Claim.

The app has no store code of its own. Its build bundles the extension's from `../wxt-dev-wxt`:

- the fetch and parse functions run in QuickJS for the daily check (`wxt-dev-wxt/android-app/listing.ts`)
- the built page scripts run unchanged in a WebView for a claim, behind a stand-in for the extension APIs (`wxt-dev-wxt/android-app/pageShim.ts`)

A fix to a store goes into the extension and reaches the app with its next build.

## Releases and the update notice

Once a day the app asks GitHub's API for this repo's tags that start with `android-v`, unless it was installed by Google Play or the user turned that off in Settings. A higher version than its own is shown in the app and in one notification, with a link to that tag's release. So a release needs the tag `android-v<versionName>`, and a higher `versionCode`.

## Donation card

After 10 games the app claimed, Free Games shows one card that asks for a donation. It follows the extension's rules (`sponsorPrompt.ts`): two weeks without an answer, then at least 120 days and 20 more games before the next one. An install from Google Play never shows it.

## Build

You need Node 22, JDK 21 and the Android SDK with platform 37.2.

```bash
(cd ../wxt-dev-wxt && npm ci)
./gradlew assembleFullDebug
```

Gradle builds the extension first, then `wxt-dev-wxt/android-app/buildAssets.mjs` writes the app's assets and the texts it shares with the extension to `app/build/extension`. Nothing generated is committed. The build fails when a page script uses an extension API the stand-in lacks.

Two flavors:

| Flavor | What it does |
|---|---|
| `full` | Lists, notifies, claims |
| `listing` | Lists and notifies. Has no claim screen, no store login and no WebView |

A release build of `full` claims only on the stores in `CLAIM_STORES` (`app/build.gradle.kts`). Add a store once a real claim on it has worked in the app. Debug builds claim on all five.

A release build is signed when `FGC_KEYSTORE` (the path of the key file) and `FGC_KEYSTORE_PASSWORD` are set, and unsigned otherwise. Every release needs the same key, or Android refuses the update.

## Test

| What | Command |
|---|---|
| Unit tests | `./gradlew testFullDebugUnitTest testListingDebugUnitTest` |
| Lint, missing translations included | `./gradlew lintFullRelease lintListingRelease` |
| The extension side | `npx vitest run android-app` in `wxt-dev-wxt` |
| Whole claims | `npm run android-claims` in `wxt-dev-wxt`, with an emulator running |

`android-claims` (`wxt-dev-wxt/android-app/e2e`) taps through real claims on an emulator. The pages come from the same local stand-ins as `npm run offline-claims`, and the emulator is in airplane mode meanwhile, so no store is contacted. The claims with the app closed run in the job Android would start. It installs its own copy of the app (`.e2e`) and removes it afterwards. With more than one emulator running, set `ANDROID_SERIAL` (such as `emulator-5554`) to pick one. It needs an emulator with a debuggable system image (Google APIs, not Google Play). Prime Gaming has no stand-in, so its claims aren't covered. With `ANDROID_RELEASE=1` it tests the release build, which has to be signed; run it with `-- -t Epic`, the only store that build claims on.

## Where things are

| Path in `app/src` | Holds |
|---|---|
| `main/.../data` | The saved state, one JSON file on the phone |
| `main/.../check` | The daily check and its notification |
| `main/.../ui` | The screens |
| `full/.../claim` | The claim queue, the WebView, store login |
| `listing/.../claim` | The empty counterpart |

`ClaimQueue` and `PageClaim` decide what happens during a claim and have no Android code in them. `StorePage` is the WebView.

## Texts

The app is in 10 languages, with Latin American Spanish for the shared texts. Texts the extension also has come from its catalogs (`wxt-dev-wxt/android-app/sharedStrings.mjs`). The rest are in `res/values*/strings.xml` and `strings_claim.xml`.
