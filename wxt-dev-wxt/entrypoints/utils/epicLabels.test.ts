import { describe, expect, it } from 'vitest';
import { BUILT_IN_EPIC_LABELS, containsPhrase, hasLabel, isPaidOrderLabel, normalizeEpicLabel } from './epicLabels';

describe('epic labels', () => {
  it('matches "Get" in Epic\'s store languages', () => {
    expect(hasLabel(BUILT_IN_EPIC_LABELS.get, 'Obter')).toBe(true);
    expect(hasLabel(BUILT_IN_EPIC_LABELS.get, 'Получить')).toBe(true);
    expect(hasLabel(BUILT_IN_EPIC_LABELS.get, 'Obtener')).toBe(true);
    expect(hasLabel(BUILT_IN_EPIC_LABELS.get, 'Get')).toBe(true);
    expect(hasLabel(BUILT_IN_EPIC_LABELS.get, '  GET ')).toBe(true);
    expect(hasLabel(BUILT_IN_EPIC_LABELS.get, 'Buy Now')).toBe(false);
  });

  // Epic's quick purchase can complete an order with no checkout page, so "Get" must never read as
  // anything but itself.
  it('keeps every "Get" out of every other claim step and off the paid labels', () => {
    const others = ['buyNow', 'owned', 'loading', 'paidOrder', 'freeOrder', 'continueLabel'] as const;
    for (const entry of BUILT_IN_EPIC_LABELS.get) {
      for (const set of others) expect(hasLabel(BUILT_IN_EPIC_LABELS[set], entry), `${entry} in ${set}`).toBe(false);
      expect(isPaidOrderLabel(BUILT_IN_EPIC_LABELS, entry), entry).toBe(false);
    }
  });

  it('tells the Turkish "Get" from the Turkish buy labels', () => {
    expect(hasLabel(BUILT_IN_EPIC_LABELS.buyNow, 'Hemen Kap')).toBe(true);
    expect(hasLabel(BUILT_IN_EPIC_LABELS.get, 'Al')).toBe(true);
    expect(hasLabel(BUILT_IN_EPIC_LABELS.get, 'Satın Al')).toBe(false);
  });

  it('matches a label with a placeholder as a prefix', () => {
    const labels = new Set([normalizeEpicLabel('Add funds {price}')]);
    expect(hasLabel(labels, 'Add funds $5.00')).toBe(true);
    expect(hasLabel(labels, 'Add to library')).toBe(false);
  });

  it("knows paid labels from the set and from today's pattern", () => {
    for (const text of ['Pay Now', 'Pay €3.99', 'Place Order']) {
      expect(isPaidOrderLabel(BUILT_IN_EPIC_LABELS, text)).toBe(true);
    }
    for (const text of ['Add to library', 'Payment methods']) {
      expect(isPaidOrderLabel(BUILT_IN_EPIC_LABELS, text)).toBe(false);
    }
  });

  it('finds phrases in any case and spacing', () => {
    expect(containsPhrase(BUILT_IN_EPIC_LABELS.done, "It's   all yours!")).toBe(true);
    expect(containsPhrase(BUILT_IN_EPIC_LABELS.regionGate, 'This content is currently unavailable in your platform or region.')).toBe(true);
    expect(containsPhrase(BUILT_IN_EPIC_LABELS.done, 'Cookie preferences')).toBe(false);
  });

  it('reads the device-not-supported dialog in Epic\'s store languages', () => {
    expect(containsPhrase(BUILT_IN_EPIC_LABELS.deviceNotSupported, 'Dispositivo incompatível Este produto não é compatível com seu dispositivo atual')).toBe(true);
    expect(containsPhrase(BUILT_IN_EPIC_LABELS.deviceNotSupported, 'This product is not compatible with your current device')).toBe(true);
    expect(hasLabel(BUILT_IN_EPIC_LABELS.continueLabel, 'Continuar')).toBe(true);
  });

  it('holds today\'s English labels for the later steps', () => {
    expect([...BUILT_IN_EPIC_LABELS.freeOrder]).toEqual(['add to library']);
    expect([...BUILT_IN_EPIC_LABELS.consent]).toEqual(['i accept']);
    for (const total of ['total', 'order total', 'total:', 'order total:']) expect(BUILT_IN_EPIC_LABELS.total.has(total)).toBe(true);
    expect(BUILT_IN_EPIC_LABELS.done).toEqual(expect.arrayContaining([
      'thanks for your order', "it's all yours", 'it’s all yours', 'has been added to your library',
    ]));
    expect(BUILT_IN_EPIC_LABELS.fromPage).toBe(false);
  });
});
