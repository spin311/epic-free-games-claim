import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buttonLabel, findOrderButton, FREE_ORDER_LABEL, OrderTotal, readOrderTotal } from '@/entrypoints/utils/epicOrderTotal';

// Epic's checkout pages as the capture build saved them (see the folder's README.md): parsed from
// markup that keeps React's <!-- --> marks, they cut text the way the live page did.
const FOLDER = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'epic-checkout');
const NAME = /^.+-(free|paid|unreadable)\.html$/;
const EXPECTED: Record<string, OrderTotal | null> = { free: 'free', paid: 'paid', unreadable: null };
const pages = readdirSync(FOLDER).filter((file) => file.endsWith('.html'));

function capturedPage(file: string): Document {
  return new DOMParser().parseFromString(readFileSync(join(FOLDER, file), 'utf8'), 'text/html');
}

describe("readOrderTotal on Epic's captured checkouts", () => {
  if (pages.length === 0) {
    it.skip('has no captured checkouts in fixtures/epic-checkout yet: see its README.md', () => {});
    return;
  }

  it('finds every page named <label>-<free|paid|unreadable>.html', () => {
    expect(pages.filter((file) => !NAME.test(file))).toEqual([]);
  });

  it.each(pages.filter((file) => NAME.test(file)))('reads %s as its name says', (file) => {
    const expected = file.match(NAME)![1];
    const doc = capturedPage(file);
    expect(readOrderTotal(doc).total).toBe(EXPECTED[expected]);
    if (expected !== 'free') return;
    const button = findOrderButton([doc]);
    expect(button && buttonLabel(button)).toBe(FREE_ORDER_LABEL);
  });
});
