import { type FakeStore, html, json, redirect, type StoreReply } from './storeServer';

export const STEAM_GAME = { appId: 1234560, subId: 987654, title: 'Offline Orchard' };

// "paidForm": the -100% offer's button leads to the cart, so nothing may be sent.
export type SteamMode = 'free' | 'paidForm' | 'offerGone' | 'signedOut' | 'owned';

export interface SteamStore extends FakeStore {
  licenses: { path: string; body: string }[];
  cartPosts: string[];
  gamePageViews: number;
}

const header = (isSignedIn: boolean) =>
  `<div id="global_actions">${isSignedIn ? '<span id="account_pulldown">offline</span>' : '<a class="global_action_link" href="/login/">login</a>'}</div>`;

function searchPage(isSignedIn: boolean): StoreReply {
  return html(`${header(isSignedIn)}
    <div id="search_result_container">
      <a class="search_result_row" href="https://store.steampowered.com/app/${STEAM_GAME.appId}/Offline_Orchard/?snr=1_7" data-ds-tagids="[19,492]">
        <img src="https://store.steampowered.com/capsule.jpg">
        <span class="title">${STEAM_GAME.title}</span>
        <div data-price-final="0"></div>
      </a>
    </div>`);
}

function gamePage(mode: SteamMode, isSignedIn: boolean): StoreReply {
  const action = mode === 'paidForm' ? '/cart/' : `/freelicense/addfreelicense/${STEAM_GAME.subId}`;
  const discount = mode === 'offerGone' ? '-50%' : '-100%';
  return html(`${header(isSignedIn)}
    <div class="game_area_purchase_game">
      <form name="add_to_cart_${STEAM_GAME.subId}" action="https://store.steampowered.com${action}" method="POST">
        <input type="hidden" name="snr" value="1_5">
        <input type="hidden" name="action" value="add_to_cart">
        <input type="hidden" name="sessionid" value="offline-session">
        <input type="hidden" name="subid" value="${STEAM_GAME.subId}">
      </form>
      <div class="game_purchase_action_bg">
        <div class="discount_pct">${discount}</div>
        <div class="btn_addtocart"><a href="javascript:addToCart(${STEAM_GAME.subId});"><span>Add to Account</span></a></div>
      </div>
    </div>`, STEAM_GAME.title);
}

export function steamStore(mode: SteamMode): SteamStore {
  const licenses: SteamStore['licenses'] = [];
  const cartPosts: string[] = [];
  const isSignedIn = mode !== 'signedOut';

  function answer({ method, path, body }: Parameters<FakeStore['answer']>[0]): StoreReply | null {
    if (path === '/search/') return searchPage(isSignedIn);
    if (path === '/dynamicstore/userdata/') {
      return json({ rgOwnedApps: mode === 'owned' || licenses.length > 0 ? [STEAM_GAME.appId] : [] });
    }
    if (path.startsWith(`/app/${STEAM_GAME.appId}`)) {
      store.gamePageViews++;
      return gamePage(mode, isSignedIn);
    }
    if (method === 'POST' && path.startsWith('/freelicense/')) {
      if (!isSignedIn) return redirect('/login/');
      licenses.push({ path, body });
      return html('Success!');
    }
    if (method === 'POST' && path === '/cart/') {
      cartPosts.push(body);
      return html('Your cart');
    }
    if (path === '/login/' || path === '/capsule.jpg') return html('');
    return null;
  }

  const store: SteamStore = { hosts: ['store.steampowered.com'], licenses, cartPosts, gamePageViews: 0, answer };
  return store;
}
