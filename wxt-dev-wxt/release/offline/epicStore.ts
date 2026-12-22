import { readFileSync } from 'node:fs';
import { type FakeStore, html, json, type StoreReply } from './storeServer';

export const EPIC_GAME = { slug: 'offline-quest-a1b2c3', title: 'Offline Quest' };

// "captcha": the order waits until `solveCaptcha`. "securityCheck": the product page is Cloudflare's until
// `passSecurityCheck`. "repriced": the free order's button turns into a paid one once clicked.
export type EpicMode = 'free' | 'paid' | 'repriced' | 'captcha' | 'securityCheck' | 'signedOut' | 'owned';

export interface EpicStore extends FakeStore {
  orders: string[];
  solveCaptcha(): void;
  passSecurityCheck(): void;
}

const CHECKOUT = readFileSync(
  new URL('../../entrypoints/tests/fixtures/epic-checkout/ar-usd-weekly-free-security-check-free.html', import.meta.url), 'utf8',
);
const DAY_MS = 24 * 3600_000;
const FREE_LABEL = 'Add to library';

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

function productPage(isSignedIn: boolean, isOwned: boolean): StoreReply {
  return html(`
    <egs-navigation isloggedin="${isSignedIn}"></egs-navigation>
    <h1>${EPIC_GAME.title}</h1>
    <button data-testid="purchase-cta-button">${isOwned ? 'In Library' : 'Get'}</button>
    <script>
      document.querySelector('button').addEventListener('click', (event) => {
        if (event.target.textContent !== 'Get' || document.querySelector('iframe')) return;
        const frame = document.createElement('iframe');
        frame.src = '/purchase?offers=offline';
        frame.style.cssText = 'width:900px;height:700px';
        const dialog = document.createElement('div');
        dialog.setAttribute('role', 'dialog');
        dialog.append(frame);
        document.body.append(dialog);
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
        if (status === 'repriced') {
          order.textContent = 'Pay Now';
          order.disabled = false;
          return;
        }
        await new Promise((done) => setTimeout(done, 500));
      }
      document.querySelector('#purchase-app-root').textContent = 'Thanks for your order!';
    });
  </script>`;

function checkoutPage(isPaid: boolean): StoreReply {
  if (!CHECKOUT.includes(`>${FREE_LABEL}</span></button>`) || !CHECKOUT.includes('>$0.00</span>')) {
    throw new Error('the captured Epic checkout no longer has its free order button and price');
  }
  const page = isPaid
    ? CHECKOUT.replace(`>${FREE_LABEL}</span></button>`, '>Pay Now</span></button>').replace('>$0.00</span>', '>$19.99</span><div><span>Total</span><span>$19.99</span></div>')
    : CHECKOUT;
  return { headers: { 'Content-Type': 'text/html; charset=utf-8' }, body: page.replace('</body>', `${CHECKOUT_BEHAVIOUR}</body>`) };
}

export function epicStore(mode: EpicMode): EpicStore {
  const orders: string[] = [];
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
        : productPage(mode !== 'signedOut', mode === 'owned' || orders.length > 0);
    }
    if (path === '/purchase') return checkoutPage(mode === 'paid');
    if (method === 'POST' && path === '/purchase/order') {
      if (isCaptchaWaiting) return json({ status: 'captcha' });
      if (mode === 'repriced' && body === FREE_LABEL) return json({ status: 'repriced' });
      orders.push(body);
      return json({ status: 'ordered' });
    }
    return null;
  }

  return {
    hosts: ['store.epicgames.com', 'store-site-backend-static-ipv4.ak.epicgames.com', 'newassets.hcaptcha.com'],
    orders,
    answer,
    solveCaptcha: () => { isCaptchaWaiting = false; },
    passSecurityCheck: () => { isSecurityCheckUp = false; },
  };
}
