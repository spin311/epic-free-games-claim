// A whole scheduled claim run with a build, in Google Chrome with a lasting test profile, with nobody at the keyboard.
// Epic's bot checks catch a browser driven over a debugging connection, so nothing drives Chrome here either: the
// extension's own scheduled check runs at browser start. While Chrome is closed, this writes the stored state a test
// needs (a check that is due, attempts cleared, a recorded Epic sign-out), then starts Chrome in the background as a
// user would, reads the result from the extension's storage on disk and quits that Chrome.
// The profile must already be signed in to the stores and have the extension loaded unpacked from --loaded.
// Usage, after `npm run build`:
//   node release/unattendedClaim.mjs --profile ~/.fgc-test/chrome-profile-3 --loaded <folder the profile loads> \
//     [--build dist/chrome-mv3] [--version 4.4.0.1] [--seed seed.json] [--minutes 30] [--keep-open]
// Chrome keeps an unpacked build's old background across a restart, a new version number included: only a reload
// swaps it. So when the profile runs another background, Chrome first starts with a debugging port and only
// chrome://extensions open, reloads the extension there, and quits; no store page is open while the port is.
// --version writes another version into the copied manifest, so the reload is an update, as a store's would be.
// Exit code: 0 the run ended with no problem left, 1 a problem, a stale background or no run.
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildHash } from "./buildHash.mjs";
import { profileProcessPattern } from "./profileProcess.mjs";
import { logSince, problemsSince, runLineSince } from "./runReport.mjs";

const { values: args } = parseArgs({
    options: {
        profile: { type: "string" },
        loaded: { type: "string" },
        build: { type: "string", default: "dist/chrome-mv3" },
        version: { type: "string" },
        seed: { type: "string" },
        minutes: { type: "string", default: "30" },
        "keep-open": { type: "boolean", default: false },
    },
});
if (!args.profile || !args.loaded) throw new Error("--profile and --loaded are required");
const PROFILE = resolve(args.profile.replace(/^~/, homedir()));
const LOADED = resolve(args.loaded.replace(/^~/, homedir()));
const BUILD = resolve(args.build);
const TOOLS = join(homedir(), ".fgc-test", "tools");
const POLL_MS = 10_000;
const BACKGROUND_CHECK_MS = 120_000;

const log = (...a) => console.log(new Date().toTimeString().slice(0, 8), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function levelDb() {
    if (!existsSync(join(TOOLS, "node_modules", "classic-level"))) {
        execFileSync("npm", ["install", "--prefix", TOOLS, "--no-audit", "--no-fund", "--silent", "classic-level@2"], { stdio: "inherit" });
    }
    return createRequire(join(TOOLS, "package.json"))("classic-level").ClassicLevel;
}

function chromePids() {
    try {
        return execFileSync("pgrep", ["-f", "--", profileProcessPattern(PROFILE)], { encoding: "utf8" })
            .split("\n").filter(Boolean).map(Number);
    } catch {
        return [];
    }
}

// Chrome's extension ids: 32 letters from a to p.
const EXTENSION_ID = /^[a-p]{32}$/;

function extensionId() {
    const prefs = JSON.parse(readFileSync(join(PROFILE, "Default", "Secure Preferences"), "utf8"));
    const settings = prefs.extensions?.settings ?? {};
    return Object.keys(settings).find((id) => EXTENSION_ID.test(id) && settings[id].path === LOADED) ?? null;
}

function runsLoadedBackground() {
    const manifest = JSON.parse(readFileSync(join(LOADED, "manifest.json"), "utf8"));
    const script = readFileSync(join(LOADED, manifest.background?.service_worker ?? "background.js"));
    const cache = join(PROFILE, "Default", "Service Worker", "ScriptCache");
    try {
        return readdirSync(cache).some((file) => {
            const path = join(cache, file);
            return statSync(path).isFile() && readFileSync(path).includes(script);
        });
    } catch {
        return false;
    }
}

async function withStorage(ClassicLevel, id, use, { copy }) {
    const source = join(PROFILE, "Default", "Local Extension Settings", id);
    const folder = copy ? mkdtempSync(join(tmpdir(), "fgc-storage-")) : source;
    if (copy) {
        cpSync(source, folder, { recursive: true });
        rmSync(join(folder, "LOCK"), { force: true });
    }
    const db = new ClassicLevel(folder, { keyEncoding: "utf8", valueEncoding: "utf8" });
    try {
        return await use(db);
    } finally {
        await db.close();
        if (copy) rmSync(folder, { recursive: true, force: true });
    }
}

// Chrome holds a lock on the database while it runs, so read a copy.
const readStorage = (ClassicLevel, id) => withStorage(ClassicLevel, id, async (db) => {
    const stored = {};
    for await (const [key, value] of db.iterator()) {
        try { stored[key] = JSON.parse(value); } catch { stored[key] = value; }
    }
    return stored;
}, { copy: true });

// Only while Chrome is closed: a null value removes the key.
const seedStorage = (ClassicLevel, id, seed) => withStorage(ClassicLevel, id, (db) => db.batch(
    Object.entries(seed).map(([key, value]) => (value === null ? { type: "del", key } : { type: "put", key, value: JSON.stringify(value) })),
), { copy: false });

const DEBUG_PORT = 9339;

async function cdpEvaluate(url, expression) {
    const socket = new WebSocket(url);
    await new Promise((ok, fail) => { socket.onopen = ok; socket.onerror = fail; });
    const answer = new Promise((ok) => {
        socket.onmessage = (event) => {
            const message = JSON.parse(event.data);
            if (message.id === 1) ok(message.result?.result?.value ?? message.result?.exceptionDetails?.text ?? JSON.stringify(message));
        };
    });
    socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
    const value = await answer;
    socket.close();
    return value;
}

async function reloadExtension(ClassicLevel, id, previousActive) {
    // The old background's own start must not run a check meanwhile.
    await seedStorage(ClassicLevel, id, { active: false });
    spawn("open", ["-g", "-na", "Google Chrome", "--args", `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${DEBUG_PORT}`,
        "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: "ignore", detached: true }).unref();
    let page = null;
    for (let i = 0; i < 30 && !page; i++) {
        await sleep(1000);
        page = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/new?chrome://extensions/`, { method: "PUT" })
            .then((r) => r.json()).catch(() => null);
    }
    if (!page) throw new Error("Chrome's debugging port never answered");
    await sleep(2000);
    const result = await cdpEvaluate(page.webSocketDebuggerUrl, `new Promise((done) => chrome.developerPrivate.reload("${id}", { failQuietly: true }, () => done(chrome.runtime.lastError?.message ?? "reloaded")))`);
    for (let i = 0; i < 20 && !runsLoadedBackground(); i++) await sleep(1000);
    // The update's own start-up work (its log line, warnings set aside) finishes before Chrome quits.
    await sleep(5000);
    await quitChrome();
    await seedStorage(ClassicLevel, id, { active: previousActive ?? null });
    log(`reload: ${result}; background now ${runsLoadedBackground() ? "current" : "STILL OLD"}`);
}

async function quitChrome() {
    const [main] = chromePids();
    if (!main) return;
    process.kill(main, "SIGTERM");
    for (let i = 0; i < 30 && chromePids().length > 0; i++) await sleep(1000);
}

if (chromePids().length > 0) {
    log(`Chrome is running on ${PROFILE}. Quit it first: the stored state can only be written while it is closed.`);
    process.exit(1);
}
if (!existsSync(join(BUILD, "manifest.json"))) throw new Error(`no build at ${BUILD}: run npm run build first`);
const id = extensionId();
if (!id) throw new Error(`${PROFILE} has no extension loaded from ${LOADED}: load it unpacked once from there`);

rmSync(LOADED, { recursive: true, force: true });
cpSync(BUILD, LOADED, { recursive: true });
if (args.version) {
    const manifestPath = join(LOADED, "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, version: args.version }));
}
const version = JSON.parse(readFileSync(join(LOADED, "manifest.json"), "utf8")).version;

const ClassicLevel = levelDb();
const atStart = await readStorage(ClassicLevel, id);
if (!runsLoadedBackground()) await reloadExtension(ClassicLevel, id, atStart.active);
const seed = args.seed ? JSON.parse(readFileSync(resolve(args.seed), "utf8")) : {};
const before = await readStorage(ClassicLevel, id);
await seedStorage(ClassicLevel, id, seed);
log(`build ${buildHash(BUILD)} as ${version} in ${LOADED}; seeded ${Object.keys(seed).join(", ") || "nothing"}`);

const watchStart = new Date().toISOString();
spawn("open", ["-g", "-na", "Google Chrome", "--args", `--user-data-dir=${PROFILE}`, "--no-first-run", "--no-default-browser-check"],
    { stdio: "ignore", detached: true }).unref();
log(`Chrome started in the background on ${PROFILE}; waiting up to ${args.minutes} minutes for the scheduled run`);

const deadline = Date.now() + Number(args.minutes) * 60_000;
let stored = before;
let runLine = null;
let isBackgroundCurrent = false;
let lastStatus = "";
while (Date.now() < deadline) {
    await sleep(POLL_MS);
    isBackgroundCurrent ||= runsLoadedBackground();
    if (!isBackgroundCurrent && Date.now() - Date.parse(watchStart) > BACKGROUND_CHECK_MS) {
        log("FAIL: Chrome still runs an older background than this build's after 2 minutes.");
        break;
    }
    stored = await readStorage(ClassicLevel, id).catch(() => stored);
    const status = `claiming ${stored.isClaiming === true}, Epic signed in ${stored.epicLoggedIn}, claims ${(stored.counter ?? 0) - (before.counter ?? 0)}`;
    if (status !== lastStatus) { log(status); lastStatus = status; }
    runLine = runLineSince(stored, watchStart);
    if (runLine && stored.isClaiming !== true) break;
}

for (const text of logSince(stored, watchStart)) log("log:", text.slice(0, 400));
const claims = (stored.counter ?? 0) - (before.counter ?? 0);
const problems = problemsSince(stored, watchStart);
log(`Epic signed in: ${stored.epicLoggedIn}; Fab signed in: ${stored.fabLoggedIn}; claims: ${claims}`);
if (!args["keep-open"]) await quitChrome();
if (!isBackgroundCurrent) { log("FAIL: the run used an older background than this build's."); process.exitCode = 1; }
else if (!runLine) { log(`FAIL: no run ended within ${args.minutes} minutes`); process.exitCode = 1; }
else if (problems.length > 0) { log("FAIL:", problems.join("; ")); process.exitCode = 1; }
else log(`PASS: ${runLine.text.slice(0, 200)}`);
