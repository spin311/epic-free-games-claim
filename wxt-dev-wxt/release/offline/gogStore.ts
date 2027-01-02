import { type FakeStore, html, json, type StoreReply } from './storeServer';

export const GOG_GAME = { slug: 'offline_odyssey', title: 'Offline Odyssey' };

export type GogMode = 'free' | 'noGiveaway' | 'signedOut' | 'owned';

export interface GogStore extends FakeStore {
  claims: number;
}

function homepage(hasGiveaway: boolean): StoreReply {
  const api = 'https://sections.gog.com/v1/pages/2f';
  const state = {
    [`${api}?locale=en-US`]: { body: { sections: hasGiveaway ? [{ sectionId: 'giveaway-1', sectionType: 'GIVEAWAY_SECTION' }] : [] } },
    ...(hasGiveaway && {
      [`${api}/sections/giveaway-1?locale=en-US`]: { body: { properties: {
        endDate: new Date(Date.now() + 48 * 3600_000).toISOString(),
        product: { slug: GOG_GAME.slug, title: GOG_GAME.title },
      } } },
    }),
  };
  return html(`<script id="gogcom-store-state" type="application/json">${JSON.stringify(state)}</script>`, 'GOG');
}

export function gogStore(mode: GogMode): GogStore {
  const isSignedIn = mode !== 'signedOut';
  const store: GogStore = {
    hosts: ['www.gog.com'],
    claims: 0,
    answer({ path }) {
      if (path === '/' || path === '/en/') return homepage(mode !== 'noGiveaway');
      if (path === `/en/game/${GOG_GAME.slug}`) return html(`<h1>${GOG_GAME.title}</h1>`, GOG_GAME.title);
      if (path === '/giveaway/status') {
        if (!isSignedIn) return json({}, 401);
        return mode === 'noGiveaway' ? json({}, 404) : json({ isClaimed: mode === 'owned' || store.claims > 0 });
      }
      if (path === '/giveaway/claim') {
        if (!isSignedIn) return json({}, 401);
        if (mode === 'owned' || store.claims > 0) return json({}, 409);
        store.claims++;
        return json({});
      }
      return null;
    },
  };
  return store;
}
