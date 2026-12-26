import { afterEach, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { ContentScriptContext } from 'wxt/utils/content-script-context';
import epic from '../epic.content';

// Firefox and Edge can stall Epic's checkout in a background tab for minutes (#386): the tab comes forward
// once, and the checkout gets two minutes before it is reported.
const GAME_PAGE = 'https://store.epicgames.com/p/some-game-1a2b3c?lang=en-US';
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
  delete (document as { visibilityState?: unknown }).visibilityState;
  document.body.replaceChildren();
});

function onGet(handle: (button: HTMLButtonElement) => void) {
  const button = document.querySelector('button')!;
  button.addEventListener('click', () => handle(button));
}

// Epic's checkout dialog, its frame at /checkout showing `frameBody`.
function openCheckout(frameBody: string) {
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
}

async function runClaimTab({ isHidden, onGetClicked, stallAnswer = 'shown' }: {
  isHidden: boolean;
  onGetClicked?: (button: HTMLButtonElement) => void;
  stallAnswer?: 'shown' | 'left';
}) {
  vi.useFakeTimers();
  const start = Date.now();
  vi.stubGlobal('location', Object.assign(new URL(GAME_PAGE), { reload: vi.fn() }));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (isHidden ? 'hidden' : 'visible') });
  document.body.innerHTML = GET_BUTTON;
  if (onGetClicked) onGet(onGetClicked);
  const sent: SentMessage[] = [];
  fakeBrowser.runtime.onMessage.addListener((message: Omit<SentMessage, 'afterMs'> & { target: string }) => {
    if (message.target !== 'background') return undefined;
    sent.push({ action: message.action, data: message.data, afterMs: Date.now() - start });
    return message.action === 'showStalledCheckout' ? Promise.resolve(stallAnswer) : undefined;
  });

  context = new ContentScriptContext('epic');
  await epic.main(context);
  await fakeBrowser.runtime.sendMessage({ target: 'content', action: 'claimGames' });
  await vi.runAllTimersAsync();
  const getAt = sent.find(({ action }) => action === 'epicCheckoutStarted')!.afterMs;
  return sent
    .filter(({ action }) => ['showStalledCheckout', 'reportHealth', 'closeTab'].includes(action))
    .map((message) => ({ ...message, afterMs: message.afterMs - getAt }));
}

it("brings a hidden tab's stalled checkout forward once, 30 s after Get, and gives it two minutes", async () => {
  const sent = await runClaimTab({ isHidden: true });

  expect(sent.map(({ action }) => action)).toEqual(['showStalledCheckout', 'reportHealth', 'closeTab']);
  expect(sent[0].afterMs).toBeGreaterThanOrEqual(30_000);
  expect(sent[0].afterMs).toBeLessThan(32_000);
  expect(sent[1].data).toMatchObject({ problem: 'unfinished', detailKey: 'healthEpicCheckoutUnfinished' });
  expect(sent[1].data?.note).toContain('brought forward');
  expect(sent[1].data?.note).not.toContain('not brought forward');
  expect(sent[1].afterMs).toBeGreaterThanOrEqual(120_000);
});

// The background left it where it was: the user is in the browser, and the schedule started the claim.
it('says in the note when the background left the stalled tab where it was', async () => {
  const sent = await runClaimTab({ isHidden: true, stallAnswer: 'left' });

  expect(sent.map(({ action }) => action)).toEqual(['showStalledCheckout', 'reportHealth', 'closeTab']);
  expect(sent[1].data?.note).toContain('not brought forward');
});

it('leaves a tab the user can see where it is', async () => {
  const sent = await runClaimTab({ isHidden: false });

  expect(sent.map(({ action }) => action)).toEqual(['reportHealth', 'closeTab']);
  expect(sent[0].data).toMatchObject({ problem: 'unfinished' });
  expect(sent[0].data?.note).not.toContain('brought forward');
});

it('leaves a hidden tab whose claim completes in time where it is', async () => {
  const sent = await runClaimTab({
    isHidden: true,
    onGetClicked: (button) => setTimeout(() => { button.querySelector('span')!.textContent = 'In Library'; }, 10_000),
  });

  expect(sent.map(({ action }) => action)).toEqual(['reportHealth', 'closeTab']);
  expect(sent[0].data?.problem).toBeUndefined();
});

// #386: Edge's background tab loaded /checkout and drew nothing in it within the time. That is unfinished
// ("Try again"), not a store that changed.
it('reports a checkout frame that drew no button as unfinished', async () => {
  const sent = await runClaimTab({ isHidden: false, onGetClicked: () => openCheckout('<div class="spinner"></div>') });

  expect(sent.map(({ action }) => action)).toEqual(['reportHealth', 'closeTab']);
  expect(sent[0].data).toMatchObject({ problem: 'unfinished', detailKey: 'healthEpicCheckoutUnfinished' });
  expect(sent[0].data?.note).toContain('frame /checkout');
});

// A slow checkout still pricing the order shows "Pay Now" and no total.
it('reports a checkout still showing "Pay Now" at the deadline as unfinished', async () => {
  const sent = await runClaimTab({ isHidden: false, onGetClicked: () => openCheckout('<button disabled>Pay Now</button>') });

  expect(sent.map(({ action }) => action)).toEqual(['reportHealth', 'closeTab']);
  expect(sent[0].data).toMatchObject({ problem: 'unfinished', detailKey: 'healthEpicCheckoutUnfinished' });
});

// Buttons it can't read (a label Epic reworded) are what a store change looks like.
it("still reports a checkout whose buttons it can't read as changed", async () => {
  const sent = await runClaimTab({ isHidden: false, onGetClicked: () => openCheckout('<button>Claim it free</button>') });

  expect(sent.map(({ action }) => action)).toEqual(['reportHealth', 'closeTab']);
  expect(sent[0].data).toMatchObject({ problem: 'changed', detailKey: 'healthEpicOrderUnchecked' });
});

// Firefox slows a hidden tab's timers: the pause before the deadline lasted 4 s, and Epic's dialog after a finished
// order came up during it (Dec 25 2026, Calico: "124s in all; showing: dialog with "Close"").
it('counts an order that finished during the last pause before the deadline', async () => {
  const sent = await runClaimTab({
    isHidden: true,
    stallAnswer: 'left',
    onGetClicked: () => setTimeout(() => {
      document.body.insertAdjacentHTML('beforeend',
        '<section role="dialog"><h2 id="launcher-onboard-install-prompt-title">Final Step</h2><button>Close</button></section>');
      vi.setSystemTime(Date.now() + 4_000);
    }, 119_900),
  });

  expect(sent.map(({ action }) => action)).toEqual(['showStalledCheckout', 'reportHealth', 'closeTab']);
  expect(sent[1].data?.problem).toBeUndefined();
  expect(sent[1].data?.note).toContain('launcher prompt');
  expect(sent[1].afterMs).toBeGreaterThanOrEqual(120_000);
});
