// Epic's checkout as Firefox and Chrome show it while its stylesheet still loads. Firefox then lays nothing out,
// and innerText also returns the page's messages script, where Epic keeps "It's all yours". Unit tests have no layout.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startFirefox } from './browsers';

const STYLESHEET_DELAY_MS = 800;
const WATCH_MS = 2000;
const MESSAGES = `<script>window.i18n = {"all.yours":"It's all yours","thanks":"Thanks for your order"}</script>`;

const checkoutPage = (body: string) =>
  `<!doctype html><html><head><link rel="stylesheet" href="/slow.css"></head><body>${body}${MESSAGES}</body></html>`;
const PAGES: Record<string, string> = {
  '/': '<!doctype html><html><body><h1>Game</h1></body></html>',
  '/purchase/waiting': checkoutPage('<button>Add to library</button>'),
  '/purchase/ordered': checkoutPage("<h2>It's all yours</h2>"),
};

// Opens the checkout in a frame and returns each different answer, in order.
const WATCH = `async (path) => {
  const frame = document.createElement('iframe');
  frame.src = path;
  document.body.replaceChildren(frame);
  const answers = [];
  const until = performance.now() + ${WATCH_MS};
  while (performance.now() < until) {
    const checkout = frame.contentDocument;
    const answer = checkout?.body ? purchase.readEpicPurchaseDone(document, [checkout], 0, purchase.BUILT_IN_EPIC_LABELS) : null;
    if (answers.at(-1) !== answer) answers.push(answer);
    await new Promise((done) => setTimeout(done, 15));
  }
  return answers;
}`;

let server: Server;
let origin: string;
let script: string;

beforeAll(async () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const bundle = await build({
    stdin: {
      contents: `export { readEpicPurchaseDone } from '@/entrypoints/utils/epicPurchaseDone.ts';
        export { BUILT_IN_EPIC_LABELS } from '@/entrypoints/utils/epicLabels.ts';`,
      resolveDir: root,
    },
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'purchase',
    // The page has no extension API; nothing the check calls needs one.
    banner: { js: 'globalThis.browser ??= { runtime: { id: "test" }, storage: {} };' },
    alias: { '@': root },
    plugins: [{
      name: 'no-extension-storage',
      setup(bundler) {
        bundler.onResolve({ filter: /^#imports$/ }, () => ({ path: 'imports', namespace: 'stub' }));
        bundler.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const storage = {};' }));
      },
    }],
  });
  script = bundle.outputFiles[0].text;
  server = createServer((request, response) => {
    if (request.url === '/slow.css') {
      setTimeout(() => response.writeHead(200, { 'content-type': 'text/css', 'cache-control': 'no-store' }).end('body{color:#111}'), STYLESHEET_DELAY_MS);
      return;
    }
    const page = PAGES[request.url ?? ''];
    response.writeHead(page ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }).end(page ?? '');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise((done) => server.close(done)));

describe('a checkout whose stylesheet is still loading', () => {
  it('counts as ordered in Firefox only once the page shows it', async () => {
    const driver = await startFirefox();
    try {
      await driver.manage().setTimeouts({ script: 10_000 });
      await driver.get(`${origin}/`);
      const watch = (path: string) => driver.executeAsyncScript(
        `const done = arguments[1]; ${script}; (${WATCH})(arguments[0]).then(done, (e) => done(String(e)));`, path);
      expect(await watch('/purchase/waiting')).toEqual([null]);
      expect(await watch('/purchase/ordered')).toEqual([null, 'confirmed']);
    } finally {
      await driver.quit();
    }
  });

  it('counts as ordered in Chromium only once the page shows it', async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(`${origin}/`);
      await page.evaluate(`${script}; globalThis.watchPurchase = ${WATCH};`);
      const watch = (path: string) => page.evaluate(
        (target) => (globalThis as unknown as { watchPurchase: (path: string) => Promise<unknown> }).watchPurchase(target), path);
      expect(await watch('/purchase/waiting')).toEqual([null]);
      expect(await watch('/purchase/ordered')).toEqual([null, 'confirmed']);
    } finally {
      await browser.close();
    }
  });
});
