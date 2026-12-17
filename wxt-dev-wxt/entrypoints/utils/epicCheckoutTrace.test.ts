import { describe, it, expect } from 'vitest';
import {
  addCheckoutStep,
  describeCheckoutNote,
  describeCheckoutScreen,
  describeCheckoutSteps,
  describeClaimLabels,
  startCheckoutTrace,
  withoutPrice,
} from './epicCheckoutTrace';
import { splitTextLikeReact } from '@/entrypoints/tests/reactDom';
import { MAX_HEALTH_NOTE_LENGTH, parseHealthNote } from './health';

function page(body: string): Document {
  const doc = document.implementation.createHTMLDocument();
  doc.body.innerHTML = body;
  splitTextLikeReact(doc.body);
  return doc;
}

// Epic's checkout is a same-origin iframe inside a dialog, stood in for at its real path. Fixture
// frames have an empty srcdoc and src set here: happy-dom tries, noisily, to load a frame's src.
function withFrame(doc: Document, selector: string, inner: Document | 'cross-origin', path = '/checkout', src = '') {
  const frame = doc.querySelector<HTMLIFrameElement>(selector)!;
  Object.defineProperty(frame, 'src', { value: src });
  if (inner === 'cross-origin') {
    Object.defineProperty(frame, 'contentDocument', { get: () => { throw new DOMException('Blocked', 'SecurityError'); } });
  } else {
    Object.defineProperty(inner, 'location', { value: new URL(`https://store.epicgames.com${path}?purchaseToken=secret`) });
    Object.defineProperty(frame, 'contentDocument', { value: inner });
  }
  return doc;
}

describe('describeCheckoutSteps', () => {
  it('lists each step with the seconds since "Get"', () => {
    let trace = startCheckoutTrace(1_000);
    trace = addCheckoutStep(trace, 'Get', 1_000);
    trace = addCheckoutStep(trace, 'Add to library', 4_200);
    trace = addCheckoutStep(trace, 'I accept', 6_900);

    expect(describeCheckoutSteps(trace)).toBe('Get 0s > Add to library 3s > I accept 6s');
  });

  it('counts a step repeated right after itself', () => {
    let trace = startCheckoutTrace(0);
    trace = addCheckoutStep(trace, 'Device not supported', 1_000);
    trace = addCheckoutStep(trace, 'Device not supported', 2_000);
    trace = addCheckoutStep(trace, 'Device not supported', 3_000);

    expect(describeCheckoutSteps(trace)).toBe('Device not supported 1s ×3');
  });

  it('never changes the trace it was given', () => {
    const trace = startCheckoutTrace(0);
    addCheckoutStep(trace, 'Get', 0);

    expect(trace.steps).toEqual([]);
  });

  it('keeps the latest steps when there are too many to list', () => {
    let trace = startCheckoutTrace(0);
    for (let i = 0; i < 30; i++) trace = addCheckoutStep(trace, `step ${i}`, i * 1000);

    const text = describeCheckoutSteps(trace);

    expect(text.length).toBeLessThanOrEqual(150);
    expect(text.startsWith('… > ')).toBe(true);
    expect(text.endsWith('step 29 29s')).toBe(true);
  });

  it('says so when nothing happened', () => {
    expect(describeCheckoutSteps(startCheckoutTrace(0))).toBe('no steps');
  });
});

describe('describeCheckoutScreen', () => {
  it('names the checkout frame inside its dialog and the buttons it shows, without the query', () => {
    const doc = withFrame(
      page('<section role="dialog" aria-label="Checkout"><button aria-label="Close"></button><iframe srcdoc=""></iframe></section>'),
      'iframe',
      page('<button disabled>Place Order</button><button>Cancel</button>'),
      '/checkout',
      'https://store.epicgames.com/checkout?purchaseToken=secret',
    );

    const text = describeCheckoutScreen(doc);

    expect(text).toBe('dialog "Checkout" with "Close" frame /checkout with "Place Order" (disabled), "Cancel"');
    expect(text).not.toContain('secret');
  });

  it('names the host of a frame from another site', () => {
    const doc = withFrame(
      page('<div role="dialog"><iframe srcdoc=""></iframe></div>'),
      'iframe',
      'cross-origin',
      '',
      'https://payment-website-pci.ol.epicgames.com/purchase?token=secret',
    );

    expect(describeCheckoutScreen(doc)).toBe('dialog frame payment-website-pci.ol.epicgames.com');
  });

  // An alert's text could name the account, so it's only counted.
  it("counts Epic's alerts, from the page and the checkout frame, without their text", () => {
    const doc = withFrame(
      page('<div role="dialog" aria-label="Checkout"><iframe srcdoc=""></iframe></div><p role="alert">Sorry PlayerName123, something went wrong</p><p role="alert"> </p>'),
      'iframe',
      page('<div role="alert">This offer is not available in your region</div>'),
    );

    const text = describeCheckoutScreen(doc);

    expect(text).toContain('2 alerts shown');
    expect(text).not.toContain('PlayerName123');
  });

  it("keeps only the first part of a checkout frame's path", () => {
    const doc = withFrame(page('<div role="dialog"><iframe srcdoc=""></iframe></div>'), 'iframe', page(''), '/purchase/order-8f3a2b');

    expect(describeCheckoutScreen(doc)).toBe('dialog frame /purchase/…');
  });

  it("leaves out a menu button, which can show the account's name", () => {
    const doc = page('<div role="dialog"><button aria-haspopup="menu">PlayerName123</button><button>I accept</button></div>');

    const text = describeCheckoutScreen(doc);

    expect(text).not.toContain('PlayerName123');
    expect(text).toContain('"I accept"');
  });

  it('describes a dialog inside another once, with the outer one', () => {
    const doc = page('<div role="dialog" aria-label="Outer"><div role="dialog" aria-label="Inner"><button>Continue</button></div></div>');

    expect(describeCheckoutScreen(doc)).toBe('dialog "Outer" with "Continue"');
  });

  // Diagnostics carry no prices: a paid order's button can show its amount.
  it("drops a button's price", () => {
    const text = describeCheckoutScreen(page('<div role="dialog"><button disabled>Pay €3.99</button><button>Pay MX$1,299.00</button></div>'));

    expect(text).toBe('dialog with "Pay" (disabled), "Pay MX"');
  });

  it('says so when no dialog is open', () => {
    expect(describeCheckoutScreen(page('<main><button>Get</button></main>'))).toBe('no dialog open');
  });

  it('stays short however many buttons there are', () => {
    const buttons = Array.from({ length: 20 }, (_, i) => `<button>Option ${String.fromCharCode(65 + i)}</button>`).join('');
    const text = describeCheckoutScreen(page(`<div role="dialog">${buttons}</div>`));

    expect(text).toContain('+14 more');
    expect(text.length).toBeLessThanOrEqual(200);
  });
});

describe('withoutPrice', () => {
  it.each([
    ['Pay €3.99', 'Pay'],
    ['Pay 3,99 €', 'Pay'],
    ['Pay USD 1 234.56', 'Pay USD'],
    ['Pay Now', 'Pay Now'],
    ['Add to library', 'Add to library'],
    ['€0.00', ''],
    ['ادفع ٣٫٩٩ €', 'ادفع'],
    ['Pay ١٬٢٣٤٫٥٠ US$', 'Pay US'],
  ])('writes %j as %j', (label, shown) => {
    expect(withoutPrice(label)).toBe(shown);
  });
});

describe('describeClaimLabels', () => {
  it("names the order button, where the labels came from and a page that isn't in English", () => {
    expect(describeClaimLabels('Add to library', false, 'pt-BR')).toBe('order button "Add to library"; labels: built-in; lang=pt-BR');
    expect(describeClaimLabels('Adicionar à biblioteca', true, 'pt-BR')).toBe('order button "Adicionar à biblioteca"; labels: page; lang=pt-BR');
  });

  it('leaves out an English page and a button never seen', () => {
    expect(describeClaimLabels(null, false, 'en-US')).toBe('labels: built-in');
    expect(describeClaimLabels(null, false, 'en')).toBe('labels: built-in');
    expect(describeClaimLabels(null, false, '')).toBe('labels: built-in');
  });

  it('writes no price', () => {
    expect(describeClaimLabels('Pay €3.99', false, 'de-DE')).toBe('order button "Pay"; labels: built-in; lang=de-DE');
  });
});

describe('describeCheckoutNote', () => {
  function trace(...steps: [string, number][]) {
    return steps.reduce((current, [step, at]) => addCheckoutStep(current, step, at), startCheckoutTrace(0));
  }

  it('lists the steps, the time in all and the labels', () => {
    expect(describeCheckoutNote(trace(['Get', 0], ['Add to library', 3_000]), 9_000, 'labels: built-in'))
      .toBe('Get 0s > Add to library 3s; 9s in all; labels: built-in');
  });

  it('ends with what the screen shows', () => {
    expect(describeCheckoutNote(trace(['Get', 0]), 60_000, 'labels: built-in', 'no dialog open'))
      .toBe('Get 0s; 60s in all; labels: built-in; showing: no dialog open');
  });

  // A health record keeps 400 characters, and the screen is what a held claim's report needs most.
  it('keeps the labels and the whole screen after a long trace, dropping the oldest steps', () => {
    const steps = Array.from({ length: 40 }, (_, i): [string, number] => [`Device not supported ${i}`, i * 15_000]);
    const labels = describeClaimLabels('Adicionar à biblioteca', true, 'zh-Hant-TW');
    const screen = describeCheckoutScreen(page(`<div role="dialog" aria-label="Checkout">${
      Array.from({ length: 12 }, (_, i) => `<button>Option ${String.fromCharCode(65 + i)} for this order</button>`).join('')}</div>`));
    expect(screen.length).toBeGreaterThanOrEqual(190);

    const note = describeCheckoutNote(trace(...steps), 659_000, labels, screen);

    expect(note.length).toBeLessThanOrEqual(MAX_HEALTH_NOTE_LENGTH);
    expect(parseHealthNote(note)).toBe(note);
    expect(note.endsWith(`; 659s in all; ${labels}; showing: ${screen}`)).toBe(true);
    expect(note.startsWith('… > ')).toBe(true);
    expect(note).toContain('Device not supported 39 585s');
  });
});

describe('describeCheckoutSteps with a length', () => {
  it('cuts a single step longer than the length', () => {
    const text = describeCheckoutSteps(addCheckoutStep(startCheckoutTrace(0), 'x'.repeat(80), 0), 30);
    expect(text.length).toBeLessThanOrEqual(30);
  });
});
