import { readFileSync } from "node:fs";
import { describe, expect, it } from 'vitest';
import { BUILT_IN_EPIC_LABELS, containsPhrase, hasLabel, isPaidOrderLabel, normalizeEpicLabel } from './epicLabels';

// Epic's epic.pdp.content_gate.region.title and .error.title as its store pages showed them on Dec 18 2026.
const EPIC_GATE_MESSAGES: Record<string, [region: string, error: string]> = {
  'en-US': ['This content is currently unavailable in your platform or region.', 'This content is currently unavailable.'],
  ar: ['هذا المحتوى غير متوفر حاليًا لمنصتك أو في منطقتك.', 'هذا المحتوى غير متوفر حاليًا.'],
  de: ['Dieser Inhalt ist für deine Plattform oder in deiner Region derzeit nicht verfügbar.', 'Dieser Inhalt ist derzeit nicht verfügbar.'],
  'es-ES': ['Este contenido no se encuentra actualmente disponible en tu plataforma o región.', 'Este contenido no se encuentra actualmente disponible.'],
  'es-MX': ['Este contenido no está disponible actualmente en tu plataforma o región.', 'Este contenido no está disponible en este momento.'],
  fr: ['Ce contenu est actuellement indisponible sur votre plateforme ou dans votre région.', 'Ce contenu est actuellement indisponible.'],
  it: ['Questo contenuto non è attualmente disponibile sulla tua piattaforma o nella tua regione.', 'Questo contenuto non è attualmente disponibile.'],
  ja: ['このコンテンツはお客様のプラットフォームまたは地域では現在ご利用になれません。', 'このコンテンツは現在ご利用になれません。'],
  ko: ['본 게임의 대한민국 출시 절차를 확인 또는 준비 중입니다.', '이 콘텐츠는 현재 이용할 수 없습니다.'],
  pl: ['Produkt jest obecnie niedostępny na Twojej platformie lub w Twoim regionie.', 'Zawartość jest obecnie niedostępna.'],
  'pt-BR': ['Este conteúdo está indisponível no momento em sua plataforma ou região.', 'Este conteúdo está indisponível no momento.'],
  ru: ['Этот контент в настоящее время недоступен на вашей платформе или в вашем регионе.', 'Этот контент в настоящее время недоступен.'],
  th: ['ขณะนี้เนื้อหานี้ไม่พร้อมให้บริการบนแพลตฟอร์มหรือในภูมิภาคของคุณ', 'เนื้อหานี้ไม่พร้อมใช้งานในขณะนี้'],
  tr: ['Bu içerik şu anda platformunda veya bölgende mevcut değil.', 'Bu içerik şu anda mevcut değil.'],
  'zh-CN': ['内容品当前在您所在平台或地区不可用。', '此内容当前不可用。'],
  'zh-Hant': ['此內容目前並未在你所使用的平台或你所在的地區中開放。', '此內容目前無法使用。'],
};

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

  // Read on a zh-TW page of an Epic account with the browser's translation on (#540); Epic's own say 獲取 and 新增至收藏庫.
  it("knows the browser's Traditional Chinese translation of Epic's buttons", () => {
    expect(hasLabel(BUILT_IN_EPIC_LABELS.get, '取得')).toBe(true);
    expect(hasLabel(BUILT_IN_EPIC_LABELS.freeOrder, '加入資料庫')).toBe(true);
    expect(isPaidOrderLabel(BUILT_IN_EPIC_LABELS, '加入資料庫')).toBe(false);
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

  // The error page went away within minutes (#336), so it must never read as the region gate.
  it("finds Epic's region message in its 16 store languages, never its error message", () => {
    for (const [locale, [region, error]] of Object.entries(EPIC_GATE_MESSAGES)) {
      expect(containsPhrase(BUILT_IN_EPIC_LABELS.regionGate, region), locale).toBe(true);
      expect(containsPhrase(BUILT_IN_EPIC_LABELS.regionGate, error), locale).toBe(false);
    }
  });

  // Epic's error page went away within minutes (#336, #386): known by its whole message, since the region
  // message starts with the same words in some languages.
  it("knows Epic's error page in its 16 store languages by its whole message, never the region one", () => {
    for (const [locale, [region, error]] of Object.entries(EPIC_GATE_MESSAGES)) {
      expect(hasLabel(BUILT_IN_EPIC_LABELS.errorGate, error), locale).toBe(true);
      expect(hasLabel(BUILT_IN_EPIC_LABELS.errorGate, region), locale).toBe(false);
    }
  });

  it('reads the device-not-supported dialog in Epic\'s store languages', () => {
    expect(containsPhrase(BUILT_IN_EPIC_LABELS.deviceNotSupported, 'Dispositivo incompatível Este produto não é compatível com seu dispositivo atual')).toBe(true);
    expect(containsPhrase(BUILT_IN_EPIC_LABELS.deviceNotSupported, 'This product is not compatible with your current device')).toBe(true);
    expect(hasLabel(BUILT_IN_EPIC_LABELS.continueLabel, 'Continuar')).toBe(true);
  });

  // #391: a Turkish account's checkout said "Kütüphaneye ekle", which read as a store that changed.
  it("reads the free order's button in Epic's 16 store languages", () => {
    for (const label of ['Add to library', 'Kütüphaneye ekle', 'Zur Bibliothek hinzufügen', 'Adicionar à Biblioteca',
      'Добавить в библиотеку', 'ライブラリに追加', '新增至收藏庫']) {
      expect(hasLabel(BUILT_IN_EPIC_LABELS.freeOrder, label), label).toBe(true);
    }
    // Epic's 16 and the browser's own translation (#540).
    expect(BUILT_IN_EPIC_LABELS.freeOrder.size).toBe(17);
  });

  // Only the free order's button is ever clicked: none of its labels may read as a paid order's or as "Get".
  it('keeps every free-order label off the paid labels', () => {
    for (const entry of BUILT_IN_EPIC_LABELS.freeOrder) {
      expect(isPaidOrderLabel(BUILT_IN_EPIC_LABELS, entry), entry).toBe(false);
      expect(hasLabel(BUILT_IN_EPIC_LABELS.get, entry), entry).toBe(false);
    }
  });

  it('holds today\'s English labels for the later steps', () => {
    expect([...BUILT_IN_EPIC_LABELS.consent]).toEqual(['i accept']);
    for (const total of ['total', 'order total', 'total:', 'order total:']) expect(BUILT_IN_EPIC_LABELS.total.has(total)).toBe(true);
    expect(BUILT_IN_EPIC_LABELS.done).toEqual(expect.arrayContaining([
      'thanks for your order', "it's all yours", 'it’s all yours', 'has been added to your library',
    ]));
    expect(BUILT_IN_EPIC_LABELS.fromPage).toBe(false);
  });
});

// Only the languages Epic's store comes in: elsewhere the user sees the English button.
describe("the warning about Epic's missing button", () => {
  it.each(['ar', 'de', 'en', 'es', 'es_419', 'fr', 'it', 'ja', 'pl', 'pt_BR', 'ru', 'th', 'tr', 'zh_CN', 'zh_TW'])(
    "names the button as Epic's %s page does", (locale) => {
      const catalog = JSON.parse(readFileSync(`public/_locales/${locale}/messages.json`, 'utf8'));
      const quoted = /["“«「„]\s?(.+?)\s?["”»」]/.exec(catalog.healthEpicGetButtonMissing.message)?.[1] ?? '';
      expect(hasLabel(BUILT_IN_EPIC_LABELS.get, quoted), quoted).toBe(true);
    });
});
