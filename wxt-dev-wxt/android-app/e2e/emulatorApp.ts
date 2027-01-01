import { execFile, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { TestContext } from 'vitest';
import { type FakeStore, startStoreServer } from '@/release/offline/storeServer';
import type { ListedGame } from '../listing.ts';

// The app on an emulator, with its WebView sent to the stand-in stores of release/offline and the emulator offline, so
// no store is ever contacted. The app under test is a build of its own (`.e2e`): its data is cleared for every claim.
// ANDROID_RELEASE=1 tests the release build instead, which claims on Epic only and needs the signing key (android/README.md).
const IS_RELEASE = process.env.ANDROID_RELEASE === '1';
const PACKAGE = IS_RELEASE ? 'com.spin311.freegameclaimer' : 'com.spin311.freegameclaimer.e2e';
const ANDROID_DIR = resolve(import.meta.dirname, '../../../android');
const DEVICE_PORT = 8443;
const JOB_NAMESPACE = 'androidx.work.systemjobscheduler';
const FLAGS_FILE = '/data/local/tmp/webview-command-line';
const FLAGS = `_ --host-resolver-rules="MAP * 127.0.0.1:${DEVICE_PORT}" --ignore-certificate-errors`;
const POLL_MS = 700;

const run = promisify(execFile);
const sdk = process.env.ANDROID_HOME ?? join(homedir(), 'Library/Android/sdk');
const adbPath = existsSync(join(sdk, 'platform-tools/adb')) ? join(sdk, 'platform-tools/adb') : 'adb';

function emulatorSerial(): string {
  const devices = execFileSync(adbPath, ['devices'], { encoding: 'utf8' });
  // Emulators only: the tests switch the device to airplane mode and redirect its WebView.
  const running = [...devices.matchAll(/^(emulator-\d+)\tdevice$/gm)].map((match) => match[1]);
  const wanted = process.env.ANDROID_SERIAL;
  // Another project's emulator may be running too, so more than one needs a choice.
  if (!wanted && running.length > 1) throw new Error(`Several emulators are running (${running.join(', ')}): set ANDROID_SERIAL to one`);
  const serial = wanted ?? running[0];
  if (!serial || !running.includes(serial)) throw new Error(`${wanted ?? 'No emulator'} is not running: start one first (android/README.md)`);
  return serial;
}

let serial = '';
const adb = async (...args: string[]) => (await run(adbPath, ['-s', serial, ...args], { maxBuffer: 16 * 1024 * 1024 })).stdout;
const shell = (command: string) => adb('shell', command);
// run-as is for debug builds; an emulator without Google Play lets the shell become the app's user.
const asApp = (command: string) => (IS_RELEASE
  ? `cd /data/data/${PACKAGE} && su $(su 0 stat -c %u .) sh -c '${command}'`
  : `run-as ${PACKAGE} sh -c '${command}'`);

export async function installApp(): Promise<void> {
  serial = emulatorSerial();
  const build = IS_RELEASE ? [':app:assembleFullRelease'] : [':app:assembleFullDebug', '-PdebugIdSuffix=.e2e'];
  await run(join(ANDROID_DIR, 'gradlew'), ['-p', ANDROID_DIR, ...build, '-q'], { maxBuffer: 64 * 1024 * 1024 });
  const type = IS_RELEASE ? 'release' : 'debug';
  const abi = (await shell('getprop ro.product.cpu.abi')).trim();
  await adb('install', '-r', join(ANDROID_DIR, `app/build/outputs/apk/full/${type}/app-full-${abi}-${type}.apk`));
  await shell('cmd connectivity airplane-mode enable');
  await shell(`echo '${FLAGS}' > ${FLAGS_FILE}`);
}

export async function removeApp(): Promise<void> {
  if (!serial) return;
  await shell(`rm -f ${FLAGS_FILE}`);
  await shell('cmd connectivity airplane-mode disable');
  await adb('reverse', '--remove-all');
  await adb('uninstall', PACKAGE);
}

export interface AppState {
  claimed: string[];
  history: { game: { id: string } }[];
  unavailable: string[];
  signedIn: Record<string, boolean>;
  autoTried?: Record<string, number>;
  codes: { title: string; code: string }[];
}

export interface EmulatorApp {
  state(): Promise<AppState>;
  // The texts on the results screen, once the claims are over.
  results(timeoutMs?: number): Promise<string[]>;
  screenShows(text: string, timeoutMs?: number): Promise<void>;
  tap(text: string): Promise<void>;
  reloadPage(): Promise<void>;
  pressBack(): Promise<void>;
  pressHome(): Promise<void>;
  comeBack(): Promise<void>;
  backgroundClaimEnds(timeoutMs: number): Promise<void>;
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };
const attribute = (node: string, name: string) =>
  (new RegExp(` ${name}="([^"]*)"`).exec(node)?.[1] ?? '').replace(/&\w+;/g, (entity) => ENTITIES[entity] ?? entity);

async function screenNodes(): Promise<string[]> {
  // The dump fails while a page keeps moving; the caller asks again.
  const xml = await adb('exec-out', 'uiautomator', 'dump', '/dev/tty').catch(() => '');
  return xml.match(/<node [^>]*>/g) ?? [];
}

async function until<T>(what: string, read: () => Promise<T | null | false>, timeoutMs: number): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() >= deadline) {
      const texts = (await screenNodes()).map((node) => attribute(node, 'text')).filter(Boolean);
      throw new Error(`Timed out waiting for ${what}. On the screen: ${texts.join(' | ')}`);
    }
    await wait(POLL_MS);
  }
}

async function tap(text: string): Promise<void> {
  const node = await until(`"${text}" to tap`, async () => (await screenNodes()).find((candidate) => attribute(candidate, 'text') === text) ?? null, 30_000);
  const [left, top, right, bottom] = attribute(node, 'bounds').match(/\d+/g)!.map(Number);
  await shell(`input tap ${(left + right) / 2} ${(top + bottom) / 2}`);
}

// Only the page's own debugging connection can reload it from outside the app.
async function reloadPage(): Promise<void> {
  const pid = (await shell(`pidof ${PACKAGE}`)).trim();
  const port = (await adb('forward', 'tcp:0', `localabstract:webview_devtools_remote_${pid}`)).trim();
  try {
    const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json() as { webSocketDebuggerUrl: string }[];
    const socket = new WebSocket(pages[0].webSocketDebuggerUrl);
    await new Promise((open, fail) => {
      socket.addEventListener('open', open);
      socket.addEventListener('error', fail);
    });
    const answered = new Promise((done) => { socket.addEventListener('message', done); });
    socket.send(JSON.stringify({ id: 1, method: 'Page.reload' }));
    await answered;
    socket.close();
  } finally {
    await adb('forward', '--remove', `tcp:${port}`);
  }
}

function writeState(games: readonly ListedGame[], extra: object = {}): void {
  const lists = Object.fromEntries([...new Set(games.map((game) => game.platform))]
    .map((platform) => [platform, games.filter((game) => game.platform === platform)]));
  const state = JSON.stringify({ welcomeSeen: true, storesOff: [], lastCheckAt: Date.now(), notified: [], lists, ...extra });
  execFileSync(adbPath, ['-s', serial, 'shell', asApp('mkdir -p files && cat > files/state.json')], { input: state });
}

// As tapping the app's icon: opens it, or brings back what was on its screen.
const openApp = () => shell(`monkey -p ${PACKAGE} -c android.intent.category.LAUNCHER 1`);

const isClaimingInBackground = async () => (await shell('dumpsys display')).includes('"claim"');

const controls: EmulatorApp = {
  state: async () => JSON.parse(await shell(asApp('cat files/state.json'))) as AppState,
  results: (timeoutMs = 60_000) => until('the results', async () => {
    const texts = (await screenNodes()).map((node) => attribute(node, 'text')).filter(Boolean);
    return texts.includes('Results') && texts;
  }, timeoutMs),
  screenShows: async (text, timeoutMs = 60_000) => {
    await until(`"${text}"`, async () => (await screenNodes()).some((node) => attribute(node, 'text').includes(text)), timeoutMs);
  },
  tap,
  reloadPage,
  pressBack: async () => { await shell('input keyevent KEYCODE_BACK'); },
  pressHome: async () => { await shell('input keyevent KEYCODE_HOME'); },
  comeBack: async () => { await openApp(); },
  backgroundClaimEnds: async (timeoutMs) => {
    await until('the background claim to end', async () => !(await isClaimingInBackground()), timeoutMs);
  },
};

/** Claims these games from the app's list. The stores must be the only ones the pages need. */
export async function claimInApp(test: TestContext, stores: readonly FakeStore[], games: readonly ListedGame[], state: object = {}): Promise<EmulatorApp> {
  const app = await openWith(test, stores, games, state);
  await tap(games.length === 1 ? 'Claim' : 'Claim all');
  return app;
}

/** Opens the app set to claim whenever it is opened. */
export function claimOnOpen(test: TestContext, stores: readonly FakeStore[], games: readonly ListedGame[]): Promise<EmulatorApp> {
  return openWith(test, stores, games, { claimOnOpen: true, signedIn: Object.fromEntries(games.map((game) => [game.platform, true])) });
}

async function openWith(test: TestContext, stores: readonly FakeStore[], games: readonly ListedGame[], state: object = {}): Promise<EmulatorApp> {
  const server = await startStoreServer(stores);
  test.onTestFinished(async () => {
    await shell(`am force-stop ${PACKAGE}`);
    await server.close();
    if (server.unknownRequests.length > 0) throw new Error(`Requests the stand-ins don't know: ${server.unknownRequests.join(', ')}`);
  });
  await shell(`pm clear ${PACKAGE}`);
  await adb('reverse', `tcp:${DEVICE_PORT}`, `tcp:${server.port}`);
  writeState(games, state);
  await openApp();
  return controls;
}

// The daily check is a job too, and the first one the app makes.
async function findClaimJob(): Promise<string | null> {
  const jobs = [...(await shell('dumpsys jobscheduler')).matchAll(new RegExp(`JOB [^\\n]*u0a\\d+/(\\d+): [^\\n]*${PACKAGE}/`, 'g'))].map((match) => Number(match[1]));
  return new Set(jobs).size > 1 ? String(Math.max(...jobs)) : null;
}

/** Starts claiming these games as the daily job does, with the app closed. `ended` resolves once each was tried. */
export async function claimInBackground(test: TestContext, stores: readonly FakeStore[], games: readonly ListedGame[], skippedAsMature: readonly ListedGame[] = []): Promise<{ app: EmulatorApp; ended(): Promise<AppState> }> {
  const server = await startStoreServer(stores);
  test.onTestFinished(async () => {
    await shell(`am force-stop ${PACKAGE}`);
    await server.close();
    if (server.unknownRequests.length > 0) throw new Error(`Requests the stand-ins don't know: ${server.unknownRequests.join(', ')}`);
  });
  await shell(`pm clear ${PACKAGE}`);
  await adb('reverse', `tcp:${DEVICE_PORT}`, `tcp:${server.port}`);
  const listed = [...games, ...skippedAsMature];
  // With every game's details there, the app has nothing to ask Steam.
  const details = Object.fromEntries(listed.map((game) => [game.id, { mature: skippedAsMature.includes(game) }]));
  writeState(listed, { autoClaim: true, signedIn: Object.fromEntries(listed.map((game) => [game.platform, true])), skip: { mature: true }, details });
  await openApp();
  await until('the claim job', findClaimJob, 20_000);
  await shell('input keyevent KEYCODE_HOME');
  await until('the app to be gone', async () => {
    await shell(`am kill ${PACKAGE}`);
    return (await shell(`pidof ${PACKAGE} || true`)).trim() === '';
  }, 20_000);
  const read = async () => JSON.parse(await shell(asApp('cat files/state.json'))) as AppState;
  const wasTried = (state: Awaited<ReturnType<typeof read>>) =>
    games.every((game) => state.autoTried?.[game.id] || state.signedIn[game.platform] === false);
  // The emulator is offline, so the job never gets the network it waits for: started by hand. The first start can get
  // lost, as WorkManager schedules its jobs anew in a new process.
  await until('the claim to start', async () => {
    // It gets a new number then, and the start fails while it is off the list.
    const claimJob = await findClaimJob();
    if (claimJob) await shell(`cmd jobscheduler run -f -n ${JOB_NAMESPACE} ${PACKAGE} ${claimJob}`).catch(() => '');
    await wait(1_000);
    return await isClaimingInBackground() || wasTried(await read());
  }, 40_000);
  return {
    app: controls,
    ended: async () => {
      await until('the background claims', async () => wasTried(await read()) && !(await isClaimingInBackground()), 330_000);
      return read();
    },
  };
}
