import { describe, it, expect, vi } from 'vitest';
import {
  cardsToClaim,
  claimExternalOfferPage,
  claimOfferCard,
  detectExternalPlatform,
  extractRedeemCode,
  excludeCollectedOffers,
  findGetGameButton,
  hasPrimeMembership,
  markPrimeGameClaimed,
  isCollectedOfferCard,
  isInternalOfferCard,
  isOfferDetailsPage,
  parseExternalOfferCard,
  parseExternalOffers,
  parseInternalOffers,
  parseOfferCard,
  PRIME_GAMING_HOME_URL,
  primeGameAccessToggle,
  readAllowedExternalPlatforms,
  readOfferTitle,
  readPickedTitles,
} from './primeGamingGiveaway';
import { Platforms } from '@/entrypoints/enums/platforms.ts';
import { FreeGame } from '@/entrypoints/types/freeGame.ts';

function elFrom(html: string): Element {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  return doc.body.firstElementChild as Element;
}

function docFrom(html: string): Document {
  return new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
}

const INTERNAL_CARD = `
<div class="item-card__action">
  <a href="/some-game-fgwp/dp/amzn1.pg.item.abc?ingress=amzn">
    <img class="tw-image" src="https://images/game.png"/>
  </a>
  <div class="item-card-details__body__primary">Some Game</div>
  <button data-a-target="FGWPOffer" class="tw-button">Claim</button>
</div>`;

const EXTERNAL_CARD = `
<div class="item-card__action">
  <a data-a-target="FGWPOffer" href="/other-game-fgwp/dp/amzn1.pg.item.def?ingress=amzn">
    <img class="tw-image" src="https://images/other.png"/>
  </a>
  <div class="item-card-details__body__primary">Other Game</div>
</div>`;

describe('isInternalOfferCard', () => {
  it('is true when the card has a claim <button> (in-store claim)', () => {
    expect(isInternalOfferCard(elFrom(INTERNAL_CARD))).toBe(true);
  });

  it('is false when the card only has an <a> claim link (external store)', () => {
    expect(isInternalOfferCard(elFrom(EXTERNAL_CARD))).toBe(false);
  });
});

const BASE_URL = 'https://luna.amazon.com/home';

describe('parseOfferCard', () => {
  it('extracts title, link, and image from an internal card', () => {
    const game = parseOfferCard(elFrom(INTERNAL_CARD), BASE_URL);
    expect(game).toEqual({
      title: 'Some Game',
      platform: Platforms.PrimeGaming,
      link: PRIME_GAMING_HOME_URL,
      img: 'https://images/game.png',
    });
  });

  it('returns null when the card has no title', () => {
    const card = elFrom(`<div class="item-card__action"><a href="/x"></a></div>`);
    expect(parseOfferCard(card, BASE_URL)).toBeNull();
  });

  it('falls back to the default icon when no image is present', () => {
    const card = elFrom(`<div class="item-card__action"><a href="/x"></a><div class="item-card-details__body__primary">T</div></div>`);
    expect(parseOfferCard(card, BASE_URL)?.img).toBe('/icon/128.png');
  });

  // Amazon's card grid lazy-loads images: `src` stays blank until the card scrolls into view,
  // and the real URL is on a data-* attribute.
  it('falls back to a data-src lazy-load attribute when src is empty', () => {
    const card = elFrom(`<div class="item-card__action"><a href="/x"></a><div class="item-card-details__body__primary">T</div><img class="tw-image" data-src="https://images/lazy.png"/></div>`);
    expect(parseOfferCard(card, BASE_URL)?.img).toBe('https://images/lazy.png');
  });

  it('falls back to a data-lazy attribute when neither src nor data-src is present', () => {
    const card = elFrom(`<div class="item-card__action"><a href="/x"></a><div class="item-card-details__body__primary">T</div><img class="tw-image" data-lazy="https://images/lazy2.png"/></div>`);
    expect(parseOfferCard(card, BASE_URL)?.img).toBe('https://images/lazy2.png');
  });

  // A relative or protocol-relative src would otherwise resolve against the popup's own origin.
  it('resolves a relative image URL against the base URL', () => {
    const card = elFrom(`<div class="item-card__action"><a href="/x"></a><div class="item-card-details__body__primary">T</div><img class="tw-image" src="/images/relative.png"/></div>`);
    expect(parseOfferCard(card, BASE_URL)?.img).toBe('https://luna.amazon.com/images/relative.png');
  });
});

describe('parseInternalOffers', () => {
  it('returns only internal cards, skipping external ones', () => {
    const list = elFrom(`<div>${INTERNAL_CARD}${EXTERNAL_CARD}</div>`);
    const games = parseInternalOffers(list, BASE_URL);
    expect(games).toHaveLength(1);
    expect(games[0].title).toBe('Some Game');
  });

  it('returns an empty array when there are no offer cards', () => {
    expect(parseInternalOffers(elFrom('<div></div>'), BASE_URL)).toEqual([]);
  });
});

describe('hasPrimeMembership', () => {
  it('is true when there is no "Try Prime" button', () => {
    const doc = docFrom('<button>Sign out</button>');
    expect(hasPrimeMembership(doc)).toBe(true);
  });

  it('is false when a "Try Prime" button is present', () => {
    const doc = docFrom('<button>Try Prime</button>');
    expect(hasPrimeMembership(doc)).toBe(false);
  });

  // Luna's header wraps the label in a <p>, next to "Sign in" for a signed-out session; a
  // Prime member's header has neither.
  it("reads Luna's header markup, where the label sits inside a <p>", () => {
    expect(hasPrimeMembership(docFrom('<button><p>Sign in</p></button><button><p>Try Prime</p></button>'))).toBe(false);
    expect(hasPrimeMembership(docFrom('<button><p>Claim Games</p></button><button><p>Janez</p></button>'))).toBe(true);
  });

  // The label is translated ("Essayer Prime", ...), the attribute is the same everywhere.
  it('is false when Luna\'s "Try Prime" button is present, whatever its language', () => {
    expect(hasPrimeMembership(docFrom('<button data-a-target="try-prime-button"><p>Essayer Prime</p></button>'))).toBe(false);
    expect(hasPrimeMembership(docFrom('<button data-a-target="try-prime-button"><p>Experimente Amazon Prime</p></button>'))).toBe(false);
  });
});

describe('readAllowedExternalPlatforms', () => {
  it('enables only the platforms explicitly set to true', () => {
    const allowed = readAllowedExternalPlatforms({
      primeGamingClaimEpic: true,
      primeGamingClaimGog: false,
      primeGamingClaimAmazonGames: true,
      primeGamingClaimLegacy: true,
    });
    expect([...allowed].sort()).toEqual(['AmazonGames', 'Epic', 'Legacy']);
  });

  // Every live offer goes to some store, so Prime Gaming with nothing picked would claim
  // nothing. Amazon Games App needs no other account, so it starts on.
  it('enables only Amazon Games App on a fresh install (no keys stored)', () => {
    expect([...readAllowedExternalPlatforms({})]).toEqual(['AmazonGames']);
  });

  it('keeps Amazon Games App off once the user turned it off', () => {
    expect(readAllowedExternalPlatforms({ primeGamingClaimAmazonGames: false }).size).toBe(0);
  });
});

describe('findGetGameButton', () => {
  // The label is localized ("Spiel holen" in German) but the attribute is not.
  it('finds the claim button by its data-a-target in any language', () => {
    const doc = docFrom('<button>Play</button><button data-a-target="buy-box_call-to-action">Spiel holen</button>');
    expect(findGetGameButton(doc)?.textContent).toBe('Spiel holen');
  });

  it('falls back to the English "Get game" label without the attribute', () => {
    const doc = docFrom('<button>Play</button><button>Get game</button>');
    expect(findGetGameButton(doc)?.textContent).toBe('Get game');
  });

  it('returns null when there is no claim button', () => {
    expect(findGetGameButton(docFrom('<button>Play</button>'))).toBeNull();
  });
});

describe('readOfferTitle', () => {
  it('reads the trimmed h1', () => {
    expect(readOfferTitle(docFrom('<h1>  WarBreeds </h1>'))).toBe('WarBreeds');
  });

  it('returns undefined without a usable h1', () => {
    expect(readOfferTitle(docFrom('<h1>  </h1>'))).toBeUndefined();
    expect(readOfferTitle(docFrom('<p>WarBreeds</p>'))).toBeUndefined();
  });
});

const CARD_WITH_CLAIM_BUTTON = `
<div class="item-card__action">
  <div class="item-card-details__body__primary">Some Game</div>
  <button data-a-target="FGWPOffer" class="tw-button">Claim</button>
</div>`;

// An external offer links to a details page (/claims/{slug}/dp/{itemId}?ingress=amzn). Cards
// name the platform only in that href's slug suffix, never in an icon, alt or label.
const EPIC_EXTERNAL_CARD = `
<div class="item-card__action">
  <a data-a-target="FGWPOffer" href="/claims/space-grunts-epic/dp/amzn1.pg.item.dbfe54c6?ingress=amzn">
    <img class="tw-image" src="https://images/space-grunts.png"/>
  </a>
  <div class="item-card-details__body__primary">Space Grunts</div>
</div>`;

const GOG_EXTERNAL_CARD = `
<div class="item-card__action">
  <a data-a-target="FGWPOffer" href="/claims/weakless-gog/dp/amzn1.pg.item.aaa?ingress=amzn">
    <img class="tw-image" src="https://images/weakless.png"/>
  </a>
  <div class="item-card-details__body__primary">Weakless</div>
</div>`;

describe('primeGameAccessToggle', () => {
  it("maps a store-linked offer to its redeem store's toggle", () => {
    expect(primeGameAccessToggle('https://luna.amazon.com/claims/weakless-gog/dp/amzn1.pg.item.1?ingress=amzn')).toBe('primeGamingClaimGog');
    expect(primeGameAccessToggle('https://luna.amazon.com/claims/doom-eternal-microsoft/dp/amzn1.pg.item.2')).toBe('primeGamingClaimWindows');
  });

  it('maps an internal offer (the shared claims page) to Prime Gaming itself', () => {
    expect(primeGameAccessToggle(PRIME_GAMING_HOME_URL)).toBe('primeGamingCheck');
  });
});

describe('detectExternalPlatform', () => {
  it('detects Epic from the claim href\'s slug suffix', () => {
    expect(detectExternalPlatform('/claims/space-grunts-epic/dp/amzn1.pg.item.dbfe54c6?ingress=amzn')).toBe('Epic');
  });

  it('detects GOG from the claim href\'s slug suffix', () => {
    expect(detectExternalPlatform('/claims/weakless-gog/dp/amzn1.pg.item.aaa?ingress=amzn')).toBe('GOG');
  });

  it('detects Windows from the claim href\'s slug suffix', () => {
    expect(detectExternalPlatform('/claims/doom-eternal-microsoft/dp/amzn1.pg.item.bbb?ingress=amzn')).toBe('Windows');
  });

  it('works against a full absolute URL, not just a path', () => {
    expect(detectExternalPlatform('https://luna.amazon.com/claims/drop-duchy-epic/dp/amzn1.pg.item.ccc?ingress=amzn')).toBe('Epic');
  });

  // "-aga" is Amazon's own Amazon Games App library.
  it('detects the Amazon Games App from the claim href\'s slug suffix', () => {
    expect(detectExternalPlatform('/claims/havendock-aga/dp/amzn1.pg.item.ddd?ingress=amzn')).toBe('AmazonGames');
  });

  // "-legacy" offers are redeemed with a code on Legacy Games.
  it('detects Legacy Games from the claim href\'s slug suffix', () => {
    expect(detectExternalPlatform('/claims/the-da-vinci-cryptex-legacy/dp/amzn1.pg.item.6cd3?ingress=amzn')).toBe('Legacy');
  });

  it('returns null for an unsupported platform suffix', () => {
    expect(detectExternalPlatform('/claims/some-game-ubisoft/dp/amzn1.pg.item.eee?ingress=amzn')).toBeNull();
  });

  it('returns null when the href has no /claims/ segment at all', () => {
    expect(detectExternalPlatform('/home')).toBeNull();
  });
});

describe('parseExternalOfferCard', () => {
  it('resolves the relative claims-page href against the given base URL', () => {
    const game = parseExternalOfferCard(elFrom(EPIC_EXTERNAL_CARD), 'https://luna.amazon.com/home');
    expect(game).toEqual({
      title: 'Space Grunts',
      platform: Platforms.PrimeGaming,
      link: 'https://luna.amazon.com/claims/space-grunts-epic/dp/amzn1.pg.item.dbfe54c6?ingress=amzn',
      img: 'https://images/space-grunts.png',
    });
  });

  it('returns null when the card has no title', () => {
    const card = elFrom('<div class="item-card__action"><a href="/x"></a></div>');
    expect(parseExternalOfferCard(card, 'https://luna.amazon.com/home')).toBeNull();
  });

  it('resolves a relative image URL against the base URL', () => {
    const card = elFrom(`<div class="item-card__action"><a href="/x"></a><div class="item-card-details__body__primary">T</div><img class="tw-image" src="/images/relative.png"/></div>`);
    expect(parseExternalOfferCard(card, 'https://luna.amazon.com/home')?.img).toBe('https://luna.amazon.com/images/relative.png');
  });
});

describe('parseExternalOffers', () => {
  const LIST_HTML = `<div>${INTERNAL_CARD}${EPIC_EXTERNAL_CARD}${GOG_EXTERNAL_CARD}</div>`;

  it('returns only external cards matching an allowed platform', () => {
    const games = parseExternalOffers(
      elFrom(LIST_HTML),
      new Set(['Epic']),
      'https://luna.amazon.com/home'
    );
    expect(games.map((g) => g.title)).toEqual(['Space Grunts']);
  });

  it('returns cards for every allowed platform', () => {
    const games = parseExternalOffers(
      elFrom(LIST_HTML),
      new Set(['Epic', 'GOG']),
      'https://luna.amazon.com/home'
    );
    expect(games.map((g) => g.title).sort()).toEqual(['Space Grunts', 'Weakless']);
  });

  it('returns nothing when no platform is allowed (opt-in default)', () => {
    expect(parseExternalOffers(elFrom(LIST_HTML), new Set(), 'https://luna.amazon.com/home')).toEqual([]);
  });

  it('never includes internal offers, even if somehow allowed', () => {
    const games = parseExternalOffers(
      elFrom(LIST_HTML),
      new Set(['Epic', 'GOG', 'Windows']),
      'https://luna.amazon.com/home'
    );
    expect(games.some((g) => g.title === 'Some Game')).toBe(false);
  });
});

describe('isOfferDetailsPage', () => {
  it('is true for a confirmed live claims-details path', () => {
    expect(isOfferDetailsPage('/claims/space-grunts-chrono-shard-epic/dp/amzn1.pg.item.dbfe54c6-6298-46ec-808d-49d3915b9734')).toBe(true);
  });

  it('is false for the offer-list home path', () => {
    expect(isOfferDetailsPage('/claims/home')).toBe(false);
  });
});

describe('claimExternalOfferPage', () => {
  const DETAILS_URL = 'https://luna.amazon.com/claims/space-grunts-epic/dp/amzn1.pg.item.abc?ingress=amzn';

  it('returns "claimed" once the "Get game" button disappears (already linked)', async () => {
    let buttonGone = false;
    const button = document.createElement('button');
    const clickFn = vi.fn();
    let calls = 0;
    const waitFn = vi.fn(async () => {
      calls++;
      if (calls === 1) buttonGone = true;
    });

    const outcome = await claimExternalOfferPage(
      () => (buttonGone ? null : button),
      clickFn,
      waitFn,
      () => DETAILS_URL,
    );

    expect(outcome).toBe('claimed');
    expect(clickFn).toHaveBeenCalledWith(button);
  });

  // A successful claim routes to the offer's own ".../details" sub-page ("Success, ...")
  // instead of updating in place.
  it('returns "claimed" when the URL changes to the offer\'s /details success page', async () => {
    let url = DETAILS_URL;
    const button = document.createElement('button');
    const waitFn = vi.fn(async () => {
      url = 'https://luna.amazon.com/claims/space-grunts-epic/dp/amzn1.pg.item.abc/details?ingress=amzn';
    });

    const outcome = await claimExternalOfferPage(() => button, vi.fn(), waitFn, () => url);

    expect(outcome).toBe('claimed');
  });

  it('returns "link-required" when the URL changes away from the details page (not linked)', async () => {
    let url = DETAILS_URL;
    const button = document.createElement('button');
    const waitFn = vi.fn(async () => {
      url = 'https://www.amazon.com/ap/oa?client_id=epic-games';
    });

    const outcome = await claimExternalOfferPage(() => button, vi.fn(), waitFn, () => url);

    expect(outcome).toBe('link-required');
  });

  // The header's login signal renders ~300ms before the "Get game" button, so the button is
  // often absent on the first look.
  it('waits for a "Get game" button that renders after the first lookup', async () => {
    const button = document.createElement('button');
    const clickFn = vi.fn();
    let lookups = 0;
    let clicked = false;
    clickFn.mockImplementation(() => { clicked = true; });

    const outcome = await claimExternalOfferPage(
      () => {
        lookups++;
        if (clicked) return null;
        return lookups >= 3 ? button : null;
      },
      clickFn,
      vi.fn(async () => {}),
      () => DETAILS_URL,
    );

    expect(clickFn).toHaveBeenCalledWith(button);
    expect(outcome).toBe('claimed');
  });

  // A collected offer still renders "Get game", disabled: clicking it does nothing, so it must
  // not count as a claim attempt that then times out.
  it('returns "already-claimed" without clicking when the "Get game" button is disabled', async () => {
    const button = document.createElement('button');
    button.disabled = true;
    const clickFn = vi.fn();

    const outcome = await claimExternalOfferPage(() => button, clickFn, vi.fn(async () => {}), () => DETAILS_URL);

    expect(outcome).toBe('already-claimed');
    expect(clickFn).not.toHaveBeenCalled();
  });

  it('returns "failed" without clicking when no "Get game" button is found', async () => {
    const clickFn = vi.fn();
    const outcome = await claimExternalOfferPage(() => null, clickFn, vi.fn(async () => {}), () => DETAILS_URL);

    expect(outcome).toBe('failed');
    expect(clickFn).not.toHaveBeenCalled();
  });

  it('returns "failed" when neither signal appears before the timeout', async () => {
    const button = document.createElement('button');
    const outcome = await claimExternalOfferPage(
      () => button,
      vi.fn(),
      vi.fn(async () => {}),
      () => DETAILS_URL,
      20,
      5,
    );

    expect(outcome).toBe('failed');
  });
});

// A collected card (internal or external) carries a <p>Collected</p> marker next to its title.
const COLLECTED_EXTERNAL_CARD = `
<div class="item-card__action">
  <a data-a-target="FGWPOffer" href="/claims/rims-racing-epic/dp/amzn1.pg.item.2cf?ingress=amzn">
    <img class="tw-image" src="https://images/rims.png"/>
  </a>
  <div class="item-card-details__body__primary">RiMS Racing</div>
  <p>Collected</p>
</div>`;

describe('isCollectedOfferCard', () => {
  it('is true when the card shows the "Collected" marker', () => {
    expect(isCollectedOfferCard(elFrom(COLLECTED_EXTERNAL_CARD))).toBe(true);
  });

  // Luna's own label (core.locales.<lang>.js, smc-item-card-claim-status-collected). It has
  // no Chinese or Vietnamese locale: those accounts see the English one.
  it.each(['Récupéré', 'Obtenido', 'Coletado', 'Recolhido', 'Eingesammelt', '入手済み'])(
      'is true when the card shows Luna\'s "%s" marker', (label) => {
    expect(isCollectedOfferCard(elFrom(COLLECTED_EXTERNAL_CARD.replace('Collected', label)))).toBe(true);
  });

  it('is false for a translated "Claim game" label', () => {
    expect(isCollectedOfferCard(elFrom(COLLECTED_EXTERNAL_CARD.replace('Collected', 'Récupérer le jeu')))).toBe(false);
  });

  it('is false for an unclaimed card', () => {
    expect(isCollectedOfferCard(elFrom(EXTERNAL_CARD))).toBe(false);
  });
});

// Filtering only unseen titles made every "Claim now" reopen each collected external offer.
describe('excludeCollectedOffers', () => {
  const offer = (title: string): FreeGame => ({
    title,
    platform: Platforms.PrimeGaming,
    link: `https://luna.amazon.com/claims/${title}/dp/x`,
    img: '/icon/128.png',
  });

  it('drops games whose card on the offer list is marked collected', () => {
    const offerList = elFrom(`<div>${EXTERNAL_CARD}${COLLECTED_EXTERNAL_CARD}</div>`);

    expect(excludeCollectedOffers([offer('Other Game'), offer('RiMS Racing')], offerList))
      .toEqual([offer('Other Game')]);
  });

  // Two cards can share a title (e.g. re-listed offers); one being collected
  // must not drop the other, unclaimed one.
  it('keeps a title that also has an uncollected card', () => {
    const uncollectedTwin = EXTERNAL_CARD.replace('Other Game', 'RiMS Racing');
    const offerList = elFrom(`<div>${COLLECTED_EXTERNAL_CARD}${uncollectedTwin}</div>`);

    expect(excludeCollectedOffers([offer('RiMS Racing')], offerList)).toEqual([offer('RiMS Racing')]);
  });

  it('keeps everything when nothing is collected', () => {
    const offerList = elFrom(`<div>${INTERNAL_CARD}${EXTERNAL_CARD}</div>`);

    expect(excludeCollectedOffers([offer('Some Game'), offer('Other Game')], offerList))
      .toEqual([offer('Some Game'), offer('Other Game')]);
  });
});

describe('extractRedeemCode', () => {
  // A GOG redeem code is one contiguous uppercase alphanumeric string, no separators.
  it('extracts a contiguous uppercase alphanumeric redeem code from the page text', () => {
    const doc = docFrom('<div class="code-panel"><p>Your code:</p><p>YRXG7D62AF07ADCE5B</p></div>');
    expect(extractRedeemCode(doc)).toBe('YRXG7D62AF07ADCE5B');
  });

  // The post-claim /details page shows the code only as a readonly input's value (not text
  // content), alongside a hidden csrf input.
  it('extracts the code from a readonly input value, ignoring hidden inputs', () => {
    const doc = docFrom(
      '<input type="hidden" name="csrf-key" value="ABCDEF1234567890XY">' +
      '<h1>Success, you received a code to redeem DOOM.</h1>' +
      '<input type="text" readonly value="TKT86D6B64FBD15B97">'
    );
    expect(extractRedeemCode(doc)).toBe('TKT86D6B64FBD15B97');
  });

  it('returns null when no code-like pattern is present', () => {
    const doc = docFrom('<div>Thanks for claiming Some Game!</div>');
    expect(extractRedeemCode(doc)).toBeNull();
  });

  // The Luna item id (amzn1.pg.item.<lowercase-hex-uuid>) is on every details page; the
  // pattern must not take it for the redeem code, which GOG issues in uppercase.
  it('does not match a lowercase UUID-style item id', () => {
    const doc = docFrom('<div>amzn1.pg.item.dbfe54c6-6298-46ec-808d-49d3915b9734</div>');
    expect(extractRedeemCode(doc)).toBeNull();
  });

  it('does not match a plain all-caps word (needs both a letter and a digit)', () => {
    const doc = docFrom('<div>CONGRATULATIONS</div>');
    expect(extractRedeemCode(doc)).toBeNull();
  });

  it('does not match a pure number (needs both a letter and a digit)', () => {
    const doc = docFrom('<div>1234567890123456</div>');
    expect(extractRedeemCode(doc)).toBeNull();
  });

  it('returns the first match when multiple code-like strings are present', () => {
    const doc = docFrom('<div>YRXG7D62AF07ADCE5B first, then AB12CD34EF56GH78IJ second</div>');
    expect(extractRedeemCode(doc)).toBe('YRXG7D62AF07ADCE5B');
  });

  // Microsoft codes (from a real DOOM Eternal claim) are hyphen-grouped, unlike GOG's, and a
  // group may be all letters ("WXJKR" here).
  it('extracts a hyphen-grouped Windows/Xbox redeem code', () => {
    const doc = docFrom('<p>Your code: "DF3FX-WWG3M-WXJKR-94Q6K-H2RMZ"</p>');
    expect(extractRedeemCode(doc)).toBe('DF3FX-WWG3M-WXJKR-94Q6K-H2RMZ');
  });

  // Legacy Games codes are three hyphenated groups of five, shown in the same readonly inputs.
  it('extracts a three-group Legacy Games code from the details page inputs', () => {
    const doc = docFrom(`
      <p>Success, you received a code to redeem The Da Vinci Cryptex.</p>
      <input type="text" readonly value="318NG-31VCU-SK083"><input type="text" name="copy-button" readonly value="318NG-31VCU-SK083">
      <button>Copy code</button>`);
    expect(extractRedeemCode(doc)).toBe('318NG-31VCU-SK083');
  });

  it('extracts a Legacy Games code from text that runs straight into "Copy code"', () => {
    expect(extractRedeemCode(docFrom('<p>318NG-31VCU-SK083Copy code</p>'))).toBe('318NG-31VCU-SK083');
  });

  // Longer codes are tried first, so a Windows code is never cut to three groups.
  it('still reads all five groups of a Windows code', () => {
    expect(extractRedeemCode(docFrom('<p>DF3FX-WWG3M-WXJKR-94Q6K-H2RMZ</p>'))).toBe('DF3FX-WWG3M-WXJKR-94Q6K-H2RMZ');
  });

  it('does not match two hyphenated groups', () => {
    expect(extractRedeemCode(docFrom('<p>ABCDE-12345</p>'))).toBeNull();
  });

  it('does not match a lowercase-hex, differently-grouped item id as a Windows code', () => {
    const doc = docFrom('<div>amzn1.pg.item.1c490f2e-c698-4077-94a6-6a69c98945e2</div>');
    expect(extractRedeemCode(doc)).toBeNull();
  });

  // The "Copy code" button text runs into the code in flattened textContent ("...H2RMZCopy
  // code"), where a trailing \b sees no boundary between "Z" and "C".
  it('extracts a Windows code even when immediately followed by more letters with no separator', () => {
    const doc = docFrom('<p>Your code: DF3FX-WWG3M-WXJKR-94Q6K-H2RMZ</p><button>Copy code</button>');
    expect(extractRedeemCode(doc)).toBe('DF3FX-WWG3M-WXJKR-94Q6K-H2RMZ');
  });
});

describe('claimOfferCard', () => {
  it('returns "already-claimed" without clicking when the collected marker is already present', async () => {
    const card = elFrom(CARD_WITH_CLAIM_BUTTON);
    const collected = card.ownerDocument.createElement('p');
    collected.textContent = 'Collected';
    card.appendChild(collected);

    const clickFn = vi.fn();
    const waitFn = vi.fn(async () => {});

    const outcome = await claimOfferCard(card, clickFn, waitFn);

    expect(outcome).toBe('already-claimed');
    // A card claimed on a previous run must be left alone, not re-clicked and
    // miscounted as freshly claimed every run.
    expect(clickFn).not.toHaveBeenCalled();
    expect(waitFn).not.toHaveBeenCalled();
  });

  it('returns "claimed" once the collected marker appears after a few polls', async () => {
    const card = elFrom(CARD_WITH_CLAIM_BUTTON);
    const clickFn = vi.fn();
    let calls = 0;
    const waitFn = vi.fn(async () => {
      calls++;
      if (calls === 2) {
        const collected = card.ownerDocument.createElement('p');
        collected.textContent = 'Collected';
        card.appendChild(collected);
      }
    });

    const outcome = await claimOfferCard(card, clickFn, waitFn, 5_000, 250);

    expect(outcome).toBe('claimed');
    expect(waitFn).toHaveBeenCalledTimes(2);
  });

  it('returns "failed" when the collected marker never appears before the timeout', async () => {
    const card = elFrom(CARD_WITH_CLAIM_BUTTON);
    const clickFn = vi.fn();
    const waitFn = vi.fn(async () => {});

    // waitFn never changes the DOM, so the poll loop must run out the deadline and fail.
    const outcome = await claimOfferCard(card, clickFn, waitFn, 20, 5);

    expect(outcome).toBe('failed');
    expect(clickFn).toHaveBeenCalledTimes(1);
  });

  it('returns "failed" without clicking when the card has no claim button', async () => {
    const card = elFrom('<div class="item-card__action"><p>No button here</p></div>');
    const clickFn = vi.fn();
    const waitFn = vi.fn(async () => {});

    const outcome = await claimOfferCard(card, clickFn, waitFn);

    expect(outcome).toBe('failed');
    expect(clickFn).not.toHaveBeenCalled();
    expect(waitFn).not.toHaveBeenCalled();
  });
});

// The popup's list is written before the claim tabs run, so without this a just-claimed
// offer shows as unclaimed until the next check.
describe('markPrimeGameClaimed', () => {
  const LINK = 'https://luna.amazon.com/claims/warbreeds-gog/dp/amzn1.pg.item.886d';
  const games: FreeGame[] = [
    { title: 'WarBreeds', platform: Platforms.PrimeGaming, link: LINK, img: '', claimed: false },
    { title: 'Conarium', platform: Platforms.PrimeGaming, link: 'https://luna.amazon.com/claims/conarium-gog/dp/amzn1.pg.item.82e2', img: '', claimed: false },
  ];

  it('marks the offer whose claim page this is, from its /details success page too', () => {
    const updated = markPrimeGameClaimed(games, `${LINK}/details?ingress=amzn`);
    expect(updated.map((game) => game.claimed)).toEqual([true, false]);
  });

  it('returns a new list and leaves the original untouched', () => {
    const updated = markPrimeGameClaimed(games, LINK);
    expect(updated).not.toBe(games);
    expect(games[0].claimed).toBe(false);
  });

  it('leaves the list as it was when no offer matches', () => {
    expect(markPrimeGameClaimed(games, 'https://luna.amazon.com/claims/hue-epic/dp/x').map((game) => game.claimed))
        .toEqual([false, false]);
  });
});

describe('cardsToClaim', () => {
  const card = (title: string) => elFrom(INTERNAL_CARD.replace('Some Game', title)) as HTMLElement;
  const cards = [card('First'), elFrom(EXTERNAL_CARD) as HTMLElement, card('Second')];
  const titles = (picked?: string[]) => cardsToClaim(cards, picked)
    .map((element) => element.querySelector('.item-card-details__body__primary')?.textContent);

  it('claims every internal card when no titles were picked', () => {
    expect(titles()).toEqual(['First', 'Second']);
  });

  it('claims only the picked titles, never an external card', () => {
    expect(titles(['Second', 'Other Game'])).toEqual(['Second']);
  });

  it('claims nothing for an empty pick', () => {
    expect(titles([])).toEqual([]);
  });
});

describe('readPickedTitles', () => {
  it('reads a claim message without titles as every offer', () => {
    expect(readPickedTitles(undefined)).toBeUndefined();
    expect(readPickedTitles({})).toBeUndefined();
  });

  it('keeps only text, and picks none when the titles do not read', () => {
    expect(readPickedTitles({ titles: ['First', 3] })).toEqual(['First']);
    expect(readPickedTitles({ titles: 'First' })).toEqual([]);
  });
});
