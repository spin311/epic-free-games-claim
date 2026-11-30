import { describe, it, expect } from 'vitest';
import { describeEpicPage, isEpicPageSettled, readEpicPage } from './epicPageState';

// Markup trimmed from Epic's live pages (Nov 30 2026): the buy button keeps
// its CSS-module class in every state; content gates are a full-screen
// dialog over an inert page; Cloudflare's check replaces the whole page.
function page(body: string, title = 'Game | Epic Games Store', url = 'https://store.epicgames.com/p/some-game?lang=en-US'): Document {
  const doc = document.implementation.createHTMLDocument();
  doc.title = title; // happy-dom ignores createHTMLDocument's title
  doc.body.innerHTML = body;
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

const cloudflareCheck =
  `<div class="cf_challenge_container"><div class="cf_challenge_section"><h1>One more step</h1>` +
  `<p>Please complete a security check to continue</p><p>Session ID: a62ac9294edb2a09</p><p>IP Address: 192.0.2.10</p></div></div>`;

describe('readEpicPage', () => {
  it('finds the "Get" button', () => {
    const state = readEpicPage(page(buyButton('Get')));
    expect(state.kind).toBe('get');
    expect(state.kind === 'get' && state.button.textContent).toBe('Get');
  });

  it('reads "In Library" (with its icon) as owned', () => {
    expect(readEpicPage(page(buyButton('In Library', '<svg aria-hidden="true"><path d="M0 0"/></svg>'))).kind).toBe('owned');
  });

  it('reports a content gate over the page, even with "Get" behind it', () => {
    const state = readEpicPage(page(dateOfBirthGate + `<main inert="">${buyButton('Get')}</main>`));
    expect(state).toEqual({ kind: 'gate', heading: 'Enter your date of birth to continue' });
  });

  it('treats a gate that is still deciding as loading', () => {
    expect(readEpicPage(page(`<output data-testid="content-gate-loading"></output>${buyButton('Get')}`)).kind).toBe('loading');
  });

  it("recognises Cloudflare's security check by its container or its title", () => {
    expect(readEpicPage(page(cloudflareCheck, 'Just a moment...')).kind).toBe('securityCheck');
    expect(readEpicPage(page(cloudflareCheck, 'Something else')).kind).toBe('securityCheck');
    expect(readEpicPage(page('<p>Checking your browser</p>', 'Just a moment...')).kind).toBe('securityCheck');
  });

  it('reads a buy button with another label', () => {
    expect(readEpicPage(page(buyButton('Unavailable')))).toEqual({ kind: 'otherButton', label: 'Unavailable' });
    expect(readEpicPage(page(buyButton('Buy Now')))).toEqual({ kind: 'otherButton', label: 'Buy Now' });
  });

  it('treats a buy button saying "Loading" as loading', () => {
    expect(readEpicPage(page(buyButton('Loading')))).toEqual({ kind: 'loading' });
  });

  it('reads anything else as unknown', () => {
    expect(readEpicPage(page('<h1>Page not found</h1>')).kind).toBe('unknown');
  });
});

describe('isEpicPageSettled', () => {
  it('is settled on what the claim acts on or reports, not on loading or unknown', () => {
    expect(isEpicPageSettled({ kind: 'owned' })).toBe(true);
    expect(isEpicPageSettled({ kind: 'gate', heading: '' })).toBe(true);
    expect(isEpicPageSettled({ kind: 'securityCheck' })).toBe(true);
    expect(isEpicPageSettled({ kind: 'otherButton', label: 'Unavailable' })).toBe(false);
    expect(isEpicPageSettled({ kind: 'loading' })).toBe(false);
    expect(isEpicPageSettled({ kind: 'unknown' })).toBe(false);
  });
});

describe('describeEpicPage', () => {
  it('names the gate by its heading', () => {
    const doc = page(dateOfBirthGate);
    expect(describeEpicPage(readEpicPage(doc), doc)).toBe('Epic gate "Enter your date of birth to continue"');
  });

  it('never copies the security check page, which shows the IP address', () => {
    const doc = page(cloudflareCheck, 'Just a moment...');
    const text = describeEpicPage(readEpicPage(doc), doc);
    expect(text).toBe('Cloudflare security check');
    expect(text).not.toContain('192.0.2.10');
  });

  it('quotes another button label', () => {
    const doc = page(buyButton('Unavailable'));
    expect(describeEpicPage(readEpicPage(doc), doc)).toBe('buy button "Unavailable"');
  });

  it('gives the title and path of an unknown page, without the query', () => {
    const doc = page('<h1>Page not found</h1>', 'Page not found | Epic Games Store', 'https://store.epicgames.com/p/gone?lang=en-US&purchaseToken=secret');
    const text = describeEpicPage(readEpicPage(doc), doc);
    expect(text).toBe('no buy button; page "Page not found | Epic Games Store" at store.epicgames.com/p/gone');
    expect(text).not.toContain('secret');
  });

  it('drops a link from a heading, such as an age check\'s per-account short link', () => {
    const gate = `<section data-testid="content-gate" aria-label="Game"><span>You can also verify on another device at epic.gm/age/AB12CD or https://example.com/x?y=z</span></section>`;
    const doc = page(gate);
    const text = describeEpicPage(readEpicPage(doc), doc);
    expect(text).not.toContain('AB12CD');
    expect(text).not.toContain('example.com');
  });

  it('cuts a long heading and drops anything that looks like an e-mail address', () => {
    const gate = `<section data-testid="content-gate" aria-label="Game"><span>Enter the PIN sent to someone@example.com ${'x'.repeat(200)}</span></section>`;
    const doc = page(gate);
    const text = describeEpicPage(readEpicPage(doc), doc);
    expect(text).not.toContain('someone@example.com');
    expect(text.length).toBeLessThanOrEqual(120);
  });
});
