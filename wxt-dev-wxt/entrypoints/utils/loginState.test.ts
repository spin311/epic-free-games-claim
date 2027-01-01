import { describe, it, expect, beforeEach } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { Platforms } from '@/entrypoints/enums/platforms';
import { getStorageItem } from '@/entrypoints/hooks/useStorage';
import {
  LOGIN_STATE_KEYS,
  readEpicLoginState,
  readSteamLoginState,
  readIndieGalaLoginState,
  openPrimeAccountMenu,
  readPrimeGamingLoginState,
  readLoginState,
  detectLoginState,
  recordLoginState,
  recordSignInFromPage,
  isSignInRecheckDue,
} from './loginState';

function docFrom(html: string): Document {
  const parsed = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  return parsed;
}

describe('readEpicLoginState', () => {
  it('is true when the nav reports a signed-in session', () => {
    const doc = docFrom('<egs-navigation isloggedin="true"></egs-navigation>');
    expect(readEpicLoginState(doc)).toBe(true);
  });

  it('is false when the nav reports a signed-out session', () => {
    const doc = docFrom('<egs-navigation isloggedin="false"></egs-navigation>');
    expect(readEpicLoginState(doc)).toBe(false);
  });

  it('is null while the nav exists but has not hydrated the attribute yet', () => {
    const doc = docFrom('<egs-navigation></egs-navigation>');
    expect(readEpicLoginState(doc)).toBeNull();
  });

  it('is null when the nav is absent entirely', () => {
    const doc = docFrom('<div>no nav here</div>');
    expect(readEpicLoginState(doc)).toBeNull();
  });

  // #159: the /site/ page a claim tab ended on said signed out between two claims.
  it("is null on a /site/ page, whatever its nav says", () => {
    const doc = docFrom('<egs-navigation isloggedin="false"></egs-navigation>');
    Object.defineProperty(doc, 'location', { value: new URL('https://store.epicgames.com/site/en-US/p/horn-android-5df7e3') });
    expect(readEpicLoginState(doc)).toBeNull();
  });
});

describe('readSteamLoginState', () => {
  it('is true when the account pulldown is present', () => {
    const doc = docFrom('<div id="global_actions"><div id="account_pulldown">me</div></div>');
    expect(readSteamLoginState(doc)).toBe(true);
  });

  it('is false when the header rendered without an account pulldown', () => {
    const doc = docFrom('<div id="global_actions"><a href="/login">Login</a></div>');
    expect(readSteamLoginState(doc)).toBe(false);
  });

  it('is null when the header itself has not rendered', () => {
    const doc = docFrom('<div>no header here</div>');
    expect(readSteamLoginState(doc)).toBeNull();
  });
});

describe('readIndieGalaLoginState', () => {
  it('is false when the signed-out marker is present', () => {
    const doc = docFrom('<div class="header-top-user"><div class="header-top-notlogged">Login</div></div>');
    expect(readIndieGalaLoginState(doc)).toBe(false);
  });

  it('is true when the container is present without the signed-out marker', () => {
    const doc = docFrom('<div class="header-top-user"><div class="header-top-logged">Me</div></div>');
    expect(readIndieGalaLoginState(doc)).toBe(true);
  });

  it('is null when the header has not rendered yet', () => {
    const doc = docFrom('<div>no header here</div>');
    expect(readIndieGalaLoginState(doc)).toBeNull();
  });

  // www.indiegala.com serves the user menu as .not-logged to everyone; its own script swaps in
  // .logged once /ajax/user/get-data says the visitor is signed in.
  it('is true on the main site once the signed-in menu has rendered', () => {
    const doc = docFrom('<li id="main-menu-user"><div class="logged"><a href="/library">me</a></div></li>');
    expect(readIndieGalaLoginState(doc)).toBe(true);
  });

  it('is null on the main site while only the served signed-out menu is there', () => {
    const doc = docFrom('<li id="main-menu-user"><div class="not-logged"><a href="/login">LOGIN</a></div></li>');
    expect(readIndieGalaLoginState(doc)).toBeNull();
  });
});

describe('openPrimeAccountMenu', () => {
  const phonePage = (entry: string) => {
    const doc = docFrom('<button data-a-target="amazon-dropdown-header-interactable"></button><div id="menu"></div>');
    const menu = doc.querySelector('#menu')!;
    doc.querySelector('button')!.addEventListener('click', () => {
      menu.innerHTML = menu.innerHTML ? '' : `<button data-a-target="${entry}">x</button>`;
    });
    return doc;
  };

  it.each([['user-dropdown__sign-out', true], ['user-dropdown__sign-in', false]])('shows the session on a phone: %s', async (entry, isSignedIn) => {
    const doc = phonePage(entry);
    expect(readPrimeGamingLoginState(doc)).toBeNull();
    const close = await openPrimeAccountMenu(doc);
    expect(readPrimeGamingLoginState(doc)).toBe(isSignedIn);
    close();
    expect(doc.querySelector('#menu')!.innerHTML).toBe('');
  });

  it('leaves the menu alone where the page shows the session itself', async () => {
    const doc = phonePage('user-dropdown__sign-in');
    doc.body.append(docFrom('<span data-a-target="user-dropdown-first-name-text">Jane</span>').body.firstChild!);
    (await openPrimeAccountMenu(doc))();
    expect(doc.querySelector('#menu')!.innerHTML).toBe('');
  });
});

describe('readPrimeGamingLoginState', () => {
  it('is true when the user dropdown is present', () => {
    const doc = docFrom('<span data-a-target="user-dropdown-first-name-text">Jane</span>');
    expect(readPrimeGamingLoginState(doc)).toBe(true);
  });

  it('is false when a "Sign in" button is present', () => {
    const doc = docFrom('<button>Sign in</button>');
    expect(readPrimeGamingLoginState(doc)).toBe(false);
  });

  // Luna translates the label ("Se connecter", "Fazer login", ...) but keeps this attribute.
  it('is false when Luna\'s sign-in button is present, whatever its language', () => {
    const doc = docFrom('<button data-a-target="sign-in-button"><p>Se connecter</p></button>');
    expect(readPrimeGamingLoginState(doc)).toBe(false);
  });

  it('is null when neither signal has rendered yet', () => {
    const doc = docFrom('<div>loading…</div>');
    expect(readPrimeGamingLoginState(doc)).toBeNull();
  });
});

describe('readLoginState', () => {
  it('dispatches to the Epic reader', () => {
    const doc = docFrom('<egs-navigation isloggedin="true"></egs-navigation>');
    expect(readLoginState(Platforms.Epic, doc)).toBe(true);
  });

  it('dispatches to the Steam reader', () => {
    const doc = docFrom('<div id="global_actions"><div id="account_pulldown"></div></div>');
    expect(readLoginState(Platforms.Steam, doc)).toBe(true);
  });

  it('dispatches to the IndieGala reader', () => {
    const doc = docFrom('<div class="header-top-user"><div class="header-top-logged">Me</div></div>');
    expect(readLoginState(Platforms.IndieGala, doc)).toBe(true);
  });

  it('dispatches to the PrimeGaming reader', () => {
    const doc = docFrom('<span data-a-target="user-dropdown-first-name-text">Jane</span>');
    expect(readLoginState(Platforms.PrimeGaming, doc)).toBe(true);
  });

  it('does not confuse one platform signal for the other', () => {
    const doc = docFrom('<div id="global_actions"><div id="account_pulldown"></div></div>');
    expect(readLoginState(Platforms.Epic, doc)).toBeNull();
  });
});

describe('detectLoginState', () => {
  it('returns immediately once the signal is readable', async () => {
    const doc = docFrom('<egs-navigation isloggedin="false"></egs-navigation>');
    expect(await detectLoginState(Platforms.Epic, doc, 1_000)).toBe(false);
  });

  it('resolves to null after the timeout when no signal ever appears', async () => {
    const doc = docFrom('<div>nothing</div>');
    expect(await detectLoginState(Platforms.Epic, doc, 10)).toBeNull();
  });

  it('picks up a signal that appears after the first poll', async () => {
    const doc = docFrom('<div>nothing</div>');
    setTimeout(() => {
      const nav = doc.createElement('egs-navigation');
      nav.setAttribute('isloggedin', 'true');
      doc.body.appendChild(nav);
    }, 20);
    expect(await detectLoginState(Platforms.Epic, doc, 2_000)).toBe(true);
  });
});

describe('recordLoginState', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('persists a positive result under the platform key', async () => {
    await recordLoginState(Platforms.Steam, true);
    expect(await getStorageItem(LOGIN_STATE_KEYS[Platforms.Steam])).toBe(true);
  });

  it('persists a negative result under the platform key', async () => {
    await recordLoginState(Platforms.Epic, false);
    expect(await getStorageItem(LOGIN_STATE_KEYS[Platforms.Epic])).toBe(false);
  });

  it('leaves the last known state untouched when the read was inconclusive', async () => {
    await recordLoginState(Platforms.Epic, true);
    await recordLoginState(Platforms.Epic, null);
    expect(await getStorageItem(LOGIN_STATE_KEYS[Platforms.Epic])).toBe(true);
  });

  it('writes nothing at all for an inconclusive read on a fresh install', async () => {
    await recordLoginState(Platforms.Steam, null);
    expect(await getStorageItem(LOGIN_STATE_KEYS[Platforms.Steam])).toBeNull();
  });

  it('uses distinct keys per platform', () => {
    const keys = Object.values(Platforms).map((platform) => LOGIN_STATE_KEYS[platform]);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('has a key for every platform, including GOG', () => {
    for (const platform of Object.values(Platforms)) {
      expect(LOGIN_STATE_KEYS[platform]).toBeTruthy();
    }
  });

  // GOG's content script records its state from the API's 401, so the DOM must stay inconclusive
  // rather than fall through to Steam's selectors.
  it('reports no DOM signal for GOG instead of applying another store\'s selectors', () => {
    const doc = new DOMParser().parseFromString(
      '<div id="global_actions"><div id="account_pulldown"></div></div>',
      'text/html'
    );
    expect(readLoginState(Platforms.GOG, doc)).toBeNull();
  });
});

// A Luna page the user opens may show the session the background's lookup can't see. A signed-out .com page
// proves nothing when the session is on the country's site, so only a sign-in is recorded.
describe('recordSignInFromPage', () => {
  const SIGNED_IN = '<span data-a-target="user-dropdown-first-name-text">Ana</span>';
  const SIGNED_OUT = '<button data-a-target="sign-in-button">Sign in</button>';

  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('records a sign-in the page shows', async () => {
    await recordLoginState(Platforms.PrimeGaming, false);

    await recordSignInFromPage(Platforms.PrimeGaming, docFrom(SIGNED_IN), 10);

    expect(await getStorageItem(LOGIN_STATE_KEYS[Platforms.PrimeGaming])).toBe(true);
  });

  it('leaves a known sign-in alone on a page that shows signed out', async () => {
    await recordLoginState(Platforms.PrimeGaming, true);

    await recordSignInFromPage(Platforms.PrimeGaming, docFrom(SIGNED_OUT), 10);

    expect(await getStorageItem(LOGIN_STATE_KEYS[Platforms.PrimeGaming])).toBe(true);
  });

  it('writes nothing for a page that shows neither', async () => {
    await recordSignInFromPage(Platforms.PrimeGaming, docFrom('<div>loading</div>'), 10);

    expect(await getStorageItem(LOGIN_STATE_KEYS[Platforms.PrimeGaming])).toBeNull();
  });
});

describe('isSignInRecheckDue', () => {
  const now = new Date('2026-12-20T16:00:00.000Z');

  it('is due 12 hours after the last check, not before', () => {
    expect(isSignInRecheckDue('2026-12-20T04:00:00.000Z', now)).toBe(true);
    expect(isSignInRecheckDue('2026-12-20T04:00:01.000Z', now)).toBe(false);
  });

  it('is due with no readable check time', () => {
    expect(isSignInRecheckDue(null, now)).toBe(true);
    expect(isSignInRecheckDue('soon', now)).toBe(true);
    expect(isSignInRecheckDue(42, now)).toBe(true);
  });

  // A clock set back would otherwise hold every check until that time came round again.
  it('is due when the last check reads as later than now', () => {
    expect(isSignInRecheckDue('2027-03-01T00:00:00.000Z', now)).toBe(true);
  });
});
