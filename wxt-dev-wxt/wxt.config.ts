import { defineConfig } from 'wxt';
import { copyFile, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
// Relative imports: the config loads outside Vite, so the `@/` alias isn't set up yet.
import { withOptionalHostAccess } from './entrypoints/utils/optionalAccess.ts';
import { toSafariCatalog } from './entrypoints/utils/safariCatalog.ts';
import { RUNTIME_CONTENT_SCRIPT_MATCHES } from './entrypoints/utils/runtimeContentScripts.ts';

// WXT's manifest type predates Mozilla's data_collection_permissions, so the
// gecko settings are typed here rather than checked against it.
interface GeckoSettings {
  id: string;
  strict_min_version: string;
  // Only 'none' for now: a data category added here must also be true of the code.
  data_collection_permissions: { required: Array<'none'> };
}

const GECKO_SETTINGS: GeckoSettings = {
  id: '{116f2aed-395e-42cd-8bf1-1b221519911d}',
  // declarativeNetRequestWithHostAccess (the Luna lookup's Origin rewrite)
  // needs Firefox 113.
  strict_min_version: '113.0',
  // Firefox 140+ shows this at install. What does leave the browser (a typed Legacy Games email,
  // into Legacy's own form; version and browser in the uninstall address) is in the AMO reviewer
  // notes, and on Firefox the problem report copies its diagnostics to the clipboard instead.
  data_collection_permissions: {
    required: ['none'],
  },
};

// Declared for Safari only: the popup asks for them there, and Safari grants no undeclared host.
const EPIC_PAGE_HOSTS = ['https://store.epicgames.com/*', 'https://www.epicgames.com/*'];

export default defineConfig({
  outDir: "dist",
  modules: ['@wxt-dev/module-react'],
  // GPL-3.0 requires the license text with every copy. The hooks below copy the repo-root LICENSE
  // into the output, and briefly here so the sources zip stores it as LICENSE, not '../LICENSE'.
  zip: {
    includeSources: ['LICENSE'],
  },
  alias: {
    '@': '.',
  },
  // Vite 7.2+ drops license comments when it minifies; keep them inline so the bundles still
  // carry React's MIT notices.
  vite: () => ({
    esbuild: { legalComments: 'inline' },
  }),
  manifest: ({ browser }) => ({
    // localeParity.test.ts checks every catalog, including the name's 45-character limit on
    // addons.mozilla.org.
    default_locale: 'en',
    name: '__MSG_extName__',
    description: '__MSG_extDescription__',
    permissions: ['storage', "tabs", "scripting", "alarms", "declarativeNetRequestWithHostAccess"],
    // Asked for when the user turns on NotifySwitch. Safari has no notifications API.
    ...(browser !== 'safari' && { optional_permissions: ['notifications'] }),
    // Never add one: Chrome disables an extension on update until the user approves a new
    // install-time host. Every other host is optional, requested from the popup.
    host_permissions: [
      'https://store.steampowered.com/*',
      "https://store-site-backend-static-ipv4.ak.epicgames.com/*"
    ],
    browser_specific_settings: {
      gecko: GECKO_SETTINGS,
      // Lists FGC for Firefox for Android on AMO. 120 is the first release with
      // general extension support there.
      gecko_android: { strict_min_version: '120.0' },
    },
  }),
  hooks: {
    'zip:sources:start': async (wxt) => {
      await copyFile(join(wxt.config.root, '..', 'LICENSE'), join(wxt.config.root, 'LICENSE'));
    },
    'zip:sources:done': async (wxt) => {
      await rm(join(wxt.config.root, 'LICENSE'), { force: true });
    },
    'build:publicAssets': async (wxt, files) => {
      if (wxt.config.browser !== 'safari') return;
      for (const [index, file] of files.entries()) {
        if (!('absoluteSrc' in file) || !file.relativeDest.endsWith('messages.json')) continue;
        files[index] = { relativeDest: file.relativeDest, contents: toSafariCatalog(await readFile(file.absoluteSrc, 'utf8')) };
      }
    },
    'build:done': async (wxt) => {
      // In the sources zip (where reviewers rebuild) LICENSE sits in the root;
      // in the repo it is one level up.
      const ownLicense = join(wxt.config.root, 'LICENSE');
      const license = existsSync(ownLicense) ? ownLicense : join(wxt.config.root, '..', 'LICENSE');
      await copyFile(license, join(wxt.config.outDir, 'LICENSE'));
    },
    // WXT adds every runtime content script's matches to host_permissions;
    // those and the optional groups' origins move to the optional list. The
    // hook's contract is to edit the manifest it's handed, hence the assign.
    'build:manifestGenerated': (wxt, manifest) => {
      Object.assign(manifest, withOptionalHostAccess(manifest, wxt.config.manifestVersion, RUNTIME_CONTENT_SCRIPT_MATCHES));
      if (wxt.config.browser === 'safari') {
        manifest.host_permissions = [...(manifest.host_permissions ?? []), ...EPIC_PAGE_HOSTS];
      }
    },
  },
});
