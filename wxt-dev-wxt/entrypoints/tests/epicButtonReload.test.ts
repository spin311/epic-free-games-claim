import { afterEach, expect, it, type Mock, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { ContentScriptContext } from 'wxt/utils/content-script-context';
import epic from '../epic.content';
import { markButtonReload, markClaimResume } from '@/entrypoints/utils/claimResume';

const GAME_PAGE = 'https://store.epicgames.com/p/some-game-1a2b3c?lang=en-US';
const RELOAD_MARK = 'freeGameClaimer.reloadForButton';
// Signed in, with the purchase box but no buy button in it.
const NO_BUY_BUTTON = '<egs-navigation isloggedin="true"></egs-navigation>' +
  '<section class="_sidebar_i0oc6_7"><button aria-label="Wishlist"></button></section>';
// "Get" that Epic completes at once: its buy button then says "In Library".
const GET_BUTTON = '<egs-navigation isloggedin="true"></egs-navigation>' +
  '<section class="_sidebar_i0oc6_7"><button type="button" class="_sidebarBuyButton_i0oc6_33"><span>Get</span></button></section>';

interface SentMessage {
  action: string;
  data?: { problem?: string; detailKey?: string; note?: string };
  afterMs: number;
}

let context: ContentScriptContext | null = null;

afterEach(() => {
  context?.abort();
  context = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  fakeBrowser.reset();
  sessionStorage.clear();
  delete window._myEpicContentScriptInjected;
  document.body.replaceChildren();
});

function completeOnClick() {
  const button = document.querySelector('button')!;
  button.addEventListener('click', () => { button.querySelector('span')!.textContent = 'In Library'; });
}

// A claim tab on GAME_PAGE: the background's message starts the claim unless the page resumes one itself.
// The mocked reload never unloads the page, as a reload that didn't happen.
async function openClaimTab(body: string, { preparePage = () => {}, reload = vi.fn() }: { preparePage?: () => void; reload?: Mock } = {}) {
  vi.useFakeTimers();
  const start = Date.now();
  vi.stubGlobal('location', Object.assign(new URL(GAME_PAGE), { reload }));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  document.body.innerHTML = body;
  preparePage();
  const sent: SentMessage[] = [];
  fakeBrowser.runtime.onMessage.addListener((message: Omit<SentMessage, 'afterMs'> & { target: string }) => {
    if (message.target === 'background') sent.push({ action: message.action, data: message.data, afterMs: Date.now() - start });
  });

  context = new ContentScriptContext('epic');
  await epic.main(context);
  await fakeBrowser.runtime.sendMessage({ target: 'content', action: 'claimGames' });
  const reported = () => sent.filter(({ action }) => action === 'reportHealth' || action === 'closeTab');
  return { reload, reported };
}

async function runClaimTab(body: string, options?: { preparePage?: () => void; reload?: Mock }) {
  const tab = await openClaimTab(body, options);
  await vi.runAllTimersAsync();
  return { reload: tab.reload, sent: tab.reported() };
}

it('reloads a page without a buy button once, reporting nothing and leaving the tab open', async () => {
  const { reload, reported } = await openClaimTab(NO_BUY_BUTTON);

  await vi.advanceTimersByTimeAsync(20_000);

  expect(reload).toHaveBeenCalledTimes(1);
  expect(reported()).toEqual([]);
  expect(sessionStorage.getItem(RELOAD_MARK)).not.toBeNull();
});

it('reports as before, saying so, when the reload never unloads the page', async () => {
  const { reload, reported } = await openClaimTab(NO_BUY_BUTTON);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(reported()).toEqual([]);

  await vi.runAllTimersAsync();

  const sent = reported();
  expect(reload).toHaveBeenCalledTimes(1);
  expect(sent.map(({ action }) => action)).toEqual(['reportHealth', 'closeTab']);
  expect(sent[0].data).toMatchObject({ problem: 'changed', detailKey: 'healthEpicGetButtonMissing' });
  expect(sent[0].data?.note).toMatch(/; purchase area: "Wishlist"; reload did not happen$/);
  expect(sent[0].afterMs).toBeGreaterThanOrEqual(45_000);
  expect(sessionStorage.getItem(RELOAD_MARK)).toBeNull();
});

it('reports as before, saying so, when the reload throws', async () => {
  const reload = vi.fn().mockImplementation(() => { throw new DOMException('Blocked', 'SecurityError'); });

  const { sent } = await runClaimTab(NO_BUY_BUTTON, { reload });

  expect(reload).toHaveBeenCalledTimes(1);
  expect(sent.map(({ action }) => action)).toEqual(['reportHealth', 'closeTab']);
  expect(sent[0].data?.note).toMatch(/; reload did not happen$/);
  expect(sent[0].afterMs).toBeLessThan(30_000);
  expect(sessionStorage.getItem(RELOAD_MARK)).toBeNull();
});

it('reports the reloaded page if it still has no buy button, after waiting as long as for a loading page', async () => {
  markButtonReload(sessionStorage, GAME_PAGE, Date.now());

  const { reload, sent } = await runClaimTab(NO_BUY_BUTTON);

  expect(reload).not.toHaveBeenCalled();
  expect(sent.map(({ action }) => action)).toEqual(['reportHealth', 'closeTab']);
  expect(sent[0].data).toMatchObject({ problem: 'changed', detailKey: 'healthEpicGetButtonMissing' });
  expect(sent[0].data?.note).toMatch(/; purchase area: "Wishlist"; after a reload$/);
  expect(sent[0].afterMs).toBeGreaterThanOrEqual(45_000);
});

// The button mark is used up by then, so a check between reloads would otherwise loop without a report.
it("reports instead of reloading a page that Cloudflare's check reloaded", async () => {
  markClaimResume(sessionStorage, GAME_PAGE, Date.now());

  const { reload, sent } = await runClaimTab(NO_BUY_BUTTON);

  expect(reload).not.toHaveBeenCalled();
  expect(sent.map(({ action }) => action)).toEqual(['reportHealth', 'closeTab']);
  expect(sent[0].data).toMatchObject({ problem: 'changed', detailKey: 'healthEpicGetButtonMissing' });
  expect(sent[0].data?.note).not.toContain('after a reload');
  expect(sessionStorage.getItem(RELOAD_MARK)).toBeNull();
});

it('reports as before when the page blocks storage, so no reload could resume the claim', async () => {
  vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => { throw new DOMException('Blocked', 'SecurityError'); });

  const { reload, sent } = await runClaimTab(NO_BUY_BUTTON);

  expect(reload).not.toHaveBeenCalled();
  expect(sent.map(({ action }) => action)).toEqual(['reportHealth', 'closeTab']);
  expect(sent[0].data?.note).not.toContain('after a reload');
  expect(sent[0].afterMs).toBeLessThan(45_000);
});

it("doesn't reload a page that shows another buy button label", async () => {
  const page = '<egs-navigation isloggedin="true"></egs-navigation>' +
    '<section class="_sidebar_i0oc6_7"><button class="_sidebarBuyButton_i0oc6_33"><span>Unavailable</span></button></section>';

  const { reload, sent } = await runClaimTab(page);

  expect(reload).not.toHaveBeenCalled();
  expect(sent[0].data).toMatchObject({ detailKey: 'healthEpicGetButtonMissing', note: 'buy button "Unavailable"' });
});

// For the live check: a claim the reload let through must be told apart from one that never needed it.
it('says in the note of a claim made on the reloaded page that it came after a reload', async () => {
  markButtonReload(sessionStorage, GAME_PAGE, Date.now());

  const { reload, sent } = await runClaimTab(GET_BUTTON, { preparePage: completeOnClick });

  expect(reload).not.toHaveBeenCalled();
  expect(sent[0].data?.problem).toBeUndefined();
  expect(sent[0].data?.note).toMatch(/^Get 0s > In Library \d+s; \d+s in all; labels: built-in; after a reload$/);
});

it("doesn't say so for a claim on a page that wasn't reloaded", async () => {
  const { sent } = await runClaimTab(GET_BUTTON, { preparePage: completeOnClick });

  expect(sent[0].data?.problem).toBeUndefined();
  expect(sent[0].data?.note).toMatch(/^Get 0s > In Library \d+s; \d+s in all; labels: built-in$/);
});
