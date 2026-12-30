import { afterEach, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { ContentScriptContext } from 'wxt/utils/content-script-context';
import gog from '../gog.content';
import { getStorageItem, setStorageItem } from '../hooks/useStorage';

let context: ContentScriptContext | undefined;

afterEach(() => {
  context?.abort();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  fakeBrowser.reset();
  delete (window as { _myGogContentScriptInjected?: boolean })._myGogContentScriptInjected;
  document.body.replaceChildren();
});

it('keeps the pending GOG code when a different game joins the library', async () => {
  vi.useFakeTimers();
  const entry = { code: 'TEST-CODE', platform: 'GOG', title: 'Game 42',
    redeemUrl: 'https://www.gog.com/en/redeem?extRedeem=test', addedAt: '2026-01-01T00:00:00.000Z' };
  await setStorageItem('pendingRedemptions', [entry]);
  vi.stubGlobal('location', new URL(entry.redeemUrl));
  const attempts: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/giveaway/status')) return new Response(null, { status: 404 });
    if (url.endsWith('/user/data/games')) return Response.json({ owned: attempts.length ? [10, 99] : [10] });
    throw new Error('Unexpected request: ' + url);
  });
  document.body.innerHTML = '<input id="codeInput"><button>Continue</button>';
  const button = document.querySelector('button')!;
  button.onclick = () => {
    if (button.textContent === 'Continue') {
      button.textContent = 'Redeem';
    } else {
      attempts.push(document.querySelector('input')!.value);
      button.replaceWith('Could not redeem this code');
    }
  };
  const actions: string[] = [];
  fakeBrowser.runtime.onMessage.addListener((message: { action: string }) => { actions.push(message.action); });

  context = new ContentScriptContext('gog');
  await gog.main(context);
  await vi.advanceTimersByTimeAsync(40_000);

  expect(attempts).toEqual([entry.code]);
  expect(await getStorageItem('pendingRedemptions')).toEqual([{ ...entry, addedAt: expect.any(String) }]);
  expect(actions).not.toContain('claimConfirmed');
  expect(actions).not.toContain('closeTab');
});
