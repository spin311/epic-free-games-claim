import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'vitest';
import { chromium, type BrowserContext, type Page } from 'playwright';
import { backgroundCrashes, builtManifest, CHROME_BUILD } from '../browsers';
import { type FakeStore, startStoreServer } from './storeServer';

const POLL_MS = 500;
// ALARM_NAME in entrypoints/utils/scheduling.ts.
const CHECK_ALARM = 'checkFreeGames';
const ALL_STORES_OFF = { epicCheck: false, steamCheck: false, gogCheck: false, indieGalaCheck: false, primeGamingCheck: false, metaCheck: false };

type StoreFlag = keyof typeof ALL_STORES_OFF;
export type Stored = Record<string, any>;

export interface OfflineChrome {
  context: BrowserContext;
  stored(): Promise<Stored>;
  store(values: Stored): Promise<unknown>;
  claimNow(): Promise<void>;
  // The extension's own check, by its alarm and due now.
  scheduledCheck(): Promise<void>;
  // The end of the run the last `claimNow` or `scheduledCheck` started.
  runEnd(timeoutMs?: number): Promise<Stored>;
  claims(): Promise<{ count: number; titles: string[] }>;
  tabClosed(urlPart: string): Promise<unknown>;
  storeTab(urlPart: string): Page | undefined;
  close(): Promise<void>;
}

// A test copy with every optional site granted: Chrome's permission prompt can't be answered here.
function grantedBuild(): string {
  builtManifest(CHROME_BUILD);
  const dir = mkdtempSync(join(tmpdir(), 'fgc-offline-build-'));
  cpSync(CHROME_BUILD, dir, { recursive: true });
  const file = join(dir, 'manifest.json');
  const { optional_host_permissions: optional = [], ...manifest } = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...manifest, host_permissions: [...(manifest.host_permissions ?? []), ...optional] }));
  return dir;
}

export async function waitUntil<T>(what: string, read: () => Promise<T> | T, timeoutMs = 60_000): Promise<NonNullable<T>> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value) return value as NonNullable<T>;
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
}

// The built extension in Chromium, with every address on the internet resolved to the stand-ins' server.
// Closing it fails the test on a request the stand-ins don't know and on an uncaught background error.
async function startOfflineChrome(stores: readonly FakeStore[], settings: Stored): Promise<OfflineChrome> {
  const build = grantedBuild();
  const server = await startStoreServer(stores);
  const cleanUp = async () => {
    await server.close();
    rmSync(build, { recursive: true, force: true });
  };
  let context: BrowserContext | undefined;
  try {
    context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      locale: 'en-US',
      args: [
        `--disable-extensions-except=${build}`,
        `--load-extension=${build}`,
        `--host-resolver-rules=MAP * 127.0.0.1:${server.port}`,
        '--no-proxy-server',
        '--ignore-certificate-errors',
      ],
    });
    return await controls(context, server.unknownRequests, settings, cleanUp);
  } catch (error) {
    await context?.close();
    await cleanUp();
    throw error;
  }
}

// Closes Chrome when the test ends, so a failure at closing fails the test too.
export async function openWith(
  test: TestContext, stores: FakeStore | readonly FakeStore[], flag: StoreFlag, settings: Stored = {},
): Promise<OfflineChrome> {
  const chrome = await startOfflineChrome([stores].flat(), { [flag]: true, ...settings });
  test.onTestFinished(() => chrome.close());
  return chrome;
}

async function controls(
  context: BrowserContext, unknownRequests: string[], settings: Stored, cleanUp: () => Promise<void>,
): Promise<OfflineChrome> {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 30_000 });
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${new URL(worker.url()).host}/popup.html`);
  const stored = () => popup.evaluate('chrome.storage.local.get()') as Promise<Stored>;
  await waitUntil('the install to finish', async () => (await stored()).firstClaimAt);
  const switches = { ...ALL_STORES_OFF, ...settings, welcomePending: false };
  await popup.evaluate(`chrome.storage.local.set(${JSON.stringify(switches)})`);

  // A run writes this line last. Counted, since a run can start and end between two looks at `isClaiming`.
  const finishedRuns = async () => ((await stored()).activityLog ?? [])
    .filter(({ text }: { text: string }) => text.startsWith('run (')).length;
  const storeTab = (urlPart: string) => context.pages().find((page) => page.url().includes(urlPart));
  let runsBefore = 0;

  return {
    context,
    stored,
    store: (values) => popup.evaluate(`chrome.storage.local.set(${JSON.stringify(values)})`),
    storeTab,
    async claimNow() {
      runsBefore = await finishedRuns();
      await popup.getByRole('button', { name: 'Claim now', exact: true }).first().click();
    },
    async scheduledCheck() {
      runsBefore = await finishedRuns();
      await popup.evaluate(`chrome.storage.local.set({ active: true, lastOpened: '2026-01-01T00:00:00.000Z' })
        .then(() => chrome.alarms.create('${CHECK_ALARM}', { when: Date.now() }))`);
    },
    async runEnd(timeoutMs = 60_000) {
      await waitUntil('the run to end', async () => await finishedRuns() > runsBefore, timeoutMs);
      return stored();
    },
    async claims() {
      const { counter = 0, claimHistory = [] } = await stored();
      return { count: counter, titles: claimHistory.map(({ title }: { title: string }) => title) };
    },
    tabClosed: (urlPart) => waitUntil(`the tab at ${urlPart} to close`, () => storeTab(urlPart) === undefined),
    async close() {
      let crashes: string[];
      try {
        crashes = backgroundCrashes((await stored()).activityLog);
      } finally {
        await context.close();
        await cleanUp();
      }
      if (unknownRequests.length > 0) throw new Error(`Requests the stand-ins don't know: ${[...new Set(unknownRequests)].join(', ')}`);
      if (crashes.length > 0) throw new Error(`The background crashed: ${crashes.join('; ')}`);
    },
  };
}
