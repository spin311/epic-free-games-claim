import { describe, it, expect } from 'vitest';
import { describeEpicPage, isEpicPageSettled, isEpicUserCheck, readEpicPage, readEpicPageContent } from './epicPageState';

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

// The header's sign-in marker (see loginState.ts); server-rendered, so there
// before the buy button.
const header = (isLoggedIn: boolean) => `<egs-navigation isloggedin="${isLoggedIn}"></egs-navigation>`;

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

  // Epic shows the date-of-birth gate only to a signed-out visitor (its
  // pdp-main bundle, Dec 4 2026: signed in, it asks the account's age
  // controls instead), and there "Get" only leads to its sign-in page, which
  // ends the claim (seen live in 4.1.0: "Get 0s > page left 0s").
  it('reads a signed-out store as signed out, ahead of the date-of-birth gate over it', () => {
    expect(readEpicPage(page(header(false) + dateOfBirthGate + `<main inert="">${buyButton('Get')}</main>`))).toEqual({ kind: 'signedOut' });
    expect(readEpicPage(page(header(false) + buyButton('Get')))).toEqual({ kind: 'signedOut' });
  });

  // Issue #106: Epic answers "This content is currently unavailable in your
  // platform or region" for an offer it won't sell here. That is the same
  // full-screen gate markup as a date-of-birth check, but nothing the user can
  // do will pass it, so it must not be handed to them.
  describe('a region-locked offer', () => {
    const regionGate = (message: string) =>
      `<div class="_takeover_1q1t6_27"><section data-testid="content-gate" role="dialog" aria-label="Pinlody Midnight Gold">` +
      `<div class="_card_1ixx3_10"><h5>Pinlody Midnight Gold</h5></div>` +
      `<div><span>${message}</span></div><a href="/">Back to Store</a></section></div>`;

    it('reads Epic\'s region message as a dead offer, not as a gate to pass', () => {
      const state = readEpicPage(page(regionGate('This content is currently unavailable in your platform or region.')));

      expect(state.kind).toBe('regionLocked');
      expect(state.kind === 'regionLocked' && state.evidence).toContain('currently unavailable');
    });

    it('keeps the offer\'s wording in the evidence, so a report says why', () => {
      const state = readEpicPage(page(regionGate('This content is currently unavailable in your platform or region.')));
      expect(describeEpicPage(state, page(''))).toBe('unavailable in this region ("This content is currently unavailable in your platform or region.")');
    });

    it('is settled at once: waiting cannot change it', () => {
      const state = readEpicPage(page(regionGate('This content is currently unavailable in your platform or region.')));
      expect(isEpicPageSettled(state)).toBe(true);
      expect(isEpicUserCheck(state)).toBe(false);
    });

    // The whole point: a date-of-birth gate has fields and a Continue button,
    // so it stays the user's to pass even if it also mentions a region.
    it('never mistakes a date-of-birth gate for one, even when it mentions a region', () => {
      const state = readEpicPage(page(dateOfBirthGate));

      expect(state.kind).toBe('gate');
      expect(isEpicUserCheck(state)).toBe(true);
    });

    it('leaves a gate with a region disclaimer and an input alone', () => {
      const gate =
        `<section data-testid="content-gate" role="dialog" aria-label="Game"><h5>Game</h5>` +
        `<span>Sorry, this content is not available in your region until you confirm your age.</span>` +
        `<input aria-label="Month" placeholder="MM"><button type="button" disabled>Continue</button></section>`;

      expect(readEpicPage(page(gate)).kind).toBe('gate');
    });

    it('reads a button labelled "Unavailable" plus Epic\'s message as region-locked', () => {
      const state = readEpicPage(page(
        `<main><p>This content is currently unavailable in your platform or region.</p>${buyButton('Unavailable')}</main>`));

      expect(state.kind).toBe('regionLocked');
    });

    // "Unavailable" alone says nothing certain: it could be a launch-day page.
    it('keeps a bare "Unavailable" button as another button label', () => {
      const state = readEpicPage(page(buyButton('Unavailable')));

      expect(state).toEqual({ kind: 'otherButton', label: 'Unavailable' });
    });

    it('does not turn a temporary availability error into a permanent skip', () => {
      const gate = regionGate('This content is currently unavailable. Please try again later.');

      expect(readEpicPage(page(gate)).kind).toBe('gate');
    });

    it('keeps a gate with a verification link actionable', () => {
      const gate = `<section data-testid="content-gate"><p>This content is not available in your region until your age is verified.</p>` +
        `<a href="/verify-age">Verify age</a></section>`;

      expect(readEpicPage(page(gate)).kind).toBe('gate');
    });

    it('ignores store search outside the product content when reading a non-gate restriction', () => {
      const doc = page(`<header><input type="search" placeholder="Search store"></header>` +
        `<main><p>This content is currently unavailable in your platform or region.</p>${buyButton('Unavailable')}</main>`);

      expect(readEpicPage(doc).kind).toBe('regionLocked');
    });

    it('does not use only a game title as region-lock evidence while a gate hydrates', () => {
      const gate = `<section data-testid="content-gate" aria-label="Unavailable in your region">` +
        `<h5>Unavailable in your region</h5><p>Checking your age...</p></section>`;

      expect(readEpicPage(page(gate)).kind).toBe('gate');
    });

    // A game whose own name contains the wording must not decide it: on a
    // gate the game's title is the heading, so it is skipped.
    it('does not let the game\'s own title decide it on a gate', () => {
      const gate =
        `<section data-testid="content-gate" role="dialog" aria-label="Unavailable in your region">` +
        `<h5>Unavailable in your region</h5>` +
        `<span>Enter your date of birth to continue</span>` +
        `<input aria-label="Month" placeholder="MM"><button type="button" disabled>Continue</button></section>`;

      const state = readEpicPage(page(gate));
      expect(state.kind).toBe('gate');
    });
  });

  it('reads a signed-in page as it shows', () => {
    expect(readEpicPage(page(header(true) + buyButton('Get'))).kind).toBe('get');
    expect(readEpicPage(page(header(true) + dateOfBirthGate)).kind).toBe('gate');
  });

  it('goes by the page alone while the sign-in marker is missing', () => {
    expect(readEpicPage(page(`<egs-navigation></egs-navigation>${buyButton('Get')}`)).kind).toBe('get');
  });

  it("still sees Cloudflare's check first, which has no store header", () => {
    expect(readEpicPage(page(header(false) + cloudflareCheck)).kind).toBe('securityCheck');
  });
});

describe('readEpicPageContent', () => {
  // The canary runs signed out and says what the page showed when "Get" is
  // missing, so it reads the page without the sign-in.
  it('reads what the page shows, signed out too', () => {
    expect(readEpicPageContent(page(header(false) + buyButton('Get'))).kind).toBe('get');
    expect(readEpicPageContent(page(header(false) + dateOfBirthGate)).kind).toBe('gate');
  });
});

describe('isEpicPageSettled', () => {
  it('is settled on what the claim acts on or reports, not on loading or unknown', () => {
    expect(isEpicPageSettled({ kind: 'owned' })).toBe(true);
    expect(isEpicPageSettled({ kind: 'gate', heading: '' })).toBe(true);
    expect(isEpicPageSettled({ kind: 'securityCheck' })).toBe(true);
    expect(isEpicPageSettled({ kind: 'signedOut' })).toBe(true);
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

  it('says a signed-out store is signed out', () => {
    const doc = page(header(false) + dateOfBirthGate);
    expect(describeEpicPage(readEpicPage(doc), doc)).toBe('signed out of the store');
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
