import { defineConfig } from 'wxt';
import { copyFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
// Relative imports: the config loads outside Vite, so the `@/` alias isn't set up yet.
import { withOptionalHostAccess } from './entrypoints/utils/optionalAccess.ts';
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
  // Firefox 140+ shows this at install. "none": FGC needs no data collected
  // for its operation. Two things do leave the browser, and the AMO reviewer
  // notes name them: a Legacy Games email the user typed, which goes only into
  // Legacy Games' own redeem form, and the version and browser in the uninstall
  // page's address. On Firefox the problem report copies its diagnostics to
  // the clipboard instead of putting them in the form's address
  // (utils/problemReport.ts).
  data_collection_permissions: {
    required: ['none'],
  },
};

export default defineConfig({
  outDir: "dist",
  modules: ['@wxt-dev/module-react'],
  // GPL-3.0 requires the license text to travel with every copy. The repo-root
  // LICENSE is the only one in git: the hooks below copy it into the extension
  // output, and briefly into this folder so the sources zip stores it as
  // LICENSE (a '../LICENSE' entry would climb out of the archive).
  zip: {
    includeSources: ['LICENSE'],
  },
  alias: {
    '@': '.',
  },
  // Vite 7.2+ drops license comments when it minifies; keep them inline (as
  // earlier builds did) so the bundles still carry React's MIT notices.
  vite: () => ({
    esbuild: { legalComments: 'inline' },
  }),
  manifest: {
    // Text lives in public/_locales/<locale>/messages.json (English is the
    // fallback); entrypoints/tests/localeParity.test.ts checks every locale,
    // including the name's 45-character limit on addons.mozilla.org.
    default_locale: 'en',
    name: '__MSG_extName__',
    description: '__MSG_extDescription__',
    permissions: ['storage', "tabs", "scripting", "alarms", "declarativeNetRequestWithHostAccess"],
    // Only the hosts 2.6.1 shipped with: Chrome disables an extension on update
    // until the user approves any new install-time host. Every other host is
    // optional, requested from the popup (see entrypoints/utils/optionalAccess.ts).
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
  },
  hooks: {
    'zip:sources:start': async (wxt) => {
      await copyFile(join(wxt.config.root, '..', 'LICENSE'), join(wxt.config.root, 'LICENSE'));
    },
    'zip:sources:done': async (wxt) => {
      await rm(join(wxt.config.root, 'LICENSE'), { force: true });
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
    },
  },
});
