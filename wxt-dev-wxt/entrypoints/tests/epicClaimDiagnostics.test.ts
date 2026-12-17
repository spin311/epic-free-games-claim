import { afterEach, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { ContentScriptContext } from 'wxt/utils/content-script-context';
import epic from '../epic.content';
import { markButtonReload } from '@/entrypoints/utils/claimResume';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  fakeBrowser.reset();
  sessionStorage.clear();
  delete window._myEpicContentScriptInjected;
  document.body.replaceChildren();
});

// A page without "Get" logs the dialogs and frames the claim script found. A game's page is reloaded once
// first, so it is that reloaded page here.
async function diagnostics(page: string, src: string) {
  markButtonReload(sessionStorage, page, Date.now());
  vi.useFakeTimers();
  vi.stubGlobal('location', new URL(page));
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  document.body.innerHTML = '<div role="dialog"><iframe id="checkout" srcdoc=""></iframe></div>';
  const frame = document.querySelector('iframe')!;
  Object.defineProperty(frame, 'src', { value: src });
  Object.defineProperty(frame, 'contentDocument', { get: () => { throw new DOMException('Blocked', 'SecurityError'); } });

  const context = new ContentScriptContext('epic');
  await epic.main(context);
  await fakeBrowser.runtime.sendMessage({ target: 'content', action: 'claimGames' });
  await vi.runAllTimersAsync();
  context.abort();
  const text = log.mock.calls.find(([tag]) => tag === '[claimer][diag]')?.[1];
  expect(text).toBeTypeOf('string');
  return text;
}

it('logs only the hosts of the Epic page and checkout frame', async () => {
  const text = await diagnostics(
    'https://buyer:pass@store.epicgames.com/p/game/order-123?purchaseToken=page-token&lang=en#receipt',
    'https://user:pwd@pay.example.com/checkout/orders/order-456?purchaseToken=frame-token&ref=cart#confirm',
  );

  expect(text).not.toMatch(/buyer|pass|user|pwd|order-|purchaseToken|-token|lang=|ref=|receipt|confirm/);
  expect(JSON.parse(text)).toMatchObject({
    host: 'store.epicgames.com',
    dialogsInThisDoc: 1,
    iframes: [{ id: 'checkout', host: 'pay.example.com', access: 'cross-origin (blocked)' }],
  });
});

it.each(['', 'https://[invalid', 'data:text/plain,secret', 'custom://secret/path'])(
  'does not echo a missing or unexpected frame address: %s', async (src) => {
    const text = await diagnostics('https://store.epicgames.com/', src);
    expect(text).not.toMatch(/invalid|secret/);
    expect(JSON.parse(text).iframes[0].host).toBe('?');
  },
);
