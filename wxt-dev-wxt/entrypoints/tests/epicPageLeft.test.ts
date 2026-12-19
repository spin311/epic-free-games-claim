import { afterEach, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { ContentScriptContext } from 'wxt/utils/content-script-context';
import epic from '../epic.content';

// A checkout that navigates the tab away ends the claim script. Only the background can see where the
// tab went, so the script hands it the steps instead of reporting the claim unfinished itself.
const GAME_PAGE = 'https://store.epicgames.com/p/some-game-1a2b3c?lang=en-US';
const GET_BUTTON = '<egs-navigation isloggedin="true"></egs-navigation>' +
  '<section class="_sidebar_i0oc6_7"><button type="button" class="_sidebarBuyButton_i0oc6_33"><span>Get</span></button></section>';
const PAGE_LEFT_AFTER_MS = 5_000;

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

it('hands the background the steps when the page is left after "Get"', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('location', Object.assign(new URL(GAME_PAGE), { reload: vi.fn() }));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  document.body.innerHTML = GET_BUTTON;
  document.querySelector('button')!.addEventListener('click', () => {
    setTimeout(() => window.dispatchEvent(new Event('pagehide')), PAGE_LEFT_AFTER_MS);
  });
  const sent: { action: string; data?: { problem?: string; note?: string }; at: number }[] = [];
  fakeBrowser.runtime.onMessage.addListener((message: { target: string; action: string; data?: { note?: string } }) => {
    if (message.target === 'background') sent.push({ action: message.action, data: message.data, at: Date.now() });
    return undefined;
  });

  context = new ContentScriptContext('epic');
  await epic.main(context);
  await fakeBrowser.runtime.sendMessage({ target: 'content', action: 'claimGames' });
  await vi.advanceTimersByTimeAsync(PAGE_LEFT_AFTER_MS + 5_000);

  const getAt = sent.find(({ action }) => action === 'epicCheckoutStarted')!.at;
  const reports = sent.filter(({ action }) => action === 'reportHealth' || action === 'epicClaimPageLeft');
  expect(reports.map(({ action }) => action)).toEqual(['epicClaimPageLeft']);
  expect(reports[0].at - getAt).toBeGreaterThanOrEqual(PAGE_LEFT_AFTER_MS);
  expect(reports[0].data?.note).toMatch(/^Get 0s > page left [56]s/);
});
