import { describe, it, expect } from 'vitest';
import { checkoutDocuments, hasPaidOrderButton, isCheckoutDrawn, isCheckoutPath, isStillFreeOrder, OrderReading, parseOrderTotal, readOrder } from './epicOrderTotal';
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

// The same checkouts as one text node per run of text, as an HTML string parses: the reading
// must not depend on how the page cut its text.
describe('readOrder on pages cut differently', () => {
  const shown = (reading: OrderReading) => (reading.kind === 'free' ? reading.button.textContent : reading);
  it.each([['free', () => LIVE_FREE_CHECKOUT], ['paid', () => LIVE_PAID_CHECKOUT]])('reads the live %s checkout the same either way', (_, html) => {
    const cut = readOrder([page(html())], BUILT_IN_EPIC_LABELS);
    expect(shown(cut)).toEqual(shown(readOrder([plainPage(html())], BUILT_IN_EPIC_LABELS)));
  });
});

describe('isCheckoutPath', () => {
  it.each(['/checkout', '/purchase', '/en-US/purchase', '/checkout/abc', '/payment/web/purchase'])('accepts %s', (path) => {
    expect(isCheckoutPath(path)).toBe(true);
  });

  it.each(['/', '/p/some-game', '/en-US/p/purchase-simulator', '/payment/web', '/listings/purchase'])('rejects %s', (path) => {
    expect(isCheckoutPath(path)).toBe(false);
  });
});

describe('checkoutDocuments', () => {
  const pageAt = (path: string, body = '') => {
    const doc = page(body);
    Object.defineProperty(doc, 'location', { value: new URL(path, 'https://store.epicgames.com') });
    return doc;
  };
  const top = () => pageAt('/p/sample-game', '<button>Get</button>');
  const paths = (docs: Document[]) => docs.map((doc) => doc.location?.pathname);

  it('takes the frame at /checkout over another frame', () => {
    const product = top();
    const checkout = pageAt('/checkout', LIVE_FREE_CHECKOUT);
    const other = pageAt('/something-else', '<button>Add to library</button>');

    expect(paths(checkoutDocuments([other, checkout, product], product))).toEqual(['/checkout']);
  });

  // Epic moving its checkout's path must not hold every claim.
  it('takes the other readable frames when none is at a checkout path, never the top page', () => {
    const product = top();
    const moved = pageAt('/something-new', LIVE_FREE_CHECKOUT);

    const checkout = checkoutDocuments([moved, product], product);

    expect(paths(checkout)).toEqual(['/something-new']);
    const order = readOrder(checkout, BUILT_IN_EPIC_LABELS);
    expect(order.kind === 'free' && order.button.ownerDocument).toBe(moved);
  });

  it('never takes the top page, even at a checkout path', () => {
    const product = top();
    expect(checkoutDocuments([product], product)).toEqual([]);
    const fullPage = pageAt('/purchase', LIVE_FREE_CHECKOUT);
    expect(checkoutDocuments([fullPage], fullPage)).toEqual([]);
  });

  // A frame that never loaded a page is no checkout: it would make a claim that saw none end as "changed".
  it('leaves out a blank frame', () => {
    const product = top();
    const blank = page('');
    Object.defineProperty(blank, 'location', { value: new URL('about:blank') });
    const moved = pageAt('/something-new', LIVE_FREE_CHECKOUT);

    expect(checkoutDocuments([blank, product], product)).toEqual([]);
    expect(paths(checkoutDocuments([blank, moved, product], product))).toEqual(['/something-new']);
  });
});

// At the deadline, a checkout that drew no button is unfinished, one with buttons it can't read changed (#386).
describe('isCheckoutDrawn', () => {
  it('reads a checkout with no button, or only unlabelled, icon or menu buttons, as not drawn', () => {
    expect(isCheckoutDrawn([page('')])).toBe(false);
    expect(isCheckoutDrawn([page('<button aria-label="Close"></button>')])).toBe(false);
    expect(isCheckoutDrawn([page('<div class="spinner"></div><button></button>')])).toBe(false);
    expect(isCheckoutDrawn([page('<button aria-haspopup="true">Account</button>')])).toBe(false);
    expect(isCheckoutDrawn([])).toBe(false);
  });

  it('reads any button with text as drawn, one it does not know included', () => {
    expect(isCheckoutDrawn([page(LIVE_FREE_CHECKOUT)])).toBe(true);
    expect(isCheckoutDrawn([page(''), page('<button>Claim it free</button>')])).toBe(true);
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

    it.each(['', '—', 'Loading', '$0.00 / $4.99'])('waits for unreadable Total %j without reporting a paid amount', amount => {
      expect(read(free(row('Total', amount)))).toEqual({kind: 'notYet', paidLabel: null, paidTotal: null});
    });

    it('rechecks when an amount becomes unreadable just before the click', () => {
      const doc = page(free(row('Total', '$0.00')));
      const order = readOrder([doc], labels);
      if (order.kind !== 'free') throw new Error('Expected the initial zero checkout');
      doc.querySelector('.row span:last-child')!.textContent = 'Loading';
      expect(isStillFreeOrder([doc], order.button, labels)).toBe(false);
    });

    it('is not free on a total that costs something', () => {
      expect(read(free(row('Total', 'MX$129.99')))).toEqual({ kind: 'notYet', paidLabel: null, paidTotal: 'MX$129.99' });
    });

    it('does not read a subtotal', () => {
      expect(read(free(row('Subtotal', '$5.99'))).kind).toBe('free');
    });

    it("reads a sale's zero total as free beside its price and discount", () => {
      expect(read(summary([['Price', 'MX$129.99'], ['Sale Discount', '-MX$129.99'], ['Total', 'MX$0.00']])).kind).toBe('free');
    });

    it('reads the rows of "Order Total", "Total:" and "Order Total:"', () => {
      expect(read(free(row('Order Total', '$0.00'))).kind).toBe('free');
      expect(read(free(row('Total:', '129,99 €')))).toMatchObject({ kind: 'notYet', paidTotal: '129,99 €' });
      expect(read(free(row('Order Total:', '$5.99')))).toMatchObject({ kind: 'notYet', paidTotal: '$5.99' });
    });

    it('reads a total nested deeper in its row', () => {
      expect(read(free('<div><div><span><span>Total</span></span></div><div><strong>$5.99</strong></div></div>')))
        .toMatchObject({ kind: 'notYet', paidTotal: '$5.99' });
    });

    it('takes the total, not the price or subtotal above it', () => {
      expect(read(summary([['Price', '$0.00'], ['Subtotal', '$0.00'], ['Total', '$5.99']]))).toMatchObject({ kind: 'notYet', paidTotal: '$5.99' });
    });

    it('is not free when any total row costs something', () => {
      expect(read(summary([['Total', '$0.00']]) + summary([['Total', '$5.99']]))).toMatchObject({ kind: 'notYet', paidTotal: '$5.99' });
    });

    it('waits on a total row holding more than one amount', () => {
      expect(read(free('<div><span>Total</span><span>$4.99</span><span>$0.00</span></div>')).kind).toBe('notYet');
    });

    // Epic's checkout opens in en-US, where a currency has a sign or its code. Three francs and the
    // Caribbean guilder have a word ("F CFA 45", "Cg. 45"); Epic sells in none, and their totals hold nothing.
    it('reads a total in every currency in en-US format', () => {
      const reading = (currency: string, amount: number) =>
        read(free(row('Total', new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount)))).kind;
      const misread = Intl.supportedValuesOf('currency')
        .filter((currency) => reading(currency, 0) !== 'free' || reading(currency, 129.99) !== 'notYet');
      expect(misread).toEqual(['XAF', 'XCG', 'XOF', 'XPF']);
    });

    // Only an amount beside a currency sign or code, or with cents, is a price.
    it('waits on a total with unrelated text', () => {
      expect(read(free(row('Total', 'Level 99'))).kind).toBe('notYet');
    });

    // The total's amount not rendered yet, its label alone in a wrapper: the row beside it is no total.
    it.each(['Subtotal', 'VAT', 'Tax', 'Fee'])('does not take the %s row for a total whose amount is missing', (label) => {
      expect(read(free(`<section><div><span>${label}</span><span>€5.99</span></div><div><div><span>Total</span></div></div></section>`)).kind).toBe('notYet');
    });
  });
});

// Checked again right before the click, after Epic's dialog settles.
describe('isStillFreeOrder', () => {
  const labels = BUILT_IN_EPIC_LABELS;
  const freeDoc = () => page(LIVE_FREE_CHECKOUT);
  const buttonOf = (doc: Document) => doc.querySelector('button') as HTMLButtonElement;
  // A second free button keeps readOrder free, so the check under test is the one that fails.
  const withSecondFreeButton = (doc: Document) => {
    doc.body.insertAdjacentHTML('beforeend', '<button>Add to library</button>');
    return doc;
  };

  it('is true for the same free checkout', () => {
    const doc = freeDoc();
    expect(isStillFreeOrder([doc], buttonOf(doc), labels)).toBe(true);
  });

  it('is false once the button left the document', () => {
    const doc = withSecondFreeButton(freeDoc());
    const button = buttonOf(doc);
    button.remove();
    expect(readOrder([doc], labels).kind).toBe('free');
    expect(isStillFreeOrder([doc], button, labels)).toBe(false);
  });

  it('is false once its label changed', () => {
    const doc = withSecondFreeButton(freeDoc());
    const button = buttonOf(doc);
    button.textContent = 'Obtenir';
    expect(readOrder([doc], labels).kind).toBe('free');
    expect(isStillFreeOrder([doc], button, labels)).toBe(false);
  });

  it('is false for a disabled button', () => {
    const doc = withSecondFreeButton(freeDoc());
    const button = buttonOf(doc);
    button.disabled = true;
    expect(readOrder([doc], labels).kind).toBe('free');
    expect(isStillFreeOrder([doc], button, labels)).toBe(false);
  });

  it('is false for a button outside the checkout documents', () => {
    const checkout = freeDoc();
    const elsewhere = freeDoc();
    expect(isStillFreeOrder([checkout], buttonOf(elsewhere), labels)).toBe(false);
  });

  it('is false once a paid button appeared', () => {
    const doc = freeDoc();
    doc.body.insertAdjacentHTML('beforeend', '<button>Place Order</button>');
    expect(isStillFreeOrder([doc], buttonOf(doc), labels)).toBe(false);
  });

  it('is false once a paid button appeared in another checkout document', () => {
    const doc = freeDoc();
    expect(isStillFreeOrder([doc, page('<button disabled>Pay Now</button>')], buttonOf(doc), labels)).toBe(false);
  });

  it('is false once a total row turned paid', () => {
    const doc = freeDoc();
    doc.body.insertAdjacentHTML('beforeend', '<div><span>Total</span><span>€3.99</span></div>');
    expect(isStillFreeOrder([doc], buttonOf(doc), labels)).toBe(false);
  });
});

describe('hasPaidOrderButton', () => {
  it('is true for a paid button, even disabled', () => {
    expect(hasPaidOrderButton([page('<button disabled>Pay Now</button>')], BUILT_IN_EPIC_LABELS)).toBe(true);
  });

  it('is false on the free checkout', () => {
    expect(hasPaidOrderButton([page(LIVE_FREE_CHECKOUT)], BUILT_IN_EPIC_LABELS)).toBe(false);
  });

  it.each(['Pay Now', 'Place Order', 'Pay €3.99', 'Pay MX$129.99', 'Pay USD 5.00', 'Pay', 'Purchase', 'Complete Purchase', 'Confirm Purchase', 'Complete Order', 'Place Your Order'])(
    "knows %j as a paid order's button", (label) => {
      const doc = page(`${LIVE_FREE_CHECKOUT}<button>${label}</button>`);
      expect(hasPaidOrderButton([doc], BUILT_IN_EPIC_LABELS)).toBe(true);
      expect(readOrder([doc], BUILT_IN_EPIC_LABELS).kind).toBe('notYet');
    });

  // The store page around the checkout has its own buttons.
  it('takes no store-page or payment-method button for a paid order', () => {
    const buttons = ['Buy Now', 'PayPal', 'Get', 'TRY AGAIN', 'Pay with PayPal', 'Purchase history'].map((label) => `<button>${label}</button>`).join('');
    expect(hasPaidOrderButton([page(buttons)], BUILT_IN_EPIC_LABELS)).toBe(false);
  });
});
