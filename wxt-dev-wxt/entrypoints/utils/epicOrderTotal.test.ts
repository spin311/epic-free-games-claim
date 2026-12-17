import { describe, it, expect } from 'vitest';
import {
  checkoutOrderStep, findOrderButton, hasPaidOrderButton, isCheckoutPath, isStillFreeCheckout, isStillFreeOrder, parseOrderTotal, readOrder, readOrderTotal,
} from './epicOrderTotal';
import { BUILT_IN_EPIC_LABELS, EpicLabels, normalizeEpicLabel } from './epicLabels';
import { reactPage } from '@/entrypoints/tests/reactDom';

// Every checkout here is cut into text nodes the way Epic's React cuts its pages.
const page = reactPage;

function plainPage(body: string): Document {
  const doc = document.implementation.createHTMLDocument();
  doc.body.innerHTML = body;
  return doc;
}

// A checkout summary: each row a label and its amount, then the order button.
function summary(rows: [string, string][], button = 'Add to library'): string {
  const lines = rows.map(([label, amount]) => `<div class="row"><span>${label}</span><span>${amount}</span></div>`).join('');
  return `<div class="summary">${lines}</div><button>${button}</button>`;
}

describe('parseOrderTotal', () => {
  it.each(['0', 'Free', 'FREE', '0,00 €', 'MX$0.00', '$0.00 USD', 'R$ 0,00', '¥0', '-MX$0.00'])('reads %j as free', (text) => {
    expect(parseOrderTotal(text)).toBe('free');
  });

  it.each(['MX$129.99', '129,99 €', '$5.99', 'R$ 12,00', '1 234,56 zł', '$0.01', 'MX$129.99 MXN'])('reads %j as paid', (text) => {
    expect(parseOrderTotal(text)).toBe('paid');
  });

  it.each(['', '   ', 'Total', 'Loading', 'MX$129.99 MX$0.00', '$4.99 / $0.00'])('cannot read %j', (text) => {
    expect(parseOrderTotal(text)).toBeNull();
  });

  it('cannot read a missing total', () => {
    expect(parseOrderTotal(null)).toBeNull();
    expect(parseOrderTotal(undefined)).toBeNull();
  });

  // Every currency as Intl formats it in a few locales; claim tabs open Epic
  // in en-US. A currency without cents formats 0.01 as 0, so 1 stands in.
  it.each(['en-US', 'de-DE', 'fr-FR', 'pt-BR', 'de-CH', 'ja-JP', 'pl-PL', 'tr-TR'])('reads every currency formatted in %s', (locale) => {
    const misread = Intl.supportedValuesOf('currency').flatMap((currency) => {
      const format = new Intl.NumberFormat(locale, { style: 'currency', currency });
      const smallest = format.resolvedOptions().maximumFractionDigits === 0 ? 1 : 0.01;
      const cases: [number, string][] = [[0, 'free'], [smallest, 'paid'], [129.99, 'paid'], [1234.56, 'paid']];
      return cases
        .map(([value, want]) => ({ text: format.format(value), want }))
        .filter(({ text, want }) => parseOrderTotal(text) !== want)
        .map(({ text, want }) => `${currency} ${text} (want ${want})`);
    });
    expect(misread).toEqual([]);
  });

  it("reads a Swiss amount grouped with a typographic apostrophe", () => {
    expect(parseOrderTotal('CHF 1’234.56')).toBe('paid');
  });

  // Not placing the order is the safe side.
  it('cannot read digits other than Latin ones', () => {
    expect(parseOrderTotal('٠٫٠٠ د.إ.')).toBeNull();
    expect(parseOrderTotal('٤٤٫٩٩ د.إ.')).toBeNull();
  });

  it('reads amounts with no-break spaces', () => {
    expect(parseOrderTotal('0,00 €')).toBe('free');
    expect(parseOrderTotal('1 234,56 zł')).toBe('paid');
  });
});

// Epic's checkout frame for a paid game, Dec 14 2026 (an EU account with no saved payment
// method), its markup trimmed to the summary and buttons.
const LIVE_PAID_CHECKOUT = `<h6>Checkout</h6>
  <div><h3>Celeste</h3><span>-75%</span><span><span>€15.99</span>*</span><p>Lowest price in last 30 days: €3.99</p></div>
  <div><div><span>Subtotal</span><span>€3.99</span></div><div><span>VAT included (22%)</span><span>€0.72</span></div></div>
  <div><span>Total</span><h5>€3.99</h5></div>
  <div><span>Get <span>€0.20</span> in Epic Rewards.</span></div>
  <button disabled>Pay Now</button><button>TRY AGAIN</button>`;

// The same for a free game: no "Total" row. The account's display name shows
// above it, here a made-up one with digits, as Epic's generated names have.
const LIVE_FREE_CHECKOUT = `<h6>Checkout</h6>
  <div class="purchase-avatar"><span><span>P</span></span><p>PlayerName1234</p></div>
  <div><div><div><img alt=""></div><span>Sample Game</span><span>€0.00</span></div>
  <h5>This is free. Add it to your library to get started.</h5></div>
  <div><button><span class="eds-button__label">Add to library</span></button>
  <span>By selecting ‘Add to library’, you certify that you are over 18, are authorized to use this payment method, and agree to the End User License Agreement.</span></div>`;

// A free checkout's layout with a game's price in it.
function freeLayout(...prices: string[]): string {
  return LIVE_FREE_CHECKOUT.replace('<span>€0.00</span>', prices.map((price) => `<span>${price}</span>`).join(''));
}

describe('readOrderTotal', () => {
  it("reads Epic's live paid checkout", () => {
    expect(readOrderTotal(page(LIVE_PAID_CHECKOUT))).toEqual({ total: 'paid', text: '€3.99' });
  });

  it("reads Epic's live free checkout, which has no total row, from its price", () => {
    expect(readOrderTotal(page(LIVE_FREE_CHECKOUT))).toEqual({ total: 'free', text: '€0.00' });
  });

  // Epic's store renders on the server with React, which writes each value put
  // into a sentence as a text node of its own, between <!-- --> marks.
  it('reads a free checkout whose sentence and price are split into text nodes', () => {
    const split = LIVE_FREE_CHECKOUT
      .replace('<span>€0.00</span>', '<span>€<!-- -->0.00</span>')
      .replace('you are over 18, are', 'you are over <!-- -->18<!-- -->, are');
    expect(readOrderTotal(page(split))).toEqual({ total: 'free', text: '€0.00' });
  });

  it('reads a price split into text nodes as paid', () => {
    expect(readOrderTotal(page(freeLayout('MX$<!-- -->129.99'))).total).toBe('paid');
  });

  it('reads a free layout with a price as paid', () => {
    expect(readOrderTotal(page(freeLayout('MX$129.99')))).toEqual({ total: 'paid', text: 'MX$129.99' });
    expect(readOrderTotal(page(freeLayout('129,99 €'))).total).toBe('paid');
  });

  it('reads a free layout whose price says "Free"', () => {
    expect(readOrderTotal(page(freeLayout('Free'))).total).toBe('free');
  });

  // Epic's checkout holds its security check's markup, hidden until a check is needed (Dec 16 2026).
  // An address ending in two digits read as a price ("168.73"), so the free checkout read unreadable.
  it.each(['203.0.113.73', '10.0.0.5', '192.168.100.200', '8.8.8.8'])(
    'takes no IP address in the security check for a price (%s)',
    (address) => {
      const securityCheck = `<div class="talon_challenge_container"><h1>One more step</h1>
        <h4>Please complete a security check to continue</h4>
        <p><b>Session ID</b>: 00000000-0000-0000-0000-000000000000 | <b>IP Address</b>: ${address}</p>
        <div class="talon_error_container"><p>{{errorMessage}}</p><button>TRY AGAIN</button></div></div>`;
      expect(readOrderTotal(page(LIVE_FREE_CHECKOUT + securityCheck))).toEqual({ total: 'free', text: '€0.00' });
      expect(readOrderTotal(page(freeLayout('€19.99') + securityCheck)).total).toBe('paid');
    },
  );

  // A base price struck through next to 0.00, say: whether that is free is a guess.
  it('cannot read a layout without a total row whose prices disagree', () => {
    expect(readOrderTotal(page(freeLayout('€19.99', '€0.00'))).total).toBeNull();
    expect(readOrderTotal(page(freeLayout('-MX$129.99', 'MX$0.00'))).total).toBeNull();
  });

  it('takes no name, percentage or sentence for a price', () => {
    const doc = page(freeLayout('-100%', 'Level 99', 'x'));
    expect(readOrderTotal(doc).total).toBeNull();
  });

  // Names and titles of every shape: only an amount beside a currency sign or code, or with cents, is a price.
  it.each(['Joe12', 'Bob_123', 'Max 99', 'SweetCredit4687', 'USD2024', 'Ca$h', '$teve99'])('reads a free order with the display name %j', (name) => {
    expect(readOrderTotal(page(LIVE_FREE_CHECKOUT.replace('PlayerName1234', name))).total).toBe('free');
  });

  it.each(['GTA 5', 'Hue 2', 'Fez 2: 1999 Edition', 'Top 10 Racing', 'Fallout 4'])('reads a free order of the game %j', (title) => {
    expect(readOrderTotal(page(LIVE_FREE_CHECKOUT.replace('Sample Game', title))).total).toBe('free');
  });

  // Anything that looks like a price must read as one, so a name or title that does refuses the order.
  it.each([['name', 'PlayerName1234', 'xX_€99_Xx'], ['name', 'PlayerName1234', 'Neo1.25'], ['name', 'PlayerName1234', '007'], ['title', 'Sample Game', 'Game v1.25'], ['title', 'Sample Game', 'TOP 10']])(
    'cannot tell a %s like %j from a price', (_kind, shown, lookalike) => {
      expect(readOrderTotal(page(LIVE_FREE_CHECKOUT.replace(shown, lookalike))).total).toBeNull();
    });

  // Epic's checkout opens in en-US, where a currency has a sign or its code. Only
  // three francs have a word ("F CFA 45"); Epic sells in none, and they read as
  // nothing, never free.
  it('reads every currency in en-US format', () => {
    const reading = (currency: string, amount: number) => readOrderTotal(page(freeLayout(
      new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount)))).total;
    const misread = Intl.supportedValuesOf('currency')
      .filter((currency) => reading(currency, 0) !== 'free' || reading(currency, 129.99) !== 'paid');
    expect(misread).toEqual(['XAF', 'XOF', 'XPF']);
    expect(misread.map((currency) => reading(currency, 129.99))).not.toContain('free');
  });

  // A price written in a way not read is not skipped: the order can't be read.
  it.each([
    ['a sign in its own element', '<span>€</span><span>3</span><sup>99</sup>'],
    ['a currency written out', '<span>Euro 3.99</span>'],
    ['a code inside a sentence', '<span>Amount due CLP 5,000 today</span>'],
    ['a mark that is no space', '<span>¥\u200E1000</span>'],
    ['its cents in their own element', '<span>€0</span><sup>99</sup>'],
    ['a currency code in its own element', '<span>EUR</span><span>3</span>'],
  ])('cannot read a price beside a free one with %s', (_case, html) => {
    expect(readOrderTotal(page(LIVE_FREE_CHECKOUT.replace('<span>€0.00</span>', `<span>€0.00</span>${html}`))).total).toBeNull();
  });

  // An amount whose currency is spelled out still counts, through its cents.
  it('reads an amount without a currency sign beside a free one as unreadable', () => {
    const doc = page('<div><span>Fees</span><span>€0.00</span></div><div><span>Amount due</span><h5>Euro 3.99</h5></div><button>Add to library</button>');
    expect(readOrderTotal(doc).total).toBeNull();
  });

  it('reads amounts with a currency code', () => {
    expect(readOrderTotal(page(freeLayout('MXN 0.00'))).total).toBe('free');
    expect(readOrderTotal(page(freeLayout('0 CLP'))).total).toBe('free');
    expect(readOrderTotal(page(freeLayout('¥500'))).total).toBe('paid');
  });

  it('reads nothing while any total row is unread', () => {
    const doc = page('<div><span>Total</span><h5>€0.00</h5></div><div><span>Total</span><h5>Pending</h5></div>');
    expect(readOrderTotal(doc).total).toBeNull();
  });

  // The total's amount not rendered yet, its label alone in a wrapper: the row beside it is no total.
  it.each(['Subtotal', 'VAT', 'Tax', 'Fee'])('does not take the %s row for a total whose amount is missing', (row) => {
    const doc = page(`<section><div><span>${row}</span><span>€0.00</span></div><div><div><span>Total</span></div></div></section>`);
    expect(readOrderTotal(doc).total).toBeNull();
  });

  // A total row still loading is waited for: the prices above it don't decide.
  it('does not read prices while a total row shows no amount yet', () => {
    const doc = page(`<div><span>Game</span><span>$0.00</span></div><div><span>Total</span><h5></h5></div><button>Add to library</button>`);
    expect(readOrderTotal(doc).total).toBeNull();
  });

  it('reads a free total from its row', () => {
    const doc = page(summary([['Price', 'MX$129.99'], ['Sale Discount', '-MX$129.99'], ['Total', 'MX$0.00']]));
    expect(readOrderTotal(doc)).toEqual({ total: 'free', text: 'MX$0.00' });
  });

  it('reads a paid total from its row', () => {
    const doc = page(summary([['Price', 'MX$129.99'], ['Total', 'MX$129.99']], 'Place Order'));
    expect(readOrderTotal(doc)).toEqual({ total: 'paid', text: 'MX$129.99' });
  });

  it('reads the row of "Order total" and "Total:" too', () => {
    expect(readOrderTotal(page(summary([['Order Total', '$0.00']])))).toEqual({ total: 'free', text: '$0.00' });
    expect(readOrderTotal(page(summary([['Total:', '129,99 €']])))).toEqual({ total: 'paid', text: '129,99 €' });
  });

  it('reads a total nested deeper in its row', () => {
    const doc = page('<div><div><span><span>Total</span></span></div><div><strong>$5.99</strong></div></div>');
    expect(readOrderTotal(doc).total).toBe('paid');
  });

  it('does not take a subtotal or a price for the total', () => {
    const doc = page(summary([['Price', '$0.00'], ['Subtotal', '$0.00'], ['Total', '$5.99']]));
    expect(readOrderTotal(doc)).toEqual({ total: 'paid', text: '$5.99' });
  });

  it('cannot read a total whose row holds more than one amount', () => {
    const doc = page('<div><span>Total</span><span>$4.99</span><span>$0.00</span></div>');
    expect(readOrderTotal(doc).total).toBeNull();
  });

  it('cannot read a checkout with no total', () => {
    expect(readOrderTotal(page('<button>Add to library</button>')).total).toBeNull();
  });

  // A paid total anywhere wins: a second summary (another layout) saying free
  // must not let the order through.
  it('reads paid when any total on the page is paid', () => {
    const doc = page(summary([['Total', '$0.00']]) + summary([['Total', '$5.99']]));
    expect(readOrderTotal(doc).total).toBe('paid');
  });

  it('ignores a total inside a script', () => {
    const doc = page(`<script type="application/json">{"Total":"$0.00"}</script><button>Add to library</button>`);
    expect(readOrderTotal(doc).total).toBeNull();
  });
});

describe('findOrderButton', () => {
  // A paid order's button is found even disabled: it is never clicked, and the total says why.
  it('finds "Pay Now" on a paid checkout, even disabled', () => {
    expect(findOrderButton([page(LIVE_PAID_CHECKOUT)])?.textContent).toBe('Pay Now');
  });

  it('finds "Place Order", even disabled', () => {
    const doc = page(summary([['Total', 'MX$129.99']], 'Place Order'));
    doc.querySelector('button')!.disabled = true;
    expect(findOrderButton([doc])?.textContent).toBe('Place Order');
  });

  it('finds "Add to library" only while it can be clicked', () => {
    const doc = page(summary([['Total', 'MX$0.00']]));
    expect(findOrderButton([doc])?.textContent).toBe('Add to library');
    doc.querySelector('button')!.disabled = true;
    expect(findOrderButton([doc])).toBeNull();
  });

  it("prefers a paid order's button over \"Add to library\"", () => {
    const doc = page(`${summary([['Total', '$0.00']])}<button>Pay Now</button>`);
    expect(findOrderButton([doc])?.textContent).toBe('Pay Now');
  });

  // A paid order's button anywhere wins, whichever frame comes first.
  it("finds a paid order's button in a later frame over \"Add to library\" in an earlier one", () => {
    const free = page(summary([['Total', '$0.00']]));
    expect(findOrderButton([free, page('<button disabled>Pay Now</button>')])?.textContent).toBe('Pay Now');
  });

  it.each(['Pay €3.99', 'Pay MX$129.99', 'Pay USD 5.00', 'Pay', 'Purchase', 'Complete Purchase', 'Confirm Purchase', 'Complete Order', 'Place Your Order'])("knows %j as a paid order's button", (label) => {
    const button = findOrderButton([page(`${summary([['Total', '$0.00']])}<button>${label}</button>`)]);
    expect(button?.textContent).toBe(label);
    expect(checkoutOrderStep(label.toLowerCase(), 'free')).toBe('refuse');
  });

  // The store page around the checkout has its own buttons.
  it('takes no store-page or payment-method button for an order button', () => {
    const buttons = ['Buy Now', 'PayPal', 'Get', 'TRY AGAIN', 'Pay with PayPal', 'Purchase history'].map((label) => `<button>${label}</button>`).join('');
    expect(findOrderButton([page(buttons)])).toBeNull();
  });

  it('looks in every frame', () => {
    expect(findOrderButton([page('<p>Loading</p>'), page(summary([['Total', '$0.00']]))])?.textContent).toBe('Add to library');
    expect(findOrderButton([page('<button>TRY AGAIN</button>')])).toBeNull();
  });
});

// Checked again right before the click, after Epic's dialog settles.
describe('isStillFreeOrder', () => {
  function liveFree() {
    const doc = page(LIVE_FREE_CHECKOUT);
    return { doc, button: findOrderButton([doc])! };
  }

  it('holds for the same button on a free total', () => {
    const { doc, button } = liveFree();
    expect(isStillFreeOrder([doc], button)).toBe(true);
  });

  it('fails once the total costs something', () => {
    const { doc, button } = liveFree();
    doc.body.innerHTML = doc.body.innerHTML.replace('€0.00', '€3.99');
    expect(isStillFreeOrder([doc], button)).toBe(false);
  });

  it('fails when the price changed under the same button', () => {
    const { doc, button } = liveFree();
    [...doc.querySelectorAll('span')].find((span) => span.textContent === '€0.00')!.textContent = '€3.99';
    expect(isStillFreeOrder([doc], button)).toBe(false);
  });

  it("fails once a paid order's button shows anywhere", () => {
    const { doc, button } = liveFree();
    expect(isStillFreeOrder([doc, page('<button>Pay Now</button>')], button)).toBe(false);
  });

  it('fails when the button left the page or changed its label', () => {
    const { doc, button } = liveFree();
    button.querySelector('span')!.textContent = 'Place Order';
    expect(isStillFreeOrder([doc], button)).toBe(false);
    button.remove();
    expect(isStillFreeOrder([doc], button)).toBe(false);
  });
});

describe('checkoutOrderStep', () => {
  it('clicks "Add to library" only on a free total', () => {
    expect(checkoutOrderStep('add to library', 'free')).toBe('click');
  });

  it('stops an order whose total costs something, whatever its button', () => {
    expect(checkoutOrderStep('add to library', 'paid')).toBe('notFree');
    expect(checkoutOrderStep('place order', 'paid')).toBe('notFree');
    expect(checkoutOrderStep('pay now', 'paid')).toBe('notFree');
  });

  it('waits for a total it cannot read yet', () => {
    expect(checkoutOrderStep('add to library', null)).toBe('wait');
  });

  // Free orders show "Add to library" (every claim reported since Epic's
  // checkout redesign): "Place Order" is never clicked, free total or not.
  it('never clicks "Place Order" or "Pay Now"', () => {
    expect(checkoutOrderStep('place order', 'free')).toBe('refuse');
    expect(checkoutOrderStep('place order', null)).toBe('refuse');
    expect(checkoutOrderStep('pay now', 'free')).toBe('refuse');
    expect(checkoutOrderStep('pay now', null)).toBe('refuse');
  });
});

// The same checkouts as one text node per run of text, as an HTML string parses: the reading
// must not depend on how the page cut its text.
describe('readOrderTotal on pages cut differently', () => {
  it.each([['free', () => LIVE_FREE_CHECKOUT], ['paid', () => LIVE_PAID_CHECKOUT]])('reads the live %s checkout the same either way', (_, html) => {
    expect(readOrderTotal(page(html()))).toEqual(readOrderTotal(plainPage(html())));
  });
});

describe('isCheckoutPath', () => {
  it.each(['/checkout', '/purchase', '/en-US/purchase', '/checkout/abc'])('accepts %s', (path) => {
    expect(isCheckoutPath(path)).toBe(true);
  });

  it.each(['/', '/p/some-game', '/en-US/p/purchase-simulator'])('rejects %s', (path) => {
    expect(isCheckoutPath(path)).toBe(false);
  });
});

describe('readOrder', () => {
  const labels = BUILT_IN_EPIC_LABELS;
  const read = (...bodies: string[]) => readOrder(bodies.map(page), labels);
  const withNoise = (noise: string) => LIVE_FREE_CHECKOUT.replace('<h6>Checkout</h6>', `<h6>Checkout</h6>${noise}`);

  it('reads the live free checkout as free, with its "Add to library" button', () => {
    const doc = page(LIVE_FREE_CHECKOUT);
    const reading = readOrder([doc], labels);
    expect(reading.kind).toBe('free');
    expect(reading.kind === 'free' && reading.button.textContent).toBe('Add to library');
  });

  it('reads the live paid checkout as not yet, naming its button and total', () => {
    expect(read(LIVE_PAID_CHECKOUT)).toEqual({ kind: 'notYet', paidLabel: 'Pay Now', paidTotal: '€3.99' });
  });

  it('is not free on "Pay Now" before Epic\'s pricing answers', () => {
    expect(read('<button>Pay Now</button><span>$0.00</span>')).toEqual({ kind: 'notYet', paidLabel: 'Pay Now', paidTotal: null });
  });

  it('is blocked by a disabled paid button anywhere in the checkout', () => {
    expect(read(LIVE_FREE_CHECKOUT, '<button disabled>Pay Now</button>').kind).toBe('notYet');
  });

  it('does not click a disabled free button', () => {
    expect(read('<button disabled>Add to library</button>').kind).toBe('notYet');
  });

  it('never clicks a label that is neither free nor paid', () => {
    const french = LIVE_FREE_CHECKOUT.replace('Add to library</span></button>', 'Obtenir</span></button>');
    expect(read(french)).toEqual({ kind: 'notYet', paidLabel: null, paidTotal: null });
    const known: EpicLabels = { ...labels, freeOrder: new Set([normalizeEpicLabel('obtenir')]) };
    expect(readOrder([page(french)], known).kind).toBe('free');
  });

  it('takes the first enabled free button in document order', () => {
    const doc = page('<button disabled>Add to library</button><button id="a">Add to library</button><button id="b">Add to library</button>');
    const reading = readOrder([doc], labels);
    expect(reading.kind === 'free' && reading.button.id).toBe('a');
  });

  it.each([
    ['an IPv4 address', '<p hidden>IP Address: 203.0.113.73</p>'],
    ['an address with a trailing dot', '<p hidden>IP 192.0.2.10.</p>'],
    ['an IPv6 address', '<p hidden>IP Address: 2001:db8::5</p>'],
    ['a struck-through price', '<s>$19.99</s>'],
    ['the rewards line', '<span>Get $0.20 in Epic Rewards.</span>'],
    ['a price in a template', '<template><span>$5.99</span></template>'],
    ['a title that reads as a price', '<h2>TOP 10</h2>'],
    ['a version in the title', '<h2>Game v1.25</h2>'],
    ['a name with a price in it', '<p>xX_€99_Xx</p>'],
    ['an avatar initial 7', '<div class="purchase-avatar"><span aria-hidden="true">7</span></div>'],
    ['an avatar initial $', '<div class="purchase-avatar"><span aria-hidden="true">$</span></div>'],
    ['Talon\'s error text', '<div id="talon_error_message_checkout_free_prod">500</div>'],
    ['Talon\'s TRY AGAIN button', '<button>TRY AGAIN</button>'],
  ])('is not blocked by noise: %s', (_, noise) => {
    expect(read(withNoise(noise)).kind).toBe('free');
  });

  describe('total rows', () => {
    const row = (label: string, amount: string) => `<div class="row"><span>${label}</span><span>${amount}</span></div>`;
    const free = (...rows: string[]) => LIVE_FREE_CHECKOUT + rows.join('');

    it('reads a zero total as free', () => {
      expect(read(free(row('Total', '$0.00'))).kind).toBe('free');
    });

    it('ignores a total row it cannot read', () => {
      expect(read(free(row('Total', '—'))).kind).toBe('free');
    });

    it('is not free on a total that costs something', () => {
      expect(read(free(row('Total', 'MX$129.99')))).toEqual({ kind: 'notYet', paidLabel: null, paidTotal: 'MX$129.99' });
    });

    it('does not read a subtotal', () => {
      expect(read(free(row('Subtotal', '$5.99'))).kind).toBe('free');
    });
  });
});

describe('isStillFreeCheckout', () => {
  const labels = BUILT_IN_EPIC_LABELS;
  const freeDoc = () => page(LIVE_FREE_CHECKOUT);
  const buttonOf = (doc: Document) => doc.querySelector('button') as HTMLButtonElement;

  it('is true for the same free checkout', () => {
    const doc = freeDoc();
    expect(isStillFreeCheckout([doc], buttonOf(doc), labels)).toBe(true);
  });

  it('is false once the button left the document', () => {
    const doc = freeDoc();
    const button = buttonOf(doc);
    button.remove();
    expect(isStillFreeCheckout([doc], button, labels)).toBe(false);
  });

  it('is false once the label changed', () => {
    const doc = freeDoc();
    const button = buttonOf(doc);
    button.textContent = 'Obtenir';
    expect(isStillFreeCheckout([doc], button, labels)).toBe(false);
  });

  it('is false once a paid button appeared', () => {
    const doc = freeDoc();
    doc.body.insertAdjacentHTML('beforeend', '<button>Place Order</button>');
    expect(isStillFreeCheckout([doc], buttonOf(doc), labels)).toBe(false);
  });

  it('is false once a total row turned paid', () => {
    const doc = freeDoc();
    doc.body.insertAdjacentHTML('beforeend', '<div><span>Total</span><span>€3.99</span></div>');
    expect(isStillFreeCheckout([doc], buttonOf(doc), labels)).toBe(false);
  });
});

describe('hasPaidOrderButton', () => {
  it('is true for a paid button, even disabled', () => {
    expect(hasPaidOrderButton([page('<button disabled>Pay Now</button>')], BUILT_IN_EPIC_LABELS)).toBe(true);
  });

  it('is false on the free checkout', () => {
    expect(hasPaidOrderButton([page(LIVE_FREE_CHECKOUT)], BUILT_IN_EPIC_LABELS)).toBe(false);
  });
});
