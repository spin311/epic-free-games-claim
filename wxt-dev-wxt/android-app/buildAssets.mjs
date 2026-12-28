// Writes what the Android app takes from the extension: node android-app/buildAssets.mjs <output folder>
// Run `npm run build` first: the page scripts are the ones in dist/chrome-mv3, unchanged.
//   listing/  the daily check for QuickJS       claim/  the page scripts and their settings
//   res/      the texts the app shares with the extension
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { LANGUAGES, sharedStringsXml } from './sharedStrings.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(HERE);
const DIST = join(ROOT, 'dist/chrome-mv3');

async function bundle(entry, options = {}) {
  const { outputFiles } = await build({
    entryPoints: [join(HERE, entry)],
    bundle: true,
    write: false,
    minify: true,
    format: 'iife',
    target: 'es2022',
    legalComments: 'inline',
    alias: {
      '@': ROOT,
      '#imports': join(HERE, 'stubs/imports.ts'),
      react: join(HERE, 'stubs/react.ts'),
      'wxt/browser': join(HERE, 'stubs/browser.ts'),
    },
    ...options,
  });
  return outputFiles[0].text;
}

export async function listingScript() {
  const prelude = await readFile(join(HERE, 'prelude.js'), 'utf8');
  return `${prelude}\n${await bundle('listing.ts', { globalName: 'Listing' })}`;
}

async function importBundled(entry) {
  const code = await bundle(entry, { format: 'esm', platform: 'node' });
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

const API_VARIABLE = /([\w$]+)=globalThis\.browser\?\.runtime\?\.id\?globalThis\.browser:globalThis\.chrome/;

// Minified names repeat between scopes, so only what reads as an extension API counts as a use of one.
const API_NAMESPACES = new Set([
  'action', 'alarms', 'commands', 'contextMenus', 'cookies', 'declarativeNetRequest', 'downloads', 'extension', 'i18n', 'identity',
  'idle', 'management', 'notifications', 'offscreen', 'permissions', 'runtime', 'scripting', 'sidePanel', 'storage', 'tabs',
  'webNavigation', 'webRequest', 'windows',
]);

// Every extension API a built page script reaches, as "runtime.sendMessage".
export function usedApis(script) {
  const first = API_VARIABLE.exec(script)?.[1];
  if (!first) throw new Error("can't find where the script takes the extension APIs from");
  const escaped = (name) => name.replace(/[\\$]/g, '\\$&');
  const names = new Set([first]);
  for (const name of names) {
    for (const [, alias] of script.matchAll(new RegExp(`([\\w$]+)=${escaped(name)}(?![\\w$.?=(])`, 'g'))) names.add(alias);
  }
  const uses = [...names].flatMap((name) =>
    [...script.matchAll(new RegExp(`(?<![\\w$.])${escaped(name)}((?:\\??\\.[A-Za-z0-9]+)+)`, 'g'))].map(([, path]) => path.replace(/\?/g, '').slice(1)));
  return [...new Set(uses)].filter((path) => API_NAMESPACES.has(path.split('.')[0])).sort();
}

export function missingApis(script, offered) {
  return usedApis(script).filter((api) => !offered.includes(api));
}

const readCatalog = async (catalog) => JSON.parse(await readFile(join(DIST, '_locales', catalog, 'messages.json'), 'utf8'));

// Only the texts the page scripts name, without the translators' notes.
function pageMessages(catalog, scripts) {
  const used = Object.entries(catalog).filter(([key]) => scripts.some((script) => new RegExp(`["'\`]${key}["'\`]`).test(script)));
  return Object.fromEntries(used.map(([key, { message, placeholders }]) => [key, {
    message,
    ...(placeholders && { placeholders: Object.fromEntries(Object.entries(placeholders).map(([name, { content }]) => [name, { content }])) }),
  }]));
}

async function writeAll(folder, files) {
  await Promise.all(Object.entries(files).map(async ([path, text]) => {
    const file = join(folder, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  }));
}

export async function buildAssets(output) {
  const manifest = JSON.parse(await readFile(join(DIST, 'manifest.json'), 'utf8').catch(() => {
    throw new Error('No extension build in dist/chrome-mv3: run `npm run build` first');
  }));
  const [{ claimConfig }, { OFFERED_APIS }, shim, listing] = await Promise.all([
    importBundled('claimConfig.ts'), importBundled('pageShim.ts'), bundle('pageShim.ts', { globalName: 'FgcPage' }), listingScript(),
  ]);
  const config = { ...claimConfig(manifest.content_scripts), extensionVersion: manifest.version };
  const scripts = await Promise.all(config.stores.map(({ script }) => readFile(join(DIST, `content-scripts/${script}.js`), 'utf8')));

  config.stores.forEach(({ script }, index) => {
    const missing = missingApis(scripts[index], OFFERED_APIS);
    if (missing.length > 0) throw new Error(`${script}.js uses extension APIs the app doesn't offer (pageShim.ts): ${missing.join(', ')}`);
  });

  const catalogs = Object.fromEntries(await Promise.all(Object.keys(LANGUAGES).map(async (name) => [name, await readCatalog(name)])));
  // The app puts the phone's language in place of __FGC_MESSAGES__.
  const pages = Object.fromEntries(config.stores.map(({ script, matches }, index) => [
    `claim/assets/pages/${script}.js`,
    `(function(){\n${shim}\nFgcPage.startPage({matches:${JSON.stringify(matches)},messages:__FGC_MESSAGES__},function(globalThis){\n${scripts[index]}\n});\n})();\n`,
  ]));
  await rm(output, { recursive: true, force: true });
  await writeAll(output, {
    'listing/assets/listing.js': listing,
    'claim/assets/claim-config.json': JSON.stringify(config, null, 2),
    ...pages,
    ...Object.fromEntries(Object.entries(catalogs).map(([name, catalog]) =>
      [`claim/assets/messages/${name}.json`, JSON.stringify(pageMessages(catalog, scripts))])),
    ...Object.fromEntries(Object.entries(catalogs).map(([name, catalog]) =>
      [`res/${LANGUAGES[name]}/strings_shared.xml`, sharedStringsXml(catalog, name)])),
  });
  return config;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const output = process.argv[2];
  if (!output) throw new Error('Usage: node android-app/buildAssets.mjs <output folder>');
  await buildAssets(resolve(output));
}
