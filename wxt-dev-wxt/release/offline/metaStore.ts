import { type FakeStore, html } from './storeServer';

// Written by hand from what the extension reads: the signed-in list and both product pages as seen on
// 2 Jan 2027. What follows a press of Redeem is assumed.
export const META_GAME = { path: '/en-gb/experiences/offline-odyssey/123/', title: 'Offline Odyssey' };
// Only on the catalogue's own page, which lists the month's game again.
export const META_CATALOGUE_GAME = { path: '/en-gb/experiences/offline-orchard/456/', title: 'Offline Orchard' };
const GAMES = [META_GAME, META_CATALOGUE_GAME];
const LIST_PATH = '/en-gb/experiences/meta-horizon-plus/';
const CATALOGUE_PATH = '/en-gb/experiences/section/789/';

export type MetaMode = 'unredeemed' | 'redeemed' | 'signedOut';

export interface MetaStore extends FakeStore {
  redeemed: string[];
}

// Rendered after load, as the live store is.
const later = (markup: string) =>
  `<div id="root"></div><script>setTimeout(() => { document.getElementById('root').innerHTML = ${JSON.stringify(markup)}; }, 1000)</script>`;

export function metaStore(mode: MetaMode): MetaStore {
  const isOwned = (path: string) => mode === 'redeemed' || store.redeemed.includes(path);
  const state = (path: string) => (mode === 'signedOut' ? '€19.99' : isOwned(path) ? 'Redeemed' : 'Redeem');
  const store: MetaStore = {
    hosts: ['www.meta.com'],
    redeemed: [],
    answer({ path }) {
      if (path === LIST_PATH) {
        const card = (link: string, title: string, label: string) =>
          `<div><a href="${link}"><span>Top seller</span></a><a href="${link}">${title}</a><span>${label}</span></div>`;
        // A deal's page isn't served: opening it fails the test.
        return html(later(`<div><div><span>Monthly games</span>${card(META_GAME.path, META_GAME.title, state(META_GAME.path))}</div>
          <div><a href="${CATALOGUE_PATH}">See all</a>${card(META_GAME.path, META_GAME.title, state(META_GAME.path))}</div>
          <div>${card('/en-gb/experiences/offline-deal/321/', 'Offline Deal', '€7.99')}</div></div>`), 'Meta Horizon+');
      }
      if (path === CATALOGUE_PATH) {
        return html(later(`<div>${GAMES.map((game) => `<div><a href="${game.path}"><div><img alt=""><div>Top rated</div></div>
          <div><div>${game.title}</div><span>${state(game.path)}</span></div></a></div>`).join('')}</div>`), 'Catalogue');
      }
      const game = GAMES.find((candidate) => candidate.path === path);
      if (game) {
        return html(`${later(`<div role="button">${isOwned(path) ? 'Install' : 'Redeem'}</div>`)}<script>
          document.addEventListener('click', async (e) => {
            if (e.target.textContent !== 'Redeem') return;
            await fetch('/redeem' + location.pathname, { method: 'POST' });
            e.target.textContent = 'Install';
          });</script>`, game.title);
      }
      if (path.startsWith('/redeem/')) {
        store.redeemed.push(path.slice('/redeem'.length));
        return html('', 'ok');
      }
      return null;
    },
  };
  return store;
}
