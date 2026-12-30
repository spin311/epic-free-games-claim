import { type FakeStore, html, json, type StoreReply } from './storeServer';

export const INDIEGALA_GAME = { slug: 'offline-meadow', title: 'Offline Meadow', productId: '0f1e2d3c-4b5a-6978-8091-a2b3c4d5e6f7' };

// "signedOutAtClaim": the pages show a session that has ended by the time of the claim.
export type IndieGalaMode = 'free' | 'signedOutAtClaim' | 'alreadyInLibrary' | 'changedPage';

export interface IndieGalaStore extends FakeStore {
  claims: { path: string; csrf: string | undefined }[];
  // Whether each request for the freebies page carried the account's cookie.
  listedWithSession: boolean[];
}

const CSRF = 'offline-csrf';
const IMAGE = `https://www.indiegalacdn.com/imgs/devs/freebies/products/${INDIEGALA_GAME.productId}/prodcover/cover.jpg`;
const HEADER = '<div class="header-top-user"><a href="/library">Library</a></div>';
const ANSWERS: Record<IndieGalaMode, string> = { free: 'ok', signedOutAtClaim: 'login', alreadyInLibrary: 'added', changedPage: 'ok' };

function freebiesPage(): StoreReply {
  const page = html(`${HEADER}
    <div class="products-col-inner">
      <a class="fit-click" href="https://freebies.indiegala.com/${INDIEGALA_GAME.slug}"></a>
      <img data-img-src="${IMAGE}">
      <div class="product-title">${INDIEGALA_GAME.title}</div>
    </div>`);
  return { ...page, headers: { ...page.headers, 'Set-Cookie': 'offline_session=1; Path=/; Secure; SameSite=None' } };
}

export function indieGalaStore(mode: IndieGalaMode): IndieGalaStore {
  const claims: IndieGalaStore['claims'] = [];
  const listedWithSession: boolean[] = [];

  function answer({ method, path, headers }: Parameters<FakeStore['answer']>[0]): StoreReply | null {
    if (path === '/') {
      listedWithSession.push(headers.cookie?.includes('offline_session') === true);
      return freebiesPage();
    }
    if (path === `/${INDIEGALA_GAME.slug}`) {
      const token = mode === 'changedPage' ? '' : `<input type="hidden" name="csrfmiddlewaretoken" value="${CSRF}">`;
      return html(`${HEADER}${token}<img data-img-src="${IMAGE}">`, INDIEGALA_GAME.title);
    }
    if (method === 'POST' && path.startsWith('/developers/ajax/add-to-library/')) {
      claims.push({ path, csrf: headers['x-csrftoken'] as string | undefined });
      return json({ status: ANSWERS[mode] });
    }
    return null;
  }

  return { hosts: ['freebies.indiegala.com', 'www.indiegala.com'], claims, listedWithSession, answer };
}
