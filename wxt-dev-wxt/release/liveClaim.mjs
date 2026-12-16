// A whole claim run with a build, in real Google Chrome with a lasting test profile, against the live stores.
// Epic's bot check flags an automated sign-in and store tabs DevTools is attached to, so this script never
// signs in and never attaches to a store tab: it drives only the extension's popup. Sign in by hand in the
// window it opens. Usage: npm run live-claim -- [unpacked build] [ui language] [max minutes]
// Exit code: 0 a claim confirmed and no claim warning, 1 a warning or failure, 2 nothing was left to claim.
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { resolve } from "node:path";

const [extArg = "dist/chrome-mv3", lang = "en", maxMinutes = "40"] = process.argv.slice(2);
const extDir = resolve(extArg);
const PROFILE = process.env.FGC_TEST_PROFILE ?? `${homedir()}/.fgc-test/chrome-profile`;
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const SIGN_IN_WAIT_MS = 30 * 60_000;
const STORES = ["epic", "steam", "gog", "indieGala", "primeGaming"]; // their health keys' prefixes

const chrome = spawn(CHROME, [
  `--user-data-dir=${PROFILE}`, "--remote-debugging-pipe", "--enable-unsafe-extension-debugging",
  "--no-first-run", "--no-default-browser-check", "about:blank", "-AppleLanguages", `(${lang})`,
], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
const [write, read] = [chrome.stdio[3], chrome.stdio[4]];
let id = 0, buf = "";
const pending = new Map();
read.on("data", (d) => {
  buf += d.toString();
  for (let i; (i = buf.indexOf("\0")) >= 0; buf = buf.slice(i + 1)) {
    const m = JSON.parse(buf.slice(0, i));
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  }
});
const send = (method, params = {}, sessionId) => new Promise((res) => {
  const m = { id: ++id, method, params, ...(sessionId ? { sessionId } : {}) };
  pending.set(m.id, res);
  write.write(JSON.stringify(m) + "\0");
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// A store tab is opened without attaching to it: the page can't tell DevTools is there.
const openDetached = async (url) => (await send("Target.createTarget", { url })).result.targetId;
const close = (targetId) => send("Target.closeTarget", { targetId });
const tabUrls = async () => (await send("Target.getTargets")).result.targetInfos.filter((t) => t.type === "page").map((t) => t.url);

let popup, extId;
async function attachPopup() {
  const infos = (await send("Target.getTargets")).result.targetInfos;
  const existing = infos.find((t) => t.type === "page" && t.url.startsWith(`chrome-extension://${extId}/popup.html`));
  const targetId = existing?.targetId ?? (await send("Target.createTarget", { url: `chrome-extension://${extId}/popup.html` })).result.targetId;
  popup = (await send("Target.attachToTarget", { targetId, flatten: true })).result.sessionId;
  await sleep(3000);
}
const evalPopup = async (expression, retry = true) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, popup);
  const problem = r.error?.message ?? r.result?.exceptionDetails?.exception?.description ?? r.result?.exceptionDetails?.text;
  if (problem && retry) {
    log("popup evaluation failed (" + problem.slice(0, 160) + "), reattaching");
    await attachPopup();
    return evalPopup(expression, false);
  }
  return r.result?.result?.value;
};
const stored = async (keys) => (await evalPopup(`chrome.storage.local.get(${JSON.stringify(keys)})`)) ?? {};

// Epic's session cookies, read from the browser, not from a page. The extension's own record can stay
// unset when Epic's header takes longer than its 5-second look.
async function epicSessionCookie() {
  const { cookies = [] } = (await send("Storage.getCookies")).result ?? {};
  return cookies.some((c) => c.domain.endsWith("epicgames.com") && c.name === "EPIC_SSO" && c.expires * 1000 > Date.now());
}

async function epicSignedIn() {
  if (await epicSessionCookie()) return true;
  const tab = await openDetached("https://store.epicgames.com/en-US/");
  for (let i = 0; i < 24; i++) {
    await sleep(2500);
    const { epicLoggedIn } = await stored(["epicLoggedIn"]);
    if (epicLoggedIn === true) break;
  }
  await close(tab);
  return (await stored(["epicLoggedIn"])).epicLoggedIn === true || (await epicSessionCookie());
}

try {
  for (let i = 0; i < 20 && !(await Promise.race([send("Browser.getVersion"), sleep(1500).then(() => null)])); i++);
  extId = (await send("Extensions.loadUnpacked", { path: extDir })).result?.id;
  if (!extId) throw new Error("the extension did not load");
  await attachPopup();
  log("extension", extId, "| popup lang:", await evalPopup("document.documentElement.lang"));

  if (!(await epicSignedIn())) {
    const login = await openDetached("https://www.epicgames.com/id/login?lang=en-US");
    log("Epic is signed out. Sign in to the Epic test account by hand in the Chrome window (tick \"Remember me\"). Waiting up to 30 minutes.");
    const until = Date.now() + SIGN_IN_WAIT_MS;
    while (Date.now() < until && (await tabUrls()).some((u) => u.includes("/id/login"))) await sleep(5000);
    await sleep(3000);
    if (!(await epicSignedIn())) throw new Error("Epic still signed out");
    await close(login).catch(() => {});
  }
  log("Epic signed in");

  await send("Page.reload", {}, popup);
  await sleep(4000);
  log("header:", await evalPopup("document.querySelector('.app-header')?.innerText.replace(/\\s+/g, ' ')"));
  log("games:", await evalPopup("[...document.querySelectorAll('.game-body')].map(c => c.innerText.replace(/\\s+/g, ' ').slice(0, 70)).join(' | ')"));
  const clickedAt = Date.now();
  log("Claim now:", await evalPopup("(() => { const b = document.querySelector('button.claim-now'); if (!b) return 'no button'; b.click(); return b.innerText; })()"));

  const started = Date.now(), deadline = started + Number(maxMinutes) * 60_000;
  let lastTabs = "";
  await sleep(10_000);
  while (Date.now() < deadline) {
    const tabs = (await tabUrls()).filter((u) => /epicgames|steampowered|gog\.com|indiegala|amazon/.test(u)).map((u) => u.replace(/\?.*/, "")).join(", ");
    if (tabs !== lastTabs) { log("store tabs:", tabs || "none"); lastTabs = tabs; }
    if ((await stored(["isClaiming"])).isClaiming !== true) break;
    await sleep(5000);
  }
  log("run ended after", Math.round((Date.now() - started) / 1000), "s");
  const s = await stored(null);
  // A problem recorded during the run and not cleared by a later success, in either stage. A network
  // error counts too, though the popup waits a day to show one.
  const problems = STORES.flatMap((store) => [`${store}Health`, `${store}ClaimHealth`])
    .filter((key) => {
      const { lastError, lastOkAt } = s[key] ?? {};
      return lastError && Date.parse(lastError.at) >= clickedAt && !(lastOkAt && lastOkAt >= lastError.at);
    })
    .map((key) => [key, s[key].lastError]);
  console.log(JSON.stringify({
    isClaiming: s.isClaiming, epicLoggedIn: s.epicLoggedIn, steamLoggedIn: s.steamLoggedIn,
    claimsConfirmed: s.counter ?? 0,
    problems: Object.fromEntries(problems),
    epicGames: (s.epicGames ?? []).map((g) => g.title),
    log: (s.activityLog ?? []).slice(-20).map((e) => `${(e.at ?? e.time ?? "").toString().slice(11, 19)} ${(e.text ?? e.message ?? JSON.stringify(e)).slice(0, 240)}`),
  }, null, 1));
  await send("Page.reload", {}, popup);
  await sleep(4000);
  log("header after:", await evalPopup("document.querySelector('.app-header')?.innerText.replace(/\\s+/g, ' ')"));
  if (s.isClaiming === true) { log("FAIL: the run did not end within", maxMinutes, "minutes"); process.exitCode = 1; }
  else if (problems.length > 0) { log("FAIL: the run recorded a problem:", problems.map(([k, e]) => `${k} ${e.problem}`).join(", ")); process.exitCode = 1; }
  else if (!(s.counter > 0)) { log("NOTHING CLAIMED: the account had every listed game; claim one it lacks to test the checkout"); process.exitCode = 2; }
  else log("PASS:", s.counter, "claims confirmed, no problem recorded");
} catch (e) {
  log("FAIL:", e.message);
  process.exitCode = 1;
}
await send("Browser.close");
await sleep(1500);
chrome.kill();
