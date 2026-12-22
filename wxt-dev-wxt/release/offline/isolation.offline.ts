import { expect, it } from 'vitest';
import { gogStore } from './gogStore';
import { openWith } from './offlineChrome';

it('answers every address itself, so nothing reaches the internet', async (test) => {
  const chrome = await openWith(test, gogStore('free'), 'gogCheck');
  const page = await chrome.context.newPage();
  await page.goto('https://example.com/');
  expect(await page.title()).toBe('Store');
});
