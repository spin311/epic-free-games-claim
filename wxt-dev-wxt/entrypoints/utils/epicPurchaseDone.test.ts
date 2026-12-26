import { describe, it, expect } from 'vitest';
import { checkoutDeadlineAfterClick, readEpicPurchaseDone } from './epicPurchaseDone';
import { countEpicOwnedButtons } from './helpers';
import { splitTextLikeReact } from '@/entrypoints/tests/reactDom';
import { BUILT_IN_EPIC_LABELS, EpicLabels, normalizeEpicLabel } from './epicLabels';

const labels = BUILT_IN_EPIC_LABELS;

function page(body: string): Document {
  const doc = document.implementation.createHTMLDocument();
  doc.body.innerHTML = body;
  splitTextLikeReact(doc.body);
  return doc;
}

const buyButton = (label: string) =>
  `<section class="_sidebar_96vuv_7"><button type="button" class="eds_370_3ezmi30 _sidebarBuyButton_96vuv_33"><span>${label}</span></button></section>`;

// Epic's post-purchase dialog for a free claim: straight to the launcher question, no
// "It's all yours". Both choices are links, so only the close button is a <button>.
const launcherPrompt =
  `<div role="dialog" aria-labelledby="launcher-onboard-install-prompt-title"><button aria-label="Close"></button>` +
  `<span>Final Step</span><h2 id="launcher-onboard-install-prompt-title">Is Epic Games Launcher installed?</h2>` +
  `<p id="launcher-onboard-install-prompt-body">To install and launch this game, you'll need Epic Games Launcher. Is it installed on this device?</p>` +
  `<a href="https://store.epicgames.com/download">No, get launcher</a><a href="https://store.epicgames.com/library">Yes, it's installed</a></div>`;

// Epic's error after a failed checkout.
const checkoutError =
  `<div role="alertdialog"><p>An error occurred during checkout. Please try again later.</p><button>Close</button></div>`;

const checkoutFrame = `<div role="dialog" aria-label="Checkout"><button aria-label="Close"></button></div>`;

describe('readEpicPurchaseDone', () => {
  it('counts the checkout confirmation text in any frame', () => {
    const frame = page('<h1>Thanks for your order!</h1>');
    expect(readEpicPurchaseDone(page(buyButton('Get') + checkoutFrame), [frame], 0, labels)).toBe('confirmed');
  });

  it("counts Epic's other confirmation wordings", () => {
    expect(readEpicPurchaseDone(page(buyButton('Get')), [page("<h2>It's all yours</h2>")], 0, labels)).toBe('confirmed');
    expect(readEpicPurchaseDone(page(buyButton('Get')), [page('<p>It’s all yours</p>')], 0, labels)).toBe('confirmed');
    expect(readEpicPurchaseDone(page(buyButton('Get')), [page('<p>The game has been added to your library</p>')], 0, labels)).toBe('confirmed');
  });

  it('ignores confirmation strings inside scripts (the page embeds its translations)', () => {
    const doc = page(`${buyButton('Get')}<script type="application/json">{"title":"Thanks for your order"}</script>`);
    expect(readEpicPurchaseDone(doc, [doc], 0, labels)).toBeNull();
  });

  it('counts no confirmation in a page without layout, whose innerText holds its scripts too', () => {
    const frame = page('<button>Add to library</button>');
    Object.defineProperty(frame.body, 'innerText', { value: `Add to library {"all.yours":"It's all yours"}` });
    frame.body.getClientRects = () => [] as unknown as DOMRectList;
    expect(readEpicPurchaseDone(page(buyButton('Get') + checkoutFrame), [frame], 0, labels)).toBeNull();
  });

  it("counts Epic's launcher prompt, which a free quick purchase ends on", () => {
    const doc = page(buyButton('Get') + launcherPrompt);
    expect(readEpicPurchaseDone(doc, [doc], 0, labels)).toBe('launcher prompt');
  });

  it('counts the launcher dialog in its other phases too', () => {
    const intro = page(`<div role="dialog"><h2 id="launcher-onboard-rewards-intro-title">It is yours</h2></div>`);
    const retry = page(`<div role="dialog"><h2 id="launcher-onboard-install-retry-title">Didn't work?</h2></div>`);
    expect(readEpicPurchaseDone(intro, [intro], 0, labels)).toBe('launcher prompt');
    expect(readEpicPurchaseDone(retry, [retry], 0, labels)).toBe('launcher prompt');
  });

  it("counts Epic's launcher prompt shown inside a frame", () => {
    const frame = page(launcherPrompt);
    expect(readEpicPurchaseDone(page(buyButton('Get') + checkoutFrame), [frame], 0, labels)).toBe('launcher prompt');
  });

  it('counts the buy button turning into "In Library"', () => {
    const doc = page(buyButton('In Library') + checkoutError);
    expect(readEpicPurchaseDone(doc, [doc], 0, labels)).toBe('In Library');
  });

  it('does not count an "In Library" button that was there before "Get" (an owned add-on)', () => {
    const doc = page(buyButton('Get') + buyButton('In Library'));
    expect(readEpicPurchaseDone(doc, [doc], 1, labels)).toBeNull();
  });

  it('counts the game\'s own button turning into "In Library" next to an owned add-on', () => {
    const doc = page(buyButton('In Library') + buyButton('In Library'));
    expect(readEpicPurchaseDone(doc, [doc], 1, labels)).toBe('In Library');
  });

  it("does not count Epic's checkout error", () => {
    const doc = page(buyButton('Get') + checkoutError);
    expect(readEpicPurchaseDone(doc, [doc], 0, labels)).toBeNull();
  });

  // A signed-in account's checkout can come in its language (#189: pt-BR).
  it("counts a confirmation in the label set's language", () => {
    const portuguese: EpicLabels = { ...labels, done: [...labels.done, normalizeEpicLabel('Tudo pronto')] };
    const frame = page('<h2>Tudo pronto!</h2>');
    expect(readEpicPurchaseDone(page(buyButton('Obter') + checkoutFrame), [frame], 0, portuguese)).toBe('confirmed');
    const english = page("<h2>It's all yours</h2>");
    expect(readEpicPurchaseDone(page(buyButton('Obter') + checkoutFrame), [english], 0, { ...labels, done: [normalizeEpicLabel('Tudo pronto')] })).toBeNull();
  });

  it('counts the buy button turning into the owned label of the label set', () => {
    const doc = page(buyButton('Na Biblioteca'));
    expect(readEpicPurchaseDone(doc, [doc], 0, labels)).toBe('In Library');
    expect(readEpicPurchaseDone(doc, [doc], 0, { ...labels, owned: new Set(['in library']) })).toBeNull();
  });

  it('does not count a checkout still waiting for "Add to library"', () => {
    const frame = page('<button>Add to library</button><button>TRY AGAIN</button>');
    expect(readEpicPurchaseDone(page(buyButton('Get') + checkoutFrame), [frame], 0, labels)).toBeNull();
  });
});

describe('countEpicOwnedButtons', () => {
  it('counts the buy buttons saying "In Library"', () => {
    expect(countEpicOwnedButtons(page(buyButton('Get')), BUILT_IN_EPIC_LABELS)).toBe(0);
    expect(countEpicOwnedButtons(page(buyButton('Get') + buyButton('In Library')), BUILT_IN_EPIC_LABELS)).toBe(1);
  });
});

describe('checkoutDeadlineAfterClick', () => {
  it('gives the checkout a minute more after a click near the deadline', () => {
    expect(checkoutDeadlineAfterClick(40_000, 39_000)).toBe(99_000);
  });

  it('never shortens a later deadline (a captcha wait)', () => {
    expect(checkoutDeadlineAfterClick(600_000, 39_000)).toBe(600_000);
  });
});
