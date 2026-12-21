// A whole claim run with a build, in Google Chrome with a lasting test profile, against the live stores.
// Epic's bot checks catch a browser started with a debugging connection (sign-in loops on "security check",
// Cloudflare's "Just a moment..." on product pages), so Chrome starts as a user would start it and nothing drives
// it: you load the build, sign in and press "Claim now". The result is read from the extension's storage on disk.
// Usage, after `npm run build`: npm run live-claim -- [unpacked build] [max minutes]
// The capture build (`npm run build:capture`, then `npm run live-claim -- dist/chrome-mv3-capture`) also saves
// each checkout the order guard read; they are written to ~/.fgc-test/captures/<version>/ after the run.
// Exit code: 0 a claim confirmed and no problem left, 1 a problem or no run, 2 nothing was left to claim.
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { buildHash } from "./buildHash.mjs";
import { profileProcessPattern } from "./profileProcess.mjs";

const [buildArg = "dist/chrome-mv3", maxMinutes = "60"] = process.argv.slice(2);
const BUILD = resolve(buildArg);
const HOME = join(homedir(), ".fgc-test");
const PROFILE = process.env.FGC_TEST_PROFILE ?? join(HOME, "chrome-profile");
// One lasting path: the profile keeps the unpacked build loaded from it, and Chrome reads its files at start.
const LOADED = join(HOME, "build");
const TOOLS = join(HOME, "tools");
const POLL_MS = 5000;
const STORES = ["epic", "fab", "steam", "gog", "indieGala", "primeGaming"];
const IS_CAPTURE_BUILD = basename(BUILD).endsWith("-capture");

const log = (...a) => console.log(new Date().toTimeString().slice(0, 8), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function levelDb() {
    if (!existsSync(join(TOOLS, "node_modules", "classic-level"))) {
        log("installing classic-level into", TOOLS, "to read Chrome's extension storage");
        execFileSync("npm", ["install", "--prefix", TOOLS, "--no-audit", "--no-fund", "--silent", "classic-level@2"], { stdio: "inherit" });
    }
    return createRequire(join(TOOLS, "package.json"))("classic-level").ClassicLevel;
}

function chromeRunning() {
    try {
        execFileSync("pgrep", ["-f", "--", profileProcessPattern(PROFILE)], { stdio: "ignore" });
        return true;
    } catch {
        return false;
    }
}

function startChrome(urls) {
    const args = [`--user-data-dir=${PROFILE}`, "--no-first-run", "--no-default-browser-check", ...urls];
    if (process.platform === "darwin" && !process.env.CHROME) {
        execFileSync("open", ["-na", "Google Chrome", "--args", ...args]);
        return;
    }
    spawn(process.env.CHROME ?? "google-chrome", args, { detached: true, stdio: "ignore" }).unref();
}

// Chrome keeps the build's id with its path in Secure Preferences once it is loaded.
function loadedExtensionId() {
    try {
        const prefs = JSON.parse(readFileSync(join(PROFILE, "Default", "Secure Preferences"), "utf8"));
        const settings = prefs.extensions?.settings ?? {};
        return Object.keys(settings).find((id) => settings[id].path === LOADED) ?? null;
    } catch {
        return null;
    }
}

// Chrome keeps an extension's background script in the profile's service-worker cache and, while the version number
// stays the same, starts the cached one again after a browser restart: only Reload on the extension's card replaces
// it, and a run on the old one tests the old code (Dec 21 2026). The cache holds the script's bytes as they are.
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

// Chrome holds a lock on the database, so read a copy.
async function readStorage(ClassicLevel, id) {
    const copy = mkdtempSync(join(tmpdir(), "fgc-storage-"));
    try {
        cpSync(join(PROFILE, "Default", "Local Extension Settings", id), copy, { recursive: true });
        rmSync(join(copy, "LOCK"), { force: true });
        const db = new ClassicLevel(copy, { keyEncoding: "utf8", valueEncoding: "utf8" });
        const stored = {};
        for await (const [key, value] of db.iterator()) {
            try { stored[key] = JSON.parse(value); } catch { stored[key] = value; }
        }
        await db.close();
        return stored;
    } finally {
        rmSync(copy, { recursive: true, force: true });
    }
}

// A problem recorded since the watch began and not cleared by a later success, in either stage. A network
// error counts too, though the popup waits a day to show one.
function problemsSince(stored, since) {
    return STORES.flatMap((store) => [`${store}Health`, `${store}ClaimHealth`])
        .filter((key) => {
            const { lastError, lastOkAt } = stored[key] ?? {};
            return lastError && lastError.at >= since && !(lastOkAt && lastOkAt >= lastError.at);
        })
        .map((key) => `${key}: ${stored[key].lastError.problem} (${stored[key].lastError.detail})`);
}

// The capture build's checkouts from this run, numbered on from those already in the version's folder.
function writeCaptures(stored, since, version) {
    const captures = (stored.checkoutCaptures ?? []).filter((capture) => capture.at >= since);
    if (captures.length === 0) return;
    const folder = join(HOME, "captures", version);
    mkdirSync(folder, { recursive: true });
    let n = Math.max(0, ...readdirSync(folder).map((file) => Number.parseInt(file, 10)).filter(Number.isFinite));
    for (const capture of captures) {
        n += 1;
        // "free" or "held"; a capture saved by a build before 4.3.2 has its total's reading instead.
        const read = capture.read ?? capture.total ?? "null";
        const note = [capture.page, capture.frame && `frame ${capture.frame}`, capture.at]
            .filter(Boolean).join(", ").replace(/-{2,}/g, "-");
        writeFileSync(join(folder, `${n}-${read}.html`), `<!DOCTYPE html>\n<!-- ${note} -->\n${capture.html}\n`);
    }
    log(`${captures.length} checkout ${captures.length === 1 ? "capture" : "captures"} written to ${folder}`);
    log("A person checks each one for anything that names the account before copying it into the repo:");
    log("see wxt-dev-wxt/entrypoints/tests/fixtures/epic-checkout/README.md.");
}

if (!existsSync(join(BUILD, "manifest.json"))) throw new Error(`no build at ${BUILD}: run npm run build first`);
const hash = buildHash(BUILD);
// A Chrome already open on this build is watched as it is: closing it would cut short what the user is doing in it.
const isAttached = chromeRunning();
if (isAttached && (!existsSync(join(LOADED, "manifest.json")) || buildHash(LOADED) !== hash)) {
    log("Chrome is running with the test profile, not on this build. Quit it first, so it reads the new build when it starts.");
    process.exit(1);
}
const ClassicLevel = levelDb();
if (!isAttached) {
    rmSync(LOADED, { recursive: true, force: true });
    cpSync(BUILD, LOADED, { recursive: true });
}
const version = JSON.parse(readFileSync(join(LOADED, "manifest.json"), "utf8")).version;
const watchStart = new Date().toISOString();
if (!isAttached) startChrome(["chrome://extensions/", "https://store.epicgames.com/en-US/"]);

let id = loadedExtensionId();
log(`Chrome is ${isAttached ? "already open" : "open"} with the test profile and build ${version}, from ${LOADED}. In its window:`);
if (!id) log(`- chrome://extensions: turn on Developer mode, "Load unpacked", choose ${LOADED} (Cmd+Shift+G takes a path).`);
log("- Epic's tab: sign in to the Epic test account if it says Sign in, with \"Remember me\".");
log("- The extension's popup (puzzle icon): press \"Claim now\". Solve a captcha if one shows, as a user would.");
log(`Waiting up to ${maxMinutes} minutes for the run to end. Leave the window open.`);

const deadline = Date.now() + Number(maxMinutes) * 60_000;
let baseline = null;
let runLine = null;
let stored = {};
let lastStatus = "";
let isBackgroundCurrent = false;
let staleBackgroundReads = 0;
while (Date.now() < deadline) {
    await sleep(POLL_MS);
    id ??= loadedExtensionId();
    if (!id) continue;
    // Twice in a row: a build loaded a moment ago may not have reached the cache yet.
    if (!isBackgroundCurrent) {
        isBackgroundCurrent = runsLoadedBackground();
        if (isBackgroundCurrent && staleBackgroundReads >= 2) log("Chrome now runs this build's background.");
        if (!isBackgroundCurrent && ++staleBackgroundReads === 2) {
            log("Chrome still runs an older background of the extension. In chrome://extensions, press Reload on its card, then \"Claim now\".");
        }
    }
    stored = await readStorage(ClassicLevel, id).catch(() => stored);
    baseline ??= stored.counter ?? 0;
    const status = `claiming ${stored.isClaiming === true}, Epic signed in ${stored.epicLoggedIn}, claims ${(stored.counter ?? 0) - baseline}`;
    if (status !== lastStatus) { log(status); lastStatus = status; }
    // Only the run the user starts: a profile with Auto-claim on also runs when Chrome starts.
    runLine = (stored.activityLog ?? []).find((entry) => entry.at >= watchStart && entry.text.startsWith("run (Claim now"));
    if (runLine && stored.isClaiming !== true) break;
}

for (const entry of (stored.activityLog ?? []).filter((e) => e.at >= watchStart)) log("log:", entry.text.slice(0, 300));
writeCaptures(stored, watchStart, version);
const claims = (stored.counter ?? 0) - (baseline ?? 0);
const problems = problemsSince(stored, watchStart);
if (runLine && !isBackgroundCurrent) {
    log("FAIL: the run used an older background than this build's. Press Reload on the extension's card and claim again.");
    process.exitCode = 1;
} else if (IS_CAPTURE_BUILD) {
    // Its claim tabs stop before ordering, so a "changed" warning and no claims are what it should end with.
    log(runLine ? "Capture run done. Check the captures, then run the live claim with the build from npm run build." : `No run ended within ${maxMinutes} minutes.`);
    process.exitCode = runLine ? 0 : 1;
} else if (!runLine) { log(`FAIL: no run ended within ${maxMinutes} minutes`); process.exitCode = 1; }
else if (problems.length > 0) { log("FAIL:", problems.join("; ")); process.exitCode = 1; }
else if (claims === 0) { log("NOTHING CLAIMED: the account had every listed game. Claim with an account that lacks one."); process.exitCode = 2; }
else {
    log(`PASS: ${claims} claims confirmed, no problem left. You can close Chrome.`);
    log("Paste this line into the release pull request's description (the release gate checks it):");
    console.log(`live-claim: PASS ${version} build ${hash} (${claims} ${claims === 1 ? "claim" : "claims"})`);
}
