import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { ContentScriptContext } from 'wxt/utils/content-script-context';
import epic from '../epic.content';

// The background paces Epic's orders (at most 3 in 5 minutes), so every claim tab that places one says so.
const GAME_PAGE = 'https://store.epicgames.com/p/some-game-1a2b3c?lang=en-US';
const GET_BUTTON = '<egs-navigation isloggedin="true"></egs-navigation>' +
  '<section class="_sidebar_i0oc6_7"><button type="button" class="_sidebarBuyButton_i0oc6_33"><span>Get</span></button></section>';
const FREE_CHECKOUT = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'epic-checkout', 'handmade-free-checkout-free.html'), 'utf8',
).replace(/^[\s\S]*<body>/, '').replace('</body></html>', '');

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

function openCheckout(frameBody: string): HTMLElement {
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-label', 'Checkout');
  dialog.innerHTML = '<button>Close</button><iframe></iframe>';
  const frame = dialog.querySelector('iframe')!;
  const inner = document.implementation.createHTMLDocument('');
  inner.body.innerHTML = frameBody;
  Object.defineProperty(inner, 'location', { value: new URL('https://store.epicgames.com/checkout') });
  Object.defineProperty(frame, 'contentDocument', { get: () => inner });
  document.body.append(dialog);
  return dialog;
}

function showLauncherPrompt() {
  document.body.insertAdjacentHTML('beforeend', '<h2 id="launcher-onboard-install-prompt-title">Is Epic Games Launcher installed?</h2>');
}

async function runClaimTab(onGetClicked: () => void) {
  vi.useFakeTimers();
  vi.stubGlobal('location', Object.assign(new URL(GAME_PAGE), { reload: vi.fn() }));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  document.body.innerHTML = GET_BUTTON;
  document.querySelector('button')!.addEventListener('click', onGetClicked);
  const actions: string[] = [];
  fakeBrowser.runtime.onMessage.addListener((message: { target: string; action: string }) => {
    if (message.target === 'background') actions.push(message.action);
    return undefined;
  });

  context = new ContentScriptContext('epic');
  await epic.main(context);
  await fakeBrowser.runtime.sendMessage({ target: 'content', action: 'claimGames' });
  await vi.runAllTimersAsync();
  return actions;
}

it('reports one order right after the free "Add to library" click, before the claim ends', async () => {
  const actions = await runClaimTab(() => {
    const dialog = openCheckout(FREE_CHECKOUT);
    const inner = dialog.querySelector('iframe')!.contentDocument!;
    inner.querySelector('button')!.addEventListener('click', () => setTimeout(showLauncherPrompt, 3_000));
  });

  expect(actions.filter((action) => action === 'epicOrderPlaced')).toHaveLength(1);
  expect(actions.indexOf('epicOrderPlaced')).toBeLessThan(actions.indexOf('reportHealth'));
});

it('reports one order for a quick purchase that goes straight to the launcher dialog', async () => {
  const actions = await runClaimTab(() => setTimeout(showLauncherPrompt, 2_000));

  expect(actions.filter((action) => action === 'epicOrderPlaced')).toHaveLength(1);
  expect(actions.indexOf('epicOrderPlaced')).toBeLessThan(actions.indexOf('reportHealth'));
});

it('reports no order for a game already in the library', async () => {
  document.body.innerHTML = '';
  vi.useFakeTimers();
  vi.stubGlobal('location', Object.assign(new URL(GAME_PAGE), { reload: vi.fn() }));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  document.body.innerHTML = '<egs-navigation isloggedin="true"></egs-navigation>' +
    '<section class="_sidebar_i0oc6_7"><button type="button" class="_sidebarBuyButton_i0oc6_33"><span>In Library</span></button></section>';
  const actions: string[] = [];
  fakeBrowser.runtime.onMessage.addListener((message: { target: string; action: string }) => {
    if (message.target === 'background') actions.push(message.action);
    return undefined;
  });
  context = new ContentScriptContext('epic');
  await epic.main(context);
  await fakeBrowser.runtime.sendMessage({ target: 'content', action: 'claimGames' });
  await vi.runAllTimersAsync();

  expect(actions).toContain('reportHealth');
  expect(actions).not.toContain('epicOrderPlaced');
});

it('reports no order for a checkout held as paid', async () => {
  const actions = await runClaimTab(() => {
    openCheckout('<h6>Checkout</h6><span>Sample Game</span><span>$19.99</span><button>Pay Now</button>');
  });

  expect(actions).toContain('reportHealth');
  expect(actions).not.toContain('epicOrderPlaced');
});
