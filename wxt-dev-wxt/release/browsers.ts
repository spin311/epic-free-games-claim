// Starts the built extension in a real Chromium (Playwright) and Firefox (Selenium with geckodriver, which
// Selenium Manager downloads when it isn't installed), and reads what the release checks look at.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type BrowserContext, type Worker } from 'playwright';
import firefox from 'selenium-webdriver/firefox.js';

export const CHROME_BUILD = fileURLToPath(new URL('../dist/chrome-mv3', import.meta.url));
export const FIREFOX_BUILD = fileURLToPath(new URL('../dist/firefox-mv2', import.meta.url));
// Fixed, so the test can open its pages: Firefox gives each install a random one otherwise.
const FIREFOX_EXTENSION_UUID = '6d1e3c55-8f3b-4b8e-9a52-0c7d4e2f9b10';
export const POPUP_WIDTH = 360;

export function builtManifest(dir: string): Record<string, unknown> {
  const file = resolve(dir, 'manifest.json');
  if (!existsSync(file)) throw new Error(`No build in ${dir}: run npm run build and npm run build:firefox first`);
  return JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
}

// "error in background: …" is an uncaught error or unhandled rejection (watchErrors in background.ts).
export function backgroundCrashes(activityLog: unknown): string[] {
  const entries = Array.isArray(activityLog) ? (activityLog as { text?: unknown }[]) : [];
  return entries.map((entry) => String(entry.text)).filter((text) => text.startsWith('error in background'));
}

export async function startChrome(build: string = CHROME_BUILD): Promise<{ context: BrowserContext; worker: Worker; extensionId: string }> {
  const context = await chromium.launchPersistentContext('', {
    // The "chromium" channel is the full browser, whose headless mode runs extensions.
    channel: 'chromium',
    headless: true,
    locale: 'en-US',
    args: [`--disable-extensions-except=${build}`, `--load-extension=${build}`],
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 30_000 });
  return { context, worker, extensionId: new URL(worker.url()).host };
}

export async function startFirefox(): Promise<firefox.Driver> {
  const options = new firefox.Options()
    .addArguments('-headless')
    .setPreference('intl.locale.requested', 'en-US')
    .setPreference('browser.aboutwelcome.enabled', false)
    .setPreference('extensions.webextensions.uuids', JSON.stringify({ [firefoxAddonId()]: FIREFOX_EXTENSION_UUID }));
  // Lets the test open extension pages through the browser's own code (see openFirefoxExtensionPage).
  const service = new firefox.ServiceBuilder().addArguments('--allow-system-access');
  return firefox.Driver.createSession(options, service.build());
}

function firefoxAddonId(): string {
  const settings = builtManifest(FIREFOX_BUILD).browser_specific_settings as { gecko: { id: string } };
  return settings.gecko.id;
}

// Marionette refuses to navigate to moz-extension:// itself, so the browser's code opens the page in a tab.
export async function openFirefoxExtensionPage(driver: firefox.Driver, page: string): Promise<void> {
  const url = `moz-extension://${FIREFOX_EXTENSION_UUID}/${page}`;
  await driver.setContext(firefox.Context.CHROME);
  await driver.executeScript(
    'gBrowser.selectedTab = gBrowser.addTab(arguments[0], { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });',
    url,
  );
  await driver.setContext(firefox.Context.CONTENT);
  await driver.wait(async () => {
    for (const handle of await driver.getAllWindowHandles()) {
      await driver.switchTo().window(handle);
      if ((await driver.getCurrentUrl()).startsWith(url)) return true;
    }
    return false;
  }, 15_000, `${page} did not open`);
  await driver.wait(async () => (await driver.executeScript('return document.readyState')) === 'complete', 10_000);
}

export function firefoxStorage(driver: firefox.Driver, keys: string[] | null = null): Promise<Record<string, unknown>> {
  return driver.executeAsyncScript(
    'const done = arguments[arguments.length - 1]; browser.storage.local.get(arguments[0]).then(done, (e) => done({ storageError: String(e) }));',
    keys,
  );
}

export async function setFirefoxStorage(driver: firefox.Driver, values: Record<string, unknown>, remove: string[] = []): Promise<void> {
  await driver.executeAsyncScript(
    'const done = arguments[arguments.length - 1]; browser.storage.local.remove(arguments[1]).then(() => browser.storage.local.set(arguments[0])).then(done);',
    values,
    remove,
  );
}

// Uncaught errors from any of the extension's pages, its background page included, since `sinceMs`.
export async function firefoxExtensionErrors(driver: firefox.Driver, sinceMs: number): Promise<string[]> {
  await driver.setContext(firefox.Context.CHROME);
  try {
    return await driver.executeScript(`
      return Services.console.getMessageArray()
        .filter((m) => m instanceof Ci.nsIScriptError && !(m.flags & Ci.nsIScriptError.warningFlag))
        .filter((m) => m.timeStamp >= arguments[0] && (m.sourceName || '').startsWith('moz-extension://'))
        .map((m) => m.errorMessage + ' (' + m.sourceName.replace(/^moz-extension:\\/\\/[^/]+/, '') + ':' + m.lineNumber + ')');
    `, sinceMs);
  } finally {
    await driver.setContext(firefox.Context.CONTENT);
  }
}

// Waits until two reads a few seconds apart agree, so a write still going on doesn't count as a change.
export async function settledStorage(read: () => Promise<Record<string, unknown>>): Promise<Record<string, unknown>> {
  let last = JSON.stringify(await read());
  for (let attempt = 0; attempt < 10; attempt++) {
    await new Promise((done) => setTimeout(done, 3000));
    const next = JSON.stringify(await read());
    if (next === last) return JSON.parse(next) as Record<string, unknown>;
    last = next;
  }
  throw new Error('storage.local kept changing for 30 s');
}
