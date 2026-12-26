import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { reactPage } from '@/entrypoints/tests/reactDom';
import { BUILT_IN_EPIC_LABELS } from './epicLabels';
import { FabCheckoutDeps, FabCheckoutTask, parseFabCheckoutEnd, parseFabCheckoutTask, readCloseReason, runFabCheckout } from './fabCheckout';

// Fab's listing page, Dec 21 2026, trimmed to its buy box: the licence menu shows the picked licence's name above
// its price, and "Buy now" is the box's main button.
function listingPage({ picked = 'Personal', withMenu = true, withBuy = true } = {}): Document {
  const doc = document.implementation.createHTMLDocument();
  doc.body.innerHTML = `<main><button class="fabkit-Button-root fabkit-Button--primary">Follow</button></main>
    <aside>
      ${withMenu ? `<button id="license-select" aria-expanded="false"><div><div class="fabkit-Eyebrow-root">${picked}</div><div>€22.82 Free*</div></div></button>` : ''}
      ${withBuy ? '<button type="button" class="fabkit-Button-root fabkit-Button--lg fabkit-Button--primary fabkit-Button--fullWidth"><span>Buy now</span></button>' : ''}
      <button type="button" class="fabkit-Button-root fabkit-Button--secondary">Add to cart</button>
    </aside>`;
  return doc;
}

function checkoutFrame(body: string): Document {
  const doc = reactPage(body);
  Object.defineProperty(doc, 'location', { value: new URL('https://www.fab.com/payment/web/purchase?offers=1-ns-offer--') });
  return doc;
}

const FREE_CHECKOUT = `<h6>Checkout</h6><div><span>Inspection System Pro</span><span>-100%</span><span>€22.82</span><span>€0.00</span></div>
  <div><span>Total</span><h5>€0.00</h5></div><button>Add to library</button>`;
const PAID_CHECKOUT = `<h6>Checkout</h6><div><span>Total</span><h5>€22.82</h5></div><button disabled>Pay Now</button>`;
const UNKNOWN_CHECKOUT = `<h6>Checkout</h6><button>Bestellung aufgeben</button>`;

const PROFESSIONAL: FabCheckoutTask = { uid: 'd998e898-995e-4287-a765-7f60df233438', licence: { name: 'Professional', slug: 'professional' } };

interface Harness {
  deps: FabCheckoutDeps;
  clicks: string[];
  page: Document;
  setCheckout(doc: Document | null): void;
  setClose(reason: string | null): void;
  setCaptcha(isShown: boolean): void;
  now(): number;
}

// A clock that moves only when the checkout waits, and a page that reacts to clicks as Fab's does.
function harness(page: Document = listingPage(), options: { onClick?: (el: HTMLElement, h: Harness) => void } = {}): Harness {
  let clock = 0;
  let checkout: Document | null = null;
  let close: string | null = null;
  let captcha = false;
  const clicks: string[] = [];
  const h: Harness = {
    clicks,
    page,
    setCheckout: (doc) => { checkout = doc; },
    setClose: (reason) => { close = reason; },
    setCaptcha: (isShown) => { captcha = isShown; },
    now: () => clock,
    deps: {
      page,
      frames: () => (checkout ? [checkout] : []),
      labels: BUILT_IN_EPIC_LABELS,
      now: () => clock,
      wait: async (ms) => { clock += ms; },
      click: (el) => {
        clicks.push(el.id || (el.textContent ?? '').trim());
        options.onClick?.(el, h);
      },
      isCaptchaShown: (root) => captcha && root !== page,
      closeReason: () => close,
      onBuyClicked: vi.fn(async () => {}),
      onOrderClicked: vi.fn(async () => {}),
      onCaptcha: vi.fn(async () => {}),
      onCaptchaPassed: vi.fn(async () => {}),
      onStalled: vi.fn(async () => {}),
    },
  };
  return h;
}

// Fab's checkout: "Buy now" opens the frame, "Add to library" places the order and the frame closes as done.
function fabFlow(checkoutBody = FREE_CHECKOUT) {
  return (el: HTMLElement, h: Harness) => {
    const label = (el.textContent ?? '').trim();
    if (label === 'Buy now') h.setCheckout(checkoutFrame(checkoutBody));
    if (label === 'Add to library') h.setClose('WasSuccessful');
  };
}

describe('runFabCheckout', () => {
  it('buys with the licence Fab picked when none is asked for, and clicks only the free order', async () => {
    const h = harness(listingPage(), { onClick: fabFlow() });
    const end = await runFabCheckout({ uid: PROFESSIONAL.uid, licence: null }, h.deps);
    expect(end).toEqual({ kind: 'ordered', note: expect.stringMatching(/^Buy 0s > Add to library \d+s > closed as done \d+s$/) });
    expect(h.clicks).toEqual(['Buy now', 'Add to library']);
    expect(h.deps.onBuyClicked).toHaveBeenCalledTimes(1);
    expect(h.deps.onOrderClicked).toHaveBeenCalledTimes(1);
  });

  // A slowed hidden tab's last pause can outlast the deadline.
  it('counts an order that finished during the last pause before the deadline', async () => {
    const h = harness(listingPage(), {
      onClick: (el, hh) => { if ((el.textContent ?? '').trim() === 'Buy now') hh.setCheckout(checkoutFrame(FREE_CHECKOUT)); },
    });
    const wait = h.deps.wait;
    h.deps.wait = async (ms) => {
      await wait(ms);
      if (h.now() < 119_000) return;
      await wait(4_000);
      h.setClose('WasSuccessful');
    };
    const end = await runFabCheckout({ uid: PROFESSIONAL.uid, licence: null }, h.deps);
    expect(end).toEqual({ kind: 'ordered', note: expect.stringContaining('closed as done') });
  });

  it("reads no confirmation from a checkout without layout, whose innerText holds its scripts too", async () => {
    const loading = checkoutFrame(FREE_CHECKOUT);
    Object.defineProperty(loading.body, 'innerText', { value: `Add to library {"all.yours":"It's all yours"}` });
    loading.body.getClientRects = () => [] as unknown as DOMRectList;
    const h = harness(listingPage(), {
      onClick: (el, hh) => {
        const label = (el.textContent ?? '').trim();
        if (label === 'Buy now') hh.setCheckout(loading);
        if (label === 'Add to library') hh.setClose('WasSuccessful');
      },
    });
    await runFabCheckout({ uid: PROFESSIONAL.uid, licence: null }, h.deps);
    expect(h.clicks).toEqual(['Buy now', 'Add to library']);
  });

  // Fab's checkout is Epic's purchase page; a free one Epic's checkout saved (fixtures/epic-checkout).
  it("orders on a checkout Epic's own store showed, served in Fab's frame", async () => {
    const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'tests', 'fixtures', 'epic-checkout', 'ar-usd-weekly-free-security-check-free.html');
    const captured = new DOMParser().parseFromString(readFileSync(file, 'utf8'), 'text/html');
    Object.defineProperty(captured, 'location', { value: new URL('https://www.fab.com/payment/web/purchase') });
    const h = harness(listingPage(), {
      onClick: (el, hh) => {
        if ((el.textContent ?? '').trim() === 'Buy now') hh.setCheckout(captured);
        else hh.setClose('WasSuccessful');
      },
    });
    expect((await runFabCheckout({ uid: PROFESSIONAL.uid, licence: null }, h.deps)).kind).toBe('ordered');
    expect(h.clicks).toEqual(['Buy now', 'Add to library']);
  });

  it("picks the asked licence in Fab's menu before Buy", async () => {
    const page = listingPage();
    const h = harness(page, {
      onClick: (el, hh) => {
        if (el.id === 'license-select') {
          el.setAttribute('aria-expanded', 'true');
          page.body.insertAdjacentHTML('beforeend', '<ul role="listbox"><li role="option" aria-selected="true">PersonalFor an individual</li><li role="option" aria-selected="false">ProfessionalFor studios</li></ul>');
        }
        if (el.getAttribute('role') === 'option') {
          page.querySelector('#license-select .fabkit-Eyebrow-root')!.textContent = 'Professional';
          page.querySelector('[role="listbox"]')!.remove();
          page.getElementById('license-select')!.setAttribute('aria-expanded', 'false');
        }
        fabFlow()(el, hh);
      },
    });
    const end = await runFabCheckout(PROFESSIONAL, h.deps);
    expect(end.kind).toBe('ordered');
    expect(end.note).toMatch(/^licence professional; Buy 0s/);
    expect(h.clicks).toEqual(['license-select', 'ProfessionalFor studios', 'Buy now', 'Add to library']);
  });

  it('keeps the licence Fab shows when it is the one asked for', async () => {
    const h = harness(listingPage({ picked: 'Professional' }), { onClick: fabFlow() });
    const end = await runFabCheckout(PROFESSIONAL, h.deps);
    expect(end.note).toMatch(/^licence professional; /);
    expect(h.clicks).toEqual(['Buy now', 'Add to library']);
  });

  it('notes a licence it could not pick, closes the menu and lets the checkout decide', async () => {
    const h = harness(listingPage(), {
      onClick: (el, hh) => {
        if (el.id === 'license-select') el.setAttribute('aria-expanded', el.getAttribute('aria-expanded') === 'true' ? 'false' : 'true');
        fabFlow()(el, hh);
      },
    });
    const end = await runFabCheckout(PROFESSIONAL, h.deps);
    expect(end.kind).toBe('ordered');
    expect(end.note).toMatch(/^licence professional not picked; /);
    expect(h.clicks).toEqual(['license-select', 'license-select', 'Buy now', 'Add to library']);
  });

  it('buys a listing with one licence, which has no menu', async () => {
    const h = harness(listingPage({ withMenu: false }), { onClick: fabFlow() });
    const end = await runFabCheckout(PROFESSIONAL, h.deps);
    expect(end.note).toMatch(/^one licence; /);
  });

  it('ends "changed" without a click when the buy box has no main button after 30 s', async () => {
    const h = harness(listingPage({ withBuy: false }));
    expect(await runFabCheckout(PROFESSIONAL, h.deps)).toEqual({ kind: 'changed', note: 'no buy button' });
    expect(h.clicks).toEqual([]);
    expect(h.now()).toBeGreaterThanOrEqual(30_000);
  });

  it('never takes a main button outside the buy box', async () => {
    const page = listingPage({ withBuy: false });
    page.querySelector('aside')!.remove();
    const h = harness(page);
    expect((await runFabCheckout({ uid: PROFESSIONAL.uid, licence: null }, h.deps)).kind).toBe('changed');
    expect(h.clicks).toEqual([]);
  });

  it('orders nothing on a checkout whose total costs something, and says so at the deadline without the price', async () => {
    const h = harness(listingPage(), { onClick: fabFlow(PAID_CHECKOUT) });
    const end = await runFabCheckout({ uid: PROFESSIONAL.uid, licence: null }, h.deps);
    expect(end.kind).toBe('notFree');
    expect(end.note).not.toMatch(/22/);
    expect(h.clicks).toEqual(['Buy now']);
    expect(h.now()).toBeGreaterThanOrEqual(120_000);
  });

  it('ends "changed" on a checkout that shows only buttons it does not know', async () => {
    const h = harness(listingPage(), { onClick: fabFlow(UNKNOWN_CHECKOUT) });
    const end = await runFabCheckout({ uid: PROFESSIONAL.uid, licence: null }, h.deps);
    expect(end).toEqual({ kind: 'changed', note: expect.stringMatching(/no known order button/) });
    expect(h.clicks).toEqual(['Buy now']);
  });

  it('ends "unfinished" when no checkout opens after Buy', async () => {
    const h = harness();
    const end = await runFabCheckout({ uid: PROFESSIONAL.uid, licence: null }, h.deps);
    expect(end).toEqual({ kind: 'unfinished', note: expect.stringMatching(/no checkout after Buy/) });
  });

  it('ends "unfinished" with the reason when the checkout closes without an order', async () => {
    const h = harness(listingPage(), {
      onClick: (el, hh) => {
        if ((el.textContent ?? '').trim() === 'Buy now') hh.setClose('UserCanceled');
      },
    });
    const end = await runFabCheckout({ uid: PROFESSIONAL.uid, licence: null }, h.deps);
    expect(end).toEqual({ kind: 'unfinished', note: expect.stringMatching(/checkout closed: UserCanceled/) });
  });

  it("counts Epic's confirmation text as done", async () => {
    const h = harness(listingPage(), {
      onClick: (el, hh) => {
        const label = (el.textContent ?? '').trim();
        if (label === 'Buy now') hh.setCheckout(checkoutFrame(FREE_CHECKOUT));
        if (label === 'Add to library') {
          const done = checkoutFrame('<h2>Thanks for your order!</h2>');
          Object.defineProperty(done.body, 'innerText', { value: 'Thanks for your order!' });
          hh.setCheckout(done);
        }
      },
    });
    expect((await runFabCheckout({ uid: PROFESSIONAL.uid, licence: null }, h.deps)).note).toMatch(/confirmed/);
  });

  it('clicks nothing under a captcha, waits for it past the deadline, then orders', async () => {
    const h = harness(listingPage(), {
      onClick: (el, hh) => {
        if ((el.textContent ?? '').trim() === 'Buy now') {
          hh.setCheckout(checkoutFrame(FREE_CHECKOUT));
          hh.setCaptcha(true);
        }
        if ((el.textContent ?? '').trim() === 'Add to library') hh.setClose('WasSuccessful');
      },
    });
    const solveAt = 5 * 60_000;
    const wait = h.deps.wait;
    h.deps.wait = async (ms) => {
      await wait(ms);
      if (h.now() >= solveAt) h.setCaptcha(false);
    };
    const end = await runFabCheckout({ uid: PROFESSIONAL.uid, licence: null }, h.deps);
    expect(end.kind).toBe('ordered');
    expect(end.note).toMatch(/captcha 0s > captcha passed 30\ds > Add to library/);
    expect(h.deps.onCaptcha).toHaveBeenCalledTimes(1);
    expect(h.deps.onCaptchaPassed).toHaveBeenCalledTimes(1);
  });

  it('gives up on a captcha after 10 minutes, ordering nothing', async () => {
    const h = harness(listingPage(), {
      onClick: (el, hh) => {
        hh.setCheckout(checkoutFrame(FREE_CHECKOUT));
        hh.setCaptcha(true);
      },
    });
    const end = await runFabCheckout({ uid: PROFESSIONAL.uid, licence: null }, h.deps);
    expect(end).toEqual({ kind: 'captcha', note: expect.stringMatching(/captcha not solved/) });
    expect(h.clicks).toEqual(['Buy now']);
    expect(h.now()).toBeGreaterThanOrEqual(10 * 60_000);
  });

  it('stops when a paid order shows after Add to library', async () => {
    const h = harness(listingPage(), {
      onClick: (el, hh) => {
        const label = (el.textContent ?? '').trim();
        if (label === 'Buy now') hh.setCheckout(checkoutFrame(FREE_CHECKOUT));
        if (label === 'Add to library') hh.setCheckout(checkoutFrame(PAID_CHECKOUT));
      },
    });
    const end = await runFabCheckout({ uid: PROFESSIONAL.uid, licence: null }, h.deps);
    expect(end).toEqual({ kind: 'changed', note: expect.stringMatching(/paid order after Add to library/) });
  });

  it("accepts the EU consent once, only after the free order's click", async () => {
    const withConsent = `${FREE_CHECKOUT}<div role="dialog"><button>I Accept</button></div>`;
    const h = harness(listingPage(), {
      onClick: (el, hh) => {
        const label = (el.textContent ?? '').trim();
        if (label === 'Buy now') hh.setCheckout(checkoutFrame(withConsent));
        if (label === 'I Accept') hh.setClose('WasSuccessful');
      },
    });
    const end = await runFabCheckout({ uid: PROFESSIONAL.uid, licence: null }, h.deps);
    expect(end.kind).toBe('ordered');
    expect(h.clicks).toEqual(['Buy now', 'Add to library', 'I Accept']);
  });

  const SWEDISH = '<script>window.i18n = {"add.to.library":"Lägg till i biblioteket","pay.now":"Betala nu","i.accept":"Jag godkänner"}</script>';

  it("orders and consents with the texts the checkout names itself", async () => {
    const h = harness(listingPage(), {
      onClick: (el, hh) => {
        const label = (el.textContent ?? '').trim();
        if (label === 'Buy now') hh.setCheckout(checkoutFrame(`<button>Lägg till i biblioteket</button>${SWEDISH}`));
        if (label === 'Lägg till i biblioteket') hh.setCheckout(checkoutFrame(`<button>Jag godkänner</button>${SWEDISH}`));
        if (label === 'Jag godkänner') hh.setClose('WasSuccessful');
      },
    });
    expect((await runFabCheckout({ uid: PROFESSIONAL.uid, licence: null }, h.deps)).kind).toBe('ordered');
    expect(h.clicks).toEqual(['Buy now', 'Lägg till i biblioteket', 'Jag godkänner']);
  });

  it("orders nothing while a paid button in the checkout's own language shows", async () => {
    const h = harness(listingPage(), { onClick: fabFlow(`<button>Lägg till i biblioteket</button><button>Betala nu</button>${SWEDISH}`) });
    expect((await runFabCheckout({ uid: PROFESSIONAL.uid, licence: null }, h.deps)).kind).not.toBe('ordered');
    expect(h.clicks).toEqual(['Buy now']);
  });

  it('saves the checkout in the capture build and orders nothing', async () => {
    const h = harness(listingPage(), { onClick: fabFlow() });
    const capture = vi.fn(async () => {});
    const end = await runFabCheckout({ uid: PROFESSIONAL.uid, licence: null }, { ...h.deps, capture });
    expect(end).toEqual({ kind: 'captured', note: expect.stringMatching(/captured, not ordered/) });
    expect(capture).toHaveBeenCalledWith(expect.anything(), 'free');
    expect(h.clicks).toEqual(['Buy now']);
  });

  it('asks once to be shown when the checkout is still going 30 s after Buy', async () => {
    const h = harness(listingPage(), { onClick: fabFlow(PAID_CHECKOUT) });
    await runFabCheckout({ uid: PROFESSIONAL.uid, licence: null }, h.deps);
    expect(h.deps.onStalled).toHaveBeenCalledTimes(1);
  });

  it('does not click an order that stopped reading free before the click', async () => {
    let reads = 0;
    const h = harness(listingPage(), { onClick: fabFlow() });
    const frames = h.deps.frames;
    // The order turns paid right after the first reading, as when Epic's pricing answers late.
    h.deps.frames = () => {
      reads += 1;
      return reads > 1 && frames().length > 0 ? [checkoutFrame(PAID_CHECKOUT)] : frames();
    };
    const end = await runFabCheckout({ uid: PROFESSIONAL.uid, licence: null }, h.deps);
    expect(h.clicks).toEqual(['Buy now']);
    expect(end.kind).toBe('notFree');
  });
});

describe('readCloseReason', () => {
  it("reads the reason from Epic's close message, as an object or as JSON", () => {
    const message = { message: { name: 'epicPurchase.requestClose', reason: 'WasSuccessful' } };
    expect(readCloseReason(message)).toBe('WasSuccessful');
    expect(readCloseReason(JSON.stringify(message))).toBe('WasSuccessful');
  });

  it('reads nothing from any other message', () => {
    expect(readCloseReason({ message: { name: 'epicPurchase.sendReceipt', receipt: {} } })).toBeNull();
    expect(readCloseReason({ message: { name: 'epicPurchase.requestClose', reason: 3 } })).toBeNull();
    expect(readCloseReason('not json')).toBeNull();
    expect(readCloseReason(null)).toBeNull();
    expect(readCloseReason({ type: 'webpackOk' })).toBeNull();
  });
});

describe('parseFabCheckoutEnd', () => {
  it('keeps a known end with its note made safe for a report', () => {
    expect(parseFabCheckoutEnd({ kind: 'ordered', note: 'Buy 0s > Add to library 4s' })).toEqual({ kind: 'ordered', note: 'Buy 0s > Add to library 4s' });
    expect(parseFabCheckoutEnd({ kind: 'captcha' })).toEqual({ kind: 'captcha', note: '' });
    expect(parseFabCheckoutEnd({ kind: 'changed', note: 'see https://example.com/x and a@b.c' })?.note).not.toMatch(/example\.com|a@b/);
  });

  it('reads anything else as no answer', () => {
    expect(parseFabCheckoutEnd({ kind: 'claimed', note: '' })).toBeNull();
    expect(parseFabCheckoutEnd('ordered')).toBeNull();
    expect(parseFabCheckoutEnd(undefined)).toBeNull();
  });
});

describe('parseFabCheckoutTask', () => {
  it('reads a task with or without a licence to pick', () => {
    expect(parseFabCheckoutTask(PROFESSIONAL)).toEqual(PROFESSIONAL);
    expect(parseFabCheckoutTask({ uid: PROFESSIONAL.uid, licence: null })).toEqual({ uid: PROFESSIONAL.uid, licence: null });
  });

  it('reads no task from a bad uid or licence, or no answer', () => {
    expect(parseFabCheckoutTask({ uid: '../x', licence: null })).toBeNull();
    expect(parseFabCheckoutTask({ uid: PROFESSIONAL.uid, licence: { name: '', slug: 'personal' } })).toBeNull();
    expect(parseFabCheckoutTask({ uid: PROFESSIONAL.uid, licence: { name: 'Personal', slug: 'Personal licence' } })).toBeNull();
    expect(parseFabCheckoutTask({ uid: PROFESSIONAL.uid })).toBeNull();
    expect(parseFabCheckoutTask(null)).toBeNull();
  });
});
