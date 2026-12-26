import { afterEach, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { ContentScriptContext } from 'wxt/utils/content-script-context';
import epic from '../epic.content';
import primeGaming from '../primegaming.content';

// Chrome lists every console.warn and console.error on the extension's Errors page, so a store
// answering as designed (signed out, not sold here, no Prime) must log neither.
const GAME_PAGE = 'https://store.epicgames.com/p/some-game-1a2b3c?lang=en-US';
const REGION_MESSAGE = 'This content is currently unavailable in your platform or region.';
const buyButton = (label: string) =>
  `<section class="_sidebar_i0oc6_7"><button type="button" class="_sidebarBuyButton_i0oc6_33"><span>${label}</span></button></section>`;
const header = (isLoggedIn: boolean) => `<egs-navigation isloggedin="${isLoggedIn}"></egs-navigation>`;
const regionGate =
  `<div class="_takeover_1q1t6_27"><section data-testid="content-gate" role="dialog" aria-label="${REGION_MESSAGE}">` +
  `<h2>${REGION_MESSAGE}</h2><a href="/">Back to Store</a></section></div>`;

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
  delete (window as { _myPrimeGamingContentScriptInjected?: boolean })._myPrimeGamingContentScriptInjected;
  document.body.replaceChildren();
});

function spyOnConsole() {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
  return {
    warn: vi.spyOn(console, 'warn').mockImplementation(() => {}),
    error: vi.spyOn(console, 'error').mockImplementation(() => {}),
  };
}

async function runEpicClaimTab(body: string) {
  vi.useFakeTimers();
  vi.stubGlobal('location', Object.assign(new URL(GAME_PAGE), { reload: vi.fn() }));
  const logs = spyOnConsole();
  document.body.innerHTML = body;
  const sent: string[] = [];
  fakeBrowser.runtime.onMessage.addListener((message: { target: string; action: string }) => {
    if (message.target === 'background') sent.push(message.action);
  });
  context = new ContentScriptContext('epic');
  await epic.main(context);
  await fakeBrowser.runtime.sendMessage({ target: 'content', action: 'claimGames' });
  await vi.runAllTimersAsync();
  return { ...logs, sent };
}

async function runPrimeClaimsPage(body: string) {
  vi.useFakeTimers();
  vi.stubGlobal('location', new URL('https://luna.amazon.com/claims/home'));
  const logs = spyOnConsole();
  document.body.innerHTML = body;
  context = new ContentScriptContext('primegaming');
  await primeGaming.main(context);
  await fakeBrowser.runtime.sendMessage({ target: 'content', action: 'getFreeGames' });
  await vi.runAllTimersAsync();
  return logs;
}

it.each([
  ['signed out of Epic', header(false) + buyButton('Get'), 'epicClaimSignedOut'],
  ['Epic\'s region gate', header(true) + regionGate, 'epicClaimUnavailable'],
  ['a game Epic sells', header(true) + buyButton('Buy Now'), 'epicClaimPriced'],
])('logs no warning or error on an Epic claim tab %s', async (_, body, report) => {
  const { warn, error, sent } = await runEpicClaimTab(body);

  expect(sent).toContain(report);
  expect(warn).not.toHaveBeenCalled();
  expect(error).not.toHaveBeenCalled();
});

it.each([
  ['signed out', '<button data-a-target="sign-in-button">Sign in</button>'],
  ['signed in without Prime', '<span data-a-target="user-dropdown-first-name-text">Ana</span><button data-a-target="try-prime-button">Try Prime</button>'],
])('logs no warning or error on a Prime Gaming claims page %s', async (_, body) => {
  const { warn, error } = await runPrimeClaimsPage(body);

  expect(warn).not.toHaveBeenCalled();
  expect(error).not.toHaveBeenCalled();
});
