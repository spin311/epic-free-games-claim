import { afterEach, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { ContentScriptContext } from 'wxt/utils/content-script-context';
import epic from '../epic.content';
import { markButtonReload } from '@/entrypoints/utils/claimResume';

const GAME_PAGE = 'https://store.epicgames.com/p/some-game-1a2b3c?lang=en-US';
const RELOAD_MARK = 'freeGameClaimer.reloadForButton';
// Signed in, with the purchase box but no buy button in it.
const NO_BUY_BUTTON = '<egs-navigation isloggedin="true"></egs-navigation>' +
  '<section class="_sidebar_i0oc6_7"><button aria-label="Wishlist"></button></section>';

interface SentMessage {
  action: string;
  data?: { problem?: string; detailKey?: string; note?: string };
  afterMs: number;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  fakeBrowser.reset();
  sessionStorage.clear();
  delete window._myEpicContentScriptInjected;
  document.body.replaceChildren();
});

// A claim tab on GAME_PAGE: the background's message starts the claim unless the page resumes one itself.
async function runClaimTab(body: string) {
  vi.useFakeTimers();
  const start = Date.now();
  const reload = vi.fn();
  vi.stubGlobal('location', Object.assign(new URL(GAME_PAGE), { reload }));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  document.body.innerHTML = body;
  const sent: SentMessage[] = [];
  fakeBrowser.runtime.onMessage.addListener((message: Omit<SentMessage, 'afterMs'> & { target: string }) => {
    if (message.target === 'background') sent.push({ action: message.action, data: message.data, afterMs: Date.now() - start });
  });

  const context = new ContentScriptContext('epic');
  await epic.main(context);
  await fakeBrowser.runtime.sendMessage({ target: 'content', action: 'claimGames' });
  await vi.runAllTimersAsync();
  context.abort();
  return { reload, sent: sent.filter(({ action }) => action === 'reportHealth' || action === 'closeTab') };
}

it('reloads a page without a buy button once, reporting nothing and leaving the tab open', async () => {
  const { reload, sent } = await runClaimTab(NO_BUY_BUTTON);

  expect(reload).toHaveBeenCalledTimes(1);
  expect(sent).toEqual([]);
  expect(sessionStorage.getItem(RELOAD_MARK)).not.toBeNull();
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
