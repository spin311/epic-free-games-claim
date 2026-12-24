import { describe, expect, it } from 'vitest';
import { BUILT_IN_EPIC_LABELS, hasLabel, isPaidOrderLabel } from '@/entrypoints/utils/epicLabels.ts';
import { withCheckoutLabels } from '@/entrypoints/utils/epicPageLabels.ts';

function checkoutWith(script: string): Document {
  const doc = document.implementation.createHTMLDocument('');
  const element = doc.createElement('script');
  element.textContent = script;
  doc.body.append(element);
  return doc;
}

const swedish = () => checkoutWith(
  'window.i18n = {"messageProperties":{"i.accept":"Jag godk\\u00e4nner","add.to.library":"L\\u00e4gg till i biblioteket","pay.now":"Betala nu"}};');

describe('withCheckoutLabels', () => {
  it("adds the checkout's own free, paid and consent texts to the built-in ones", () => {
    const labels = withCheckoutLabels(BUILT_IN_EPIC_LABELS, [swedish()]);

    expect(hasLabel(labels.freeOrder, 'Lägg till i biblioteket')).toBe(true);
    expect(hasLabel(labels.freeOrder, 'Add to library')).toBe(true);
    expect(hasLabel(labels.consent, 'Jag godkänner')).toBe(true);
    expect(isPaidOrderLabel(labels, 'Betala nu')).toBe(true);
    expect(labels.fromPage).toBe(true);
  });

  it('changes nothing without a checkout, messages or readable texts', () => {
    const unreadable = checkoutWith('window.i18n = {"i.accept":"","add.to.library":"\\x","pay.now":12}');

    for (const checkout of [[], [checkoutWith('var t = 1')], [unreadable]]) {
      expect(withCheckoutLabels(BUILT_IN_EPIC_LABELS, checkout)).toBe(BUILT_IN_EPIC_LABELS);
    }
  });

  it('says built-in when the page only repeats the built-in texts', () => {
    const english = checkoutWith('window.i18n = {"i.accept":"I accept","add.to.library":"Add to library","pay.now":"Pay Now"}');

    expect(withCheckoutLabels(BUILT_IN_EPIC_LABELS, [english]).fromPage).toBe(false);
  });

  it('never takes a text that is a paid label for the free order or the consent', () => {
    const mixed = checkoutWith('window.i18n = {"i.accept":"Betala nu","add.to.library":"Pay Now","pay.now":"Betala nu"}');
    const labels = withCheckoutLabels(BUILT_IN_EPIC_LABELS, [mixed]);

    expect(hasLabel(labels.freeOrder, 'Pay Now')).toBe(false);
    expect(hasLabel(labels.consent, 'Betala nu')).toBe(false);
  });

  it("never takes the page's own paid text for the free order", () => {
    const same = checkoutWith('window.i18n = {"add.to.library":"Betala nu","pay.now":"Betala nu"}');

    expect(hasLabel(withCheckoutLabels(BUILT_IN_EPIC_LABELS, [same]).freeOrder, 'Betala nu')).toBe(false);
  });

  it('reads messages that arrive after the first look', () => {
    const doc = checkoutWith('var t = 1');
    withCheckoutLabels(BUILT_IN_EPIC_LABELS, [doc]);
    doc.querySelector('script')!.textContent = 'window.i18n = {"i.accept":"Jag godkänner"}';

    expect(hasLabel(withCheckoutLabels(BUILT_IN_EPIC_LABELS, [doc]).consent, 'Jag godkänner')).toBe(true);
  });
});
