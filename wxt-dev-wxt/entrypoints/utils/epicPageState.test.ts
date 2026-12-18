import { describe, it, expect } from 'vitest';
import { describeEpicPage, isEpicPageSettled, isEpicUserCheck, readEpicPage, readEpicPageContent } from './epicPageState';
import { splitTextLikeReact } from '@/entrypoints/tests/reactDom';
import { BUILT_IN_EPIC_LABELS } from './epicLabels';

// Trimmed from Epic's pages: the buy button keeps its CSS-module class in every state,
// a gate is a full-screen dialog over an inert page, Cloudflare's check replaces the page.
function page(body: string, title = 'Game | Epic Games Store', url = 'https://store.epicgames.com/p/some-game?lang=en-US'): Document {
  const doc = document.implementation.createHTMLDocument();
  doc.title = title; // happy-dom ignores createHTMLDocument's title
  doc.body.innerHTML = body;
  splitTextLikeReact(doc.body);
  Object.defineProperty(doc, 'location', { value: new URL(url) });
  return doc;
}

const buyButton = (label: string, icon = '') =>
  `<section class="_sidebar_96vuv_7"><button type="button" class="eds_370_3ezmi30 _sidebarBuyButton_96vuv_33">${icon}<span>${label}</span></button>` +
  `<button type="button" aria-label="Add to Cart" class="eds_370_3ezmi30"></button></section>`;

const dateOfBirthGate =
  `<div class="_takeover_1q1t6_27"><section data-testid="content-gate" role="dialog" aria-label="Firestone – Idle Clicker Online RPG">` +
  `<div class="_card_1ixx3_10"><img alt="Firestone – Idle Clicker Online RPG"><h5>Firestone – Idle Clicker Online RPG</h5></div>` +
  `<div><span>Enter your date of birth to continue</span><a href="https://www.epicgames.com/site/privacypolicy">View our privacy policy</a>` +
  `<input aria-label="Month" placeholder="MM"><input aria-label="Day" placeholder="DD"><input aria-label="Year" placeholder="YYYY"></div>` +
  `<a href="/">Back to Store</a><button type="button" disabled>Continue</button></section></div>`;

// Epic's region gate. Its heading reads as "Back to Store", so the message is
// the gate's label as well as its text.
const REGION_MESSAGE = 'This content is currently unavailable in your platform or region.';
const regionGate =
  `<div class="_takeover_1q1t6_27"><section data-testid="content-gate" role="dialog" aria-label="${REGION_MESSAGE}">` +
  `<h2>${REGION_MESSAGE}</h2><a href="/">Back to Store</a></section></div>`;

// The header's sign-in marker is server-rendered, so it is there before the buy button.
const header = (isLoggedIn: boolean) => `<egs-navigation isloggedin="${isLoggedIn}"></egs-navigation>`;

const cloudflareCheck =
  `<div class="cf_challenge_container"><div class="cf_challenge_section"><h1>One more step</h1>` +
  `<p>Please complete a security check to continue</p><p>Session ID: a62ac9294edb2a09</p><p>IP Address: 192.0.2.10</p></div></div>`;

describe('readEpicPage', () => {
  it('finds the "Get" button', () => {
    const state = readEpicPage(page(buyButton('Get')), BUILT_IN_EPIC_LABELS);
    expect(state.kind).toBe('get');
    expect(state.kind === 'get' && state.button.textContent).toBe('Get');
  });

  it('finds "Get" in the languages Epic shows, in another script too', () => {
    for (const label of ['Obter', 'Получить']) {
      const state = readEpicPage(page(header(true) + buyButton(label)), BUILT_IN_EPIC_LABELS);
      expect(state.kind, label).toBe('get');
      expect(state.kind === 'get' && state.button.textContent).toBe(label);
    }
  });

  it('reads "In Library" (with its icon) as owned', () => {
    expect(readEpicPage(page(buyButton('In Library', '<svg aria-hidden="true"><path d="M0 0"/></svg>')), BUILT_IN_EPIC_LABELS).kind).toBe('owned');
  });

  it('reports a content gate over the page, even with "Get" behind it', () => {
    const state = readEpicPage(page(dateOfBirthGate + `<main inert="">${buyButton('Get')}</main>`), BUILT_IN_EPIC_LABELS);
    expect(state).toEqual({ kind: 'gate', heading: 'Enter your date of birth to continue' });
  });

  // Nobody can pass it: the claim tab closes instead of waiting for the user.
  it("reads Epic's region gate as unavailable, not as a gate for the user", () => {
    expect(readEpicPage(page(header(true) + regionGate + `<main inert="">${buyButton('Get')}</main>`), BUILT_IN_EPIC_LABELS)).toEqual({ kind: 'unavailable' });
  });

  it('finds the region message in the gate\'s text when its label is the game', () => {
    const gate = `<section data-testid="content-gate" role="dialog" aria-label="Pinlody Midnight Gold">` +
      `<h2>This content is currently unavailable in your <span>platform or region.</span></h2><a href="/">Back to Store</a></section>`;
    expect(readEpicPage(page(gate), BUILT_IN_EPIC_LABELS).kind).toBe('unavailable');
  });

  // #302: a signed-in account's page came in Portuguese, and the gate was read as one for the user.
  it("reads the region gate in the language Epic shows the page in", () => {
    const message = 'Este conteúdo está indisponível no momento em sua plataforma ou região.';
    const gate = `<section data-testid="content-gate" role="dialog" aria-label="${message}">` +
      `<h2>${message}</h2><a href="/">Voltar à Loja</a></section>`;
    expect(readEpicPage(page(header(true) + gate), BUILT_IN_EPIC_LABELS)).toEqual({ kind: 'unavailable' });
  });

  // Its message is its label and its text, like the region page without the game's card. It went away within
  // minutes (#336, #386), so it is neither the user's to pass nor a region block.
  it("reads Epic's error page as one, in the page's language", () => {
    for (const [message, back] of [['This content is currently unavailable.', 'Back to Store'], ['Este conteúdo está indisponível no momento.', 'Voltar à Loja']]) {
      const gate = `<section data-testid="content-gate" role="dialog" aria-label="${message}"><h2>${message}</h2><a href="/">${back}</a></section>`;
      expect(readEpicPage(page(header(true) + gate + `<main inert="">${buyButton('Get')}</main>`), BUILT_IN_EPIC_LABELS), message).toEqual({ kind: 'pageError' });
    }
  });

  // #159: a mobile giveaway's claim tab ended on /site/en-US/p/<slug> minutes
  // after two claims went through, and its header was read as signed out.
  it("reads a /site/ page as no product page, whatever that page's header says", () => {
    const sitePage = 'https://store.epicgames.com/site/en-US/p/horn-android-5df7e3';
    expect(readEpicPage(page(header(false) + '<h1>Page not found</h1>', 'Epic Games Store', sitePage), BUILT_IN_EPIC_LABELS)).toEqual({ kind: 'notFound' });
    expect(readEpicPage(page(header(true), 'Epic Games Store', sitePage), BUILT_IN_EPIC_LABELS)).toEqual({ kind: 'notFound' });
  });

  it('still reads a signed-out store before the region gate', () => {
    expect(readEpicPage(page(header(false) + regionGate), BUILT_IN_EPIC_LABELS).kind).toBe('signedOut');
  });

  it('treats a gate that is still deciding as loading', () => {
    expect(readEpicPage(page(`<output data-testid="content-gate-loading"></output>${buyButton('Get')}`), BUILT_IN_EPIC_LABELS).kind).toBe('loading');
  });

  it("recognises Cloudflare's security check by its container or its title", () => {
    expect(readEpicPage(page(cloudflareCheck, 'Just a moment...'), BUILT_IN_EPIC_LABELS).kind).toBe('securityCheck');
    expect(readEpicPage(page(cloudflareCheck, 'Something else'), BUILT_IN_EPIC_LABELS).kind).toBe('securityCheck');
    expect(readEpicPage(page('<p>Checking your browser</p>', 'Just a moment...'), BUILT_IN_EPIC_LABELS).kind).toBe('securityCheck');
  });

  it('reads a buy button with another label', () => {
    expect(readEpicPage(page(buyButton('Unavailable')), BUILT_IN_EPIC_LABELS)).toEqual({ kind: 'otherButton', label: 'Unavailable' });
    expect(readEpicPage(page(buyButton('Reservar')), BUILT_IN_EPIC_LABELS)).toEqual({ kind: 'otherButton', label: 'Reservar' });
  });

  it('treats a buy button saying "Loading" as loading', () => {
    expect(readEpicPage(page(buyButton('Loading')), BUILT_IN_EPIC_LABELS)).toEqual({ kind: 'loading' });
  });

  // A signed-in account's page can come in its own language despite ?lang=en-US (#189, #193).
  it('reads "In Library" and "Loading" in the languages Epic shows', () => {
    for (const label of ['В библиотеке', 'Na Biblioteca', 'In der Bibliothek', 'Dans la bibliothèque', '已在库中']) {
      expect(readEpicPage(page(buyButton(label)), BUILT_IN_EPIC_LABELS).kind).toBe('owned');
    }
    for (const label of ['Загрузка', 'Carregando', 'Wird geladen']) {
      expect(readEpicPage(page(buyButton(label)), BUILT_IN_EPIC_LABELS).kind).toBe('loading');
    }
  });

  // A sale that ended, or a game Epic sells in this country: not a change in the store (#186).
  it('reads "Buy Now", in any of its languages, as a priced game', () => {
    expect(readEpicPage(page(buyButton('Buy Now')), BUILT_IN_EPIC_LABELS)).toEqual({ kind: 'priced', label: 'Buy Now' });
    expect(readEpicPage(page(buyButton('Купить сейчас')), BUILT_IN_EPIC_LABELS)).toEqual({ kind: 'priced', label: 'Купить сейчас' });
  });

  it('reads anything else as unknown', () => {
    expect(readEpicPage(page('<h1>Page not found</h1>'), BUILT_IN_EPIC_LABELS).kind).toBe('unknown');
  });

  // Epic shows the date-of-birth gate only to a signed-out visitor, and there
  // "Get" only leads to its sign-in page, which ends the claim.
  it('reads a signed-out store as signed out, ahead of the date-of-birth gate over it', () => {
    expect(readEpicPage(page(header(false) + dateOfBirthGate + `<main inert="">${buyButton('Get')}</main>`), BUILT_IN_EPIC_LABELS)).toEqual({ kind: 'signedOut' });
    expect(readEpicPage(page(header(false) + buyButton('Get')), BUILT_IN_EPIC_LABELS)).toEqual({ kind: 'signedOut' });
  });

  it('reads a signed-in page as it shows', () => {
    expect(readEpicPage(page(header(true) + buyButton('Get')), BUILT_IN_EPIC_LABELS).kind).toBe('get');
    expect(readEpicPage(page(header(true) + dateOfBirthGate), BUILT_IN_EPIC_LABELS).kind).toBe('gate');
  });

  it('goes by the page alone while the sign-in marker is missing', () => {
    expect(readEpicPage(page(`<egs-navigation></egs-navigation>${buyButton('Get')}`), BUILT_IN_EPIC_LABELS).kind).toBe('get');
  });

  it("still sees Cloudflare's check first, which has no store header", () => {
    expect(readEpicPage(page(header(false) + cloudflareCheck), BUILT_IN_EPIC_LABELS).kind).toBe('securityCheck');
  });
});

describe('readEpicPageContent', () => {
  // The canary runs signed out and says what the page showed when "Get" is
  // missing, so it reads the page without the sign-in.
  it('reads what the page shows, signed out too', () => {
    expect(readEpicPageContent(page(header(false) + buyButton('Get')), BUILT_IN_EPIC_LABELS).kind).toBe('get');
    expect(readEpicPageContent(page(header(false) + dateOfBirthGate), BUILT_IN_EPIC_LABELS).kind).toBe('gate');
  });
});

describe('isEpicPageSettled', () => {
  it('is settled on what the claim acts on or reports, not on loading or unknown', () => {
    expect(isEpicPageSettled({ kind: 'owned' })).toBe(true);
    expect(isEpicPageSettled({ kind: 'gate', heading: '' })).toBe(true);
    expect(isEpicPageSettled({ kind: 'securityCheck' })).toBe(true);
    expect(isEpicPageSettled({ kind: 'signedOut' })).toBe(true);
    expect(isEpicPageSettled({ kind: 'unavailable' })).toBe(true);
    expect(isEpicPageSettled({ kind: 'notFound' })).toBe(true);
    expect(isEpicPageSettled({ kind: 'otherButton', label: 'Unavailable' })).toBe(false);
    expect(isEpicPageSettled({ kind: 'loading' })).toBe(false);
    expect(isEpicPageSettled({ kind: 'priced', label: 'Buy Now' })).toBe(false);
    expect(isEpicPageSettled({ kind: 'unknown' })).toBe(false);
  });
});

describe('isEpicUserCheck', () => {
  it('hands gates and security checks to the user, never the region gate', () => {
    expect(isEpicUserCheck({ kind: 'gate', heading: '' })).toBe(true);
    expect(isEpicUserCheck({ kind: 'securityCheck' })).toBe(true);
    expect(isEpicUserCheck({ kind: 'unavailable' })).toBe(false);
  });
});

describe('describeEpicPage', () => {
  it("says where a /site/ page was, without its query", () => {
    const doc = page('', 'Epic Games Store', 'https://store.epicgames.com/site/en-US/p/horn-android-5df7e3?lang=en-US');
    expect(describeEpicPage(readEpicPage(doc, BUILT_IN_EPIC_LABELS), doc)).toBe('no product page, at store.epicgames.com/site/en-US/p/horn-android-5df7e3');
  });

  it("says Epic's error page is one", () => {
    const message = 'This content is currently unavailable.';
    const doc = page(`<section data-testid="content-gate" role="dialog" aria-label="${message}"><h2>${message}</h2><a href="/">Back to Store</a></section>`);
    expect(describeEpicPage(readEpicPage(doc, BUILT_IN_EPIC_LABELS), doc)).toBe('Epic\'s "content unavailable" page');
  });

  it('says a region gate is one', () => {
    const doc = page(regionGate);
    expect(describeEpicPage(readEpicPage(doc, BUILT_IN_EPIC_LABELS), doc)).toBe('not available in this region or platform');
  });

  it('names the gate by its heading', () => {
    const doc = page(dateOfBirthGate);
    expect(describeEpicPage(readEpicPage(doc, BUILT_IN_EPIC_LABELS), doc)).toBe('Epic gate "Enter your date of birth to continue"');
  });

  it('never copies the security check page, which shows the IP address', () => {
    const doc = page(cloudflareCheck, 'Just a moment...');
    const text = describeEpicPage(readEpicPage(doc, BUILT_IN_EPIC_LABELS), doc);
    expect(text).toBe('Cloudflare security check');
    expect(text).not.toContain('192.0.2.10');
  });

  it('says a signed-out store is signed out', () => {
    const doc = page(header(false) + dateOfBirthGate);
    expect(describeEpicPage(readEpicPage(doc, BUILT_IN_EPIC_LABELS), doc)).toBe('signed out of the store');
  });

  it('quotes another button label', () => {
    const doc = page(buyButton('Unavailable'));
    expect(describeEpicPage(readEpicPage(doc, BUILT_IN_EPIC_LABELS), doc)).toBe('buy button "Unavailable"');
  });

  it("names the page's language when it isn't English", () => {
    const doc = page(buyButton('Reservar'));
    doc.documentElement.lang = 'pt-BR';
    expect(describeEpicPage(readEpicPage(doc, BUILT_IN_EPIC_LABELS), doc)).toBe('buy button "Reservar", page in pt-BR');
  });

  it('says a priced game is sold, not free', () => {
    const doc = page(buyButton('Buy Now'));
    expect(describeEpicPage(readEpicPage(doc, BUILT_IN_EPIC_LABELS), doc)).toBe('buy button "Buy Now": sold, not free');
  });

  it('gives the title and path of an unknown page, without the query', () => {
    const doc = page('<h1>Page not found</h1>', 'Page not found | Epic Games Store', 'https://store.epicgames.com/p/gone?lang=en-US&purchaseToken=secret');
    const text = describeEpicPage(readEpicPage(doc, BUILT_IN_EPIC_LABELS), doc);
    expect(text).toBe('no buy button; page "Page not found | Epic Games Store" at store.epicgames.com/p/gone; purchase area: none');
    expect(text).not.toContain('secret');
  });

  // Seen live: the purchase box holds the price, the sale's end, the buy button and a footer row.
  const purchaseBox = (buttons: string) =>
    `<section class="_sidebar_i0oc6_7"><div class="_sidebarPrice_i0oc6_20"><span>€19.99</span><span>-100%</span><span>€0.00</span></div>` +
    `<p class="_sidebarSaleEnd_i0oc6_30">Sale ends 12/18/2026 at 5:00 PM</p>${buttons}<div class="_sidebarFooterRow_i0oc6_40"></div></section>`;

  it("lists the purchase area's button labels when it has no buy button, never its prices or text", () => {
    const doc = page(header(true) + purchaseBox('<button aria-label="Add to Cart"><span>Add To Cart</span></button><button><span>Wishlist</span></button>'));
    const text = describeEpicPage(readEpicPage(doc, BUILT_IN_EPIC_LABELS), doc);
    expect(text).toBe('no buy button; page "Game | Epic Games Store" at store.epicgames.com/p/some-game; purchase area: "Add to Cart", "Wishlist"');
    expect(text).not.toMatch(/19|0\.00|Sale ends/);
  });

  it('drops digits and currency signs from a label and cuts it to 30 characters', () => {
    const doc = page(purchaseBox(`<button><span>Pay €3.99 now</span></button><button><span>${'Gift this game to a friend of yours today'}</span></button>`));
    expect(describeEpicPage(readEpicPage(doc, BUILT_IN_EPIC_LABELS), doc)).toMatch(/; purchase area: "Pay now", "Gift this game to a friend of…"$/);
  });

  it('lists at most 4 of its buttons', () => {
    const buttons = ['One', 'Two', 'Three', 'Four', 'Five'].map((label) => `<button>${label}</button>`).join('');
    const doc = page(purchaseBox(buttons));
    expect(describeEpicPage(readEpicPage(doc, BUILT_IN_EPIC_LABELS), doc)).toMatch(/; purchase area: "One", "Two", "Three", "Four"$/);
  });

  it('says so when the purchase area has no buttons', () => {
    const doc = page(purchaseBox(''));
    expect(describeEpicPage(readEpicPage(doc, BUILT_IN_EPIC_LABELS), doc)).toMatch(/; purchase area: no buttons$/);
  });

  it('still reads "Get" in the purchase area as "Get"', () => {
    const doc = page(header(true) + purchaseBox('<button type="button" class="eds_370_3ezmi30 _sidebarBuyButton_i0oc6_33"><span>Get</span></button>'));
    expect(readEpicPage(doc, BUILT_IN_EPIC_LABELS).kind).toBe('get');
  });

  it('drops a link from a heading, such as an age check\'s per-account short link', () => {
    const gate = `<section data-testid="content-gate" aria-label="Game"><span>You can also verify on another device at epic.gm/age/AB12CD or https://example.com/x?y=z</span></section>`;
    const doc = page(gate);
    const text = describeEpicPage(readEpicPage(doc, BUILT_IN_EPIC_LABELS), doc);
    expect(text).not.toContain('AB12CD');
    expect(text).not.toContain('example.com');
  });

  it('cuts a long heading and drops anything that looks like an e-mail address', () => {
    const gate = `<section data-testid="content-gate" aria-label="Game"><span>Enter the PIN sent to someone@example.com ${'x'.repeat(200)}</span></section>`;
    const doc = page(gate);
    const text = describeEpicPage(readEpicPage(doc, BUILT_IN_EPIC_LABELS), doc);
    expect(text).not.toContain('someone@example.com');
    expect(text.length).toBeLessThanOrEqual(120);
  });
});
