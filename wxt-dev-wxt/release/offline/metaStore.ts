import { type FakeStore, html } from './storeServer';

// Written by hand from what the extension reads: the signed-in list and the owned product page as seen on
// 30 Dec 2026. The unowned product page is assumed.
export const META_GAME = { path: '/en-gb/experiences/offline-odyssey/123/', title: 'Offline Odyssey' };
const LIST_PATH = '/en-gb/experiences/meta-horizon-plus/';

export type MetaMode = 'unredeemed' | 'redeemed' | 'signedOut';

export interface MetaStore extends FakeStore {
  redeems: number;
}

// Rendered after load, as the live store is.
const later = (markup: string) =>
  `<div id="root"></div><script>setTimeout(() => { document.getElementById('root').innerHTML = ${JSON.stringify(markup)}; }, 1000)</script>`;

export function metaStore(mode: MetaMode): MetaStore {
  const store: MetaStore = {
    hosts: ['www.meta.com'],
    redeems: 0,
    answer({ path }) {
      const owned = mode === 'redeemed' || store.redeems > 0;
      if (path === LIST_PATH) {
        const state = mode === 'signedOut' ? '€19.99' : owned ? 'Redeemed' : 'Redeem';
        return html(later(`<div><div><span>Monthly games</span></div><div><a href="${META_GAME.path}"><span>Top seller</span></a>
          <a href="${META_GAME.path}">${META_GAME.title}</a><span>${state}</span></div></div>`), 'Meta Horizon+');
      }
      if (path === META_GAME.path) {
        return html(`${later(`<div role="button">${owned ? 'Install' : 'Redeem'}</div>`)}<script>
          document.addEventListener('click', async (e) => {
            if (e.target.textContent !== 'Redeem') return;
            await fetch('/redeem', { method: 'POST' });
            e.target.textContent = 'Install';
          });</script>`, META_GAME.title);
      }
      if (path === '/redeem') {
        store.redeems++;
        return html('', 'ok');
      }
      return null;
    },
  };
  return store;
}
