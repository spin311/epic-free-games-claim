# Optional host access

File paths are relative to `wxt-dev-wxt/entrypoints/`, except `dist/` (`wxt-dev-wxt/dist/`).

`host_permissions` holds only the two hosts 2.6.1 shipped with (Steam,
Epic's API) — any new install-time host makes Chrome disable the extension on update until the
user approves it. Every other host is an optional group in `utils/optionalAccess.ts`
(`ACCESS_GROUP_ORIGINS`; `TOGGLE_ACCESS_GROUPS` maps each storage toggle to the groups it needs),
requested from the popup (`hooks/useOptionalAccess.ts`) when the user turns that toggle on — any
Prime Gaming toggle requests every Prime-related group in one prompt (`requestOrigins`). Amazon
geo-redirects `luna.amazon.com` to a country's Luna site (`LUNA_REGIONAL_HOSTS`: fr, de, co.uk, …);
each is a group of its own that no toggle needs. Epic's extras have a group each:
`epicSalesCheck` (default on) needs `epicStore` (`https://store.epicgames.com/*`, the `/graphql`
search) and `epicAndroidCheck` / `epicIosCheck` (one per platform, default off; only the platforms
switched on are fetched) need `epicMobile`
(`https://egs-platform-service.store.epicgames.com/*`). `epicAccountSelect` (default off) needs `epicSignIn`
(`https://www.epicgames.com/id/*`, for `epicSignIn.content.ts`). The AI skip rule (`skipAiDisclosed`) needs
`steamApi` (`https://api.steampowered.com/*`, Steam's GetItems; it sends no CORS header). **Chrome counts a static content-script
match as a granted host only while that origin is NOT also declared optional** (verified live,
Nov 30 2026: `permissions.contains` turned false once it was), so `epicStore` is declared optional
on MV2 only (`MV2_ONLY_GROUPS`): in Chrome epic.content.ts's match grants it, in Firefox the user
grants it from the popup. A toggle whose groups are already granted is switched on without a
request (requesting an undeclared origin throws in Chrome); a refused request shows
`accessRequestFailed` under the switch. A Prime check that is redirected to one without
access (`missingLunaRegionalHost`) has a background tab read where it lands (the `tabs` permission;
a fetch hides a redirect's target; at most once a day, `primeGamingRegionCheckedAt`), stores it as
`primeGamingRegionalHost`, and the popup asks for that one site ("Allow access"). A
feature is effective only when its flag is on **and** its groups are granted — background and
popup both apply that rule; never gate on the flag alone. The gog / indiegala / indiegalaWheel /
primegaming / microsoft / legacygames / epicSignIn content scripts are `registration: "runtime"` (options in
`utils/runtimeContentScripts.ts`); the background registers each while its group is granted
(`syncContentScripts`, on every start and on `permissions.onAdded`/`onRemoved`). A tab the background opened
that doesn't take its message within ~3 s is asked once more after its page loads again (`sendToLandedPage`),
with the runtime script for where it landed added by hand (`runtimeScriptForUrl`, `scripting.executeScript`;
`oncePerPageRun` makes a second copy do nothing): Luna moves a claims page from one country's site to another's
after it loads (#172). Prime Gaming's claims-page fallback that still gets no answer is only logged, never
recorded as "changed". A
`build:manifestGenerated` hook strips the optional origins and runtime matches from
`host_permissions` and declares them as `optional_host_permissions` (MV3) or
`optional_permissions` (MV2/Firefox). New hosts go in a group, not `host_permissions`; check
`dist/chrome-mv3/manifest.json` after a build.
