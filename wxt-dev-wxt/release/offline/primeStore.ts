import { type FakeStore, html, json, redirect, type StoreReply, type StoreRequest } from './storeServer';

export const PRIME_OFFERS = {
  amazon: { slug: 'offline-harbor-aga', title: 'Offline Harbor', code: null },
  epic: { slug: 'offline-summit-epic', title: 'Offline Summit', code: null },
  gog: { slug: 'offline-relic-gog', title: 'Offline Relic', code: 'OFFLINEGOGCODE01' },
  microsoft: { slug: 'offline-circuit-microsoft', title: 'Offline Circuit', code: 'AAAAA-BBBBB-CCCCC-DDDDD-EEEEE' },
  legacy: { slug: 'offline-manor-legacy', title: 'Offline Manor', code: 'AAAAA-BBBBB-CCCCC' },
} as const;

export type PrimeOfferName = keyof typeof PRIME_OFFERS;

// "noClaimState": Luna's API answers without what this account may claim, so the claims page is read instead.
// "regional": luna.amazon.com sends the visitor to luna.amazon.de.
export type PrimeMode = 'prime' | 'signedOut' | 'noPrime' | 'storeNotLinked' | 'codeMissing' | 'claimIgnored' | 'noClaimState' | 'regional';

export interface PrimeStore extends FakeStore {
  claims: string[];
  offerPagesOpened: string[];
}

const COM = 'luna.amazon.com';
const DE = 'luna.amazon.de';
const CSRF = 'offline+csrf/key==';
export const LEGACY_PROMO_URL = 'https://promo.legacygames.com/offline-manor-luna/';

const offerPath = (slug: string) => `/claims/${slug}/dp/offline-item-${slug}`;

// The success page is drawn after a route change, as Luna does. The linking step's real page was never captured: a route
// change here, since a full page load would end the script before its own check for it.
function offerPage(slug: string, title: string, isClaimed: boolean, header: string): StoreReply {
  return html(`${header}<main><h1>${title}</h1>
    <button data-a-target="buy-box_call-to-action" ${isClaimed ? 'disabled' : ''}>${isClaimed ? 'Collected' : 'Get game'}</button></main>
    <script>
      document.querySelector('main button').addEventListener('click', async () => {
        const answer = await (await fetch('/offline/claim/${slug}', { method: 'POST' })).json();
        if (answer.ignored) return;
        if (answer.linkAccount) { history.pushState({}, '', '/offline/link-account'); return; }
        history.pushState({}, '', location.pathname + '/details');
        document.querySelector('main').innerHTML = '<h1>Success</h1>'
          + (answer.code ? '<input readonly value="' + answer.code + '">' : '')
          + (answer.promoUrl ? '<a href="' + answer.promoUrl + '">Redeem</a>' : '');
      });
    </script>`, title);
}

export function primeStore(offerNames: readonly PrimeOfferName[], mode: PrimeMode = 'prime', alreadyClaimed = false): PrimeStore {
  const offers = offerNames.map((name) => PRIME_OFFERS[name]);
  const claims: string[] = [];
  const offerPagesOpened: string[] = [];
  const isSignedIn = mode !== 'signedOut';
  const hasPrime = isSignedIn && mode !== 'noPrime';
  const lunaHost = mode === 'regional' ? DE : COM;
  const isClaimed = (slug: string) => alreadyClaimed || claims.includes(slug);

  const header = `<input type='hidden' name='csrf-key' value='${CSRF}' />`
    + (isSignedIn ? '<p data-a-target="user-dropdown-first-name-text">Player</p>' : '<button data-a-target="sign-in-button">Sign in</button>')
    + (hasPrime ? '' : '<button data-a-target="try-prime-button">Try Prime</button>');

  const claimsPage = () => html(`${header}<button data-type="Game">Games</button>
    <div data-a-target="offer-list-FGWP_FULL">${offers.map(({ slug, title }) => `
      <div class="item-card__action"><a href="${offerPath(slug)}" data-a-target="FGWPOffer">
        <p class="item-card-details__body__primary">${title}</p>${isClaimed(slug) ? '<p>Collected</p>' : ''}</a></div>`).join('')}
    </div>`, 'Luna');

  // The answer for an account without Prime is assumed: none was ever captured.
  function eligibility(slug: string) {
    if (!isSignedIn || mode === 'noClaimState') return null;
    return { offerState: 'LIVE', isClaimed: isClaimed(slug), canClaim: hasPrime && !isClaimed(slug), missingRequiredAccountLink: mode === 'storeNotLinked' };
  }

  function graphql({ host, headers }: StoreRequest): StoreReply {
    if (headers.origin !== `https://${host}` || headers['csrf-token'] !== CSRF) return json({}, 403);
    return json({ data: {
      currentUser: { isSignedIn, isAmazonPrime: hasPrime, isTwitchPrime: hasPrime },
      games: { items: offers.map(({ slug, title }) => ({
        id: `offline-item-${slug}`,
        assets: { title, externalClaimLink: `https://gaming.amazon.com/${slug}/dp/offline-item-${slug}?ref_=offline` },
        offers: [{ id: `offer-${slug}`, endTime: new Date(Date.now() + 48 * 3600_000).toISOString(), offerSelfConnection: { eligibility: eligibility(slug) } }],
      })) },
    } });
  }

  function claim(slug: string): StoreReply | null {
    const offer = offers.find((candidate) => candidate.slug === slug);
    if (!offer || !hasPrime || isClaimed(slug)) return null;
    if (mode === 'storeNotLinked') return json({ linkAccount: true });
    if (mode === 'claimIgnored') return json({ ignored: true });
    claims.push(slug);
    return json({
      code: mode === 'codeMissing' ? null : offer.code,
      promoUrl: offer === PRIME_OFFERS.legacy ? LEGACY_PROMO_URL : null,
    });
  }

  function answer(request: StoreRequest): StoreReply | null {
    const { method, host, path } = request;
    if (host === 'gaming.amazon.com') return path === '/home' ? redirect(`https://${COM}/claims/home`) : null;
    if (host !== lunaHost) return method === 'GET' ? redirect(`https://${lunaHost}${path}?g=s`) : null;
    if (path === '/claims/home') return claimsPage();
    if (path === '/graphql' && method === 'POST') return graphql(request);
    if (method === 'POST' && path.startsWith('/offline/claim/')) return claim(path.slice('/offline/claim/'.length));
    const offer = offers.find(({ slug }) => path === offerPath(slug));
    if (!offer) return null;
    offerPagesOpened.push(offer.slug);
    return offerPage(offer.slug, offer.title, isClaimed(offer.slug), header);
  }

  return { hosts: ['gaming.amazon.com', COM, DE], claims, offerPagesOpened, answer };
}
