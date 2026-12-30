import { readFileSync } from 'node:fs';
import { type FakeStore, html, json, redirect, type StoreReply } from './storeServer';

export const EPIC_GAME = { slug: 'offline-quest-a1b2c3', title: 'Offline Quest' };

// "oneAccount", "twoAccounts": signed out, with accounts remembered on Epic's "Welcome back" page.
// "captcha": the order waits until `solveCaptcha`. "securityCheck": the product page is Cloudflare's until
// `passSecurityCheck`. "repriced": the free order's button turns into a paid one once clicked. "limit": the order is refused with
// Epic's free-game limit message. "translated": a German product page and a Swedish
// checkout, whose words only the checkout's own messages name, with the EU consent after the order.
export type EpicMode = 'free' | 'translated' | 'paid' | 'repriced' | 'limit' | 'captcha' | 'securityCheck' | 'signedOut' | 'owned' | 'oneAccount' | 'twoAccounts';

export interface EpicStore extends FakeStore {
  orders: string[];
  signIns: string[];
  solveCaptcha(): void;
  passSecurityCheck(): void;
}

const CHECKOUT = readFileSync(
  new URL('../../entrypoints/tests/fixtures/epic-checkout/ar-usd-weekly-free-security-check-free.html', import.meta.url), 'utf8',
);
const DAY_MS = 24 * 3600_000;
const FREE_LABEL = 'Add to library';
const SWEDISH = { 'add.to.library': 'Lägg till i biblioteket', 'pay.now': 'Betala nu', 'i.accept': 'Jag godkänner' };

function freeGamesFeed(): StoreReply {
  const offer = {
    startDate: new Date(Date.now() - DAY_MS).toISOString(),
    endDate: new Date(Date.now() + 5 * DAY_MS).toISOString(),
    discountSetting: { discountPercentage: 0 },
  };
  return json({ data: { Catalog: { searchStore: { elements: [{
    title: EPIC_GAME.title,
    description: 'A game that exists only in the offline tests.',
    offerType: 'BASE_GAME',
    categories: [{ path: 'games' }],
    catalogNs: { mappings: [{ pageSlug: EPIC_GAME.slug }] },
    keyImages: [],
    price: { totalPrice: { discountPrice: 0, originalPrice: 1999 } },
    promotions: { promotionalOffers: [{ promotionalOffers: [offer] }], upcomingPromotionalOffers: [] },
  }] } } } });
}

function productPage(isSignedIn: boolean, isOwned: boolean, isTranslated: boolean): StoreReply {
  const [get, owned] = isTranslated ? ['Holen', 'In der Bibliothek'] : ['Get', 'In Library'];
  return html(`
    <egs-navigation isloggedin="${isSignedIn}"></egs-navigation>
    <h1>${EPIC_GAME.title}</h1>
    <button data-testid="purchase-cta-button">${isOwned ? owned : get}</button>
    <script>
      document.querySelector('button').addEventListener('click', (event) => {
        if (event.target.textContent !== '${get}' || document.querySelector('iframe')) return;
        const frame = document.createElement('iframe');
        frame.src = '/purchase?offers=offline';
        frame.style.cssText = 'width:900px;height:700px';
        const dialog = document.createElement('div');
        dialog.setAttribute('role', 'dialog');
        dialog.append(frame);
        document.body.append(dialog);
        addEventListener('message', () => { event.target.textContent = '${owned}'; });
      });
    </script>`, EPIC_GAME.title);
}

// The captured page has no styles or scripts: these hide its captcha as Epic does, and place the order.
const CHECKOUT_BEHAVIOUR = `
  <style>
    #h_captcha_checkbox_checkout_free_prod, #talon_container_checkout_free_prod { display: none }
    #talon_container_checkout_free_prod.shown { display: block }
  </style>
  <script>
    const captcha = document.querySelector('#talon_container_checkout_free_prod');
    const order = document.querySelector('.eds-button__label').closest('button');
    order.addEventListener('click', async () => {
      order.disabled = true;
      for (;;) {
        const { status } = await (await fetch('/purchase/order', { method: 'POST', body: order.textContent })).json();
        captcha.classList.toggle('shown', status === 'captcha');
        if (status === 'ordered') break;
        if (status === 'consent') {
          order.textContent = '${SWEDISH['i.accept']}';
          order.disabled = false;
          return;
        }
        if (status === 'limit') {
          order.disabled = false;
          document.body.insertAdjacentHTML('beforeend', '<div><p>Your account is unable to download any more free games at this time, please wait 24 hours before trying to redeem a free game again.</p></div>');
          return;
        }
        if (status === 'repriced') {
          order.textContent = 'Pay Now';
          order.disabled = false;
          return;
        }
        await new Promise((done) => setTimeout(done, 500));
      }
      const isTranslated = document.documentElement.lang === 'sv';
      document.querySelector('#purchase-app-root').textContent = isTranslated ? 'Klart!' : 'Thanks for your order!';
      if (isTranslated) parent.postMessage('ordered', '*');
    });
  </script>`;

// Epic's checkout carries its texts in an inline script, keyed as here (read Dec 24 2026 in two saved checkouts).
function translatedCheckout(): string {
  const messages = `<script>window.i18n = { messageProperties: ${JSON.stringify(SWEDISH)} }; document.documentElement.lang = 'sv';</script>`;
  return CHECKOUT.replace(`>${FREE_LABEL}</span></button>`, `>${SWEDISH['add.to.library']}</span></button>`).replace('</body>', `${messages}</body>`);
}

function checkoutPage(mode: EpicMode): StoreReply {
  if (!CHECKOUT.includes(`>${FREE_LABEL}</span></button>`) || !CHECKOUT.includes('>$0.00</span>')) {
    throw new Error('the captured Epic checkout no longer has its free order button and price');
  }
  const page = mode === 'translated' ? translatedCheckout() : mode === 'paid'
    ? CHECKOUT.replace(`>${FREE_LABEL}</span></button>`, '>Pay Now</span></button>').replace('>$0.00</span>', '>$19.99</span><div><span>Total</span><span>$19.99</span></div>')
    : CHECKOUT;
  return { headers: { 'Content-Type': 'text/html; charset=utf-8' }, body: page.replace('</body>', `${CHECKOUT_BEHAVIOUR}</body>`) };
}

const SIGN_IN_SKIP_MS = 30_000;
export const EPIC_ACCOUNTS = ['0123456789abcdef0123456789abcdef', 'fedcba9876543210fedcba9876543210'];

// The markup read live on Dec 30 2026. A click activates the account, then Epic goes back to the store.
function welcomeBackPage(accounts: readonly string[]): StoreReply {
  return html(`
    <h1>Welcome back</h1>
    ${accounts.map((id) => `<div id="account-${id}" role="button" tabindex="0"><span>Player</span></div>`).join('')}
    <button id="use-different-account">Use another account</button>
    <script>
      for (const card of document.querySelectorAll('[id^="account-"]')) card.addEventListener('click', async () => {
        await fetch('/id/api/auth/slots/' + card.id.slice(8) + '/activate', { method: 'POST' });
        location.href = 'https://store.epicgames.com/en-US/';
      });
    </script>`, 'Confirm Your Account');
}

export function epicStore(mode: EpicMode): EpicStore {
  const orders: string[] = [];
  const signIns: string[] = [];
  const accounts = mode === 'oneAccount' ? EPIC_ACCOUNTS.slice(0, 1) : mode === 'twoAccounts' ? EPIC_ACCOUNTS : [];
  // As its EPIC_AUTH_SKIP cookie does (read live Dec 30 2026): a store page that found no sign-in keeps the store from
  // looking for one again for 30 s.
  let skipsSignInUntil = 0;
  const isSignedIn = () => {
    if (mode === 'signedOut') return false;
    if (accounts.length === 0) return true;
    if (Date.now() < skipsSignInUntil) return false;
    if (signIns.length > 0) return true;
    skipsSignInUntil = Date.now() + SIGN_IN_SKIP_MS;
    return false;
  };
  let isCaptchaWaiting = mode === 'captcha';
  let isSecurityCheckUp = mode === 'securityCheck';

  function answer({ method, host, path, body }: Parameters<FakeStore['answer']>[0]): StoreReply | null {
    if (host === 'newassets.hcaptcha.com') return html('captcha');
    // The background asks for the visitor's country, which Epic's edge names in a header.
    if (path === '/') return { headers: { 'x-egs-edge-ip-country': 'SI' } };
    if (path === '/freeGamesPromotions') return freeGamesFeed();
    if (path === '/graphql') return json({ data: { Catalog: { searchStore: { elements: [], paging: { count: 0, total: 0 } } } } });
    if (path === `/en-US/p/${EPIC_GAME.slug}`) {
      return isSecurityCheckUp
        ? html('<div id="challenge-running"></div>', 'Just a moment...')
        : productPage(isSignedIn(), mode === 'owned' || orders.length > 0, mode === 'translated');
    }
    if (path === '/en-US/') return html(`<egs-navigation isloggedin="${isSignedIn()}"></egs-navigation>`);
    if (path === '/id/login') return redirect('/id/login/switch-account');
    if (path === '/id/login/switch-account') return welcomeBackPage(accounts);
    const slot = /^\/id\/api\/auth\/slots\/([^/]+)\/activate$/.exec(path)?.[1];
    if (method === 'POST' && slot) {
      signIns.push(slot);
      return json({});
    }
    if (path === '/purchase') return checkoutPage(mode);
    if (method === 'POST' && path === '/purchase/order') {
      if (isCaptchaWaiting) return json({ status: 'captcha' });
      if (mode === 'limit') return json({ status: 'limit' });
      if (mode === 'translated' && body === SWEDISH['add.to.library']) return json({ status: 'consent' });
      if (mode === 'repriced' && body === FREE_LABEL) return json({ status: 'repriced' });
      orders.push(body);
      return json({ status: 'ordered' });
    }
    return null;
  }

  return {
    hosts: ['store.epicgames.com', 'www.epicgames.com', 'store-site-backend-static-ipv4.ak.epicgames.com', 'newassets.hcaptcha.com'],
    orders,
    signIns,
    answer,
    solveCaptcha: () => { isCaptchaWaiting = false; },
    passSecurityCheck: () => { isSecurityCheckUp = false; },
  };
}
