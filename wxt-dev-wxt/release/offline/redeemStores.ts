import { type FakeStore, html, json, redirect } from './storeServer';

export interface RedeemStore extends FakeStore {
  redeemed: string[];
}

// "blocked": the button never becomes clickable, as while a security check waits. "signedOut": until the session has
// been asked for a few times, as when the user signs in meanwhile.
export function gogRedeemStore(mode: 'open' | 'blocked' | 'used' | 'signedOut' = 'open'): RedeemStore {
  const redeemed: string[] = [];
  let refusals = mode === 'signedOut' ? 3 : 0;
  return {
    hosts: ['www.gog.com'],
    redeemed,
    answer({ method, path, body }) {
      if (path === '/giveaway/status') return json({}, refusals-- > 0 ? 401 : 404);
      if (path === '/user/data/games') return json({ owned: redeemed.length > 0 ? [1, 2] : [1] });
      if (path === '/offline/redeem' && method === 'POST') {
        redeemed.push(body);
        return json({});
      }
      if (path !== '/en/redeem') return null;
      return html(`<main><input id="codeInput"><button ${mode === 'blocked' ? 'disabled' : ''}>Continue</button></main>
        <script>
          const button = document.querySelector('button');
          button.addEventListener('click', async () => {
            if (${mode === 'used'}) { document.querySelector('main').innerHTML += '<div class="warning-message"><b><p>The code was already used.</p></b></div>'; return; }
            if (button.textContent === 'Continue') { button.textContent = 'Redeem'; return; }
            await fetch('/offline/redeem', { method: 'POST', body: document.querySelector('#codeInput').value });
            document.querySelector('main').innerHTML = '<h1 class="success-message">Done</h1>';
          });
        </script>`, 'GOG');
    },
  };
}

export function microsoftRedeemStore(): RedeemStore {
  const redeemed: string[] = [];
  const framePath = '/store/purchase/buynowui/redeemnow';
  return {
    hosts: ['account.microsoft.com', 'www.microsoft.com'],
    redeemed,
    answer({ method, host, path, body }) {
      if (host === 'account.microsoft.com') {
        return path === '/billing/redeem' ? html(`<iframe src="https://www.microsoft.com${framePath}"></iframe>`, 'Redeem') : null;
      }
      if (path === '/offline/redeem' && method === 'POST') {
        redeemed.push(body);
        return json({});
      }
      if (path !== framePath) return null;
      return html(`<main><input aria-label="Enter your code"><button>Next</button></main>
        <script>
          const main = document.querySelector('main');
          document.querySelector('button').addEventListener('click', () => {
            const code = document.querySelector('input').value;
            main.innerHTML = '<button>Confirm</button>';
            main.querySelector('button').addEventListener('click', async () => {
              await fetch('/offline/redeem', { method: 'POST', body: code });
              main.innerHTML = '<p>Done</p>';
            });
          });
        </script>`, 'Redeem');
    },
  };
}

export interface LegacyRedeemStore extends FakeStore {
  submissions: Record<string, string>[];
}

export function legacyRedeemStore(mode: 'accepts' | 'rejects' = 'accepts'): LegacyRedeemStore {
  const submissions: Record<string, string>[] = [];
  const promoPath = '/offline-manor-luna/';
  const donePath = '/amazon-luna-x-legacy-games-offline-manor/';
  return {
    hosts: ['promo.legacygames.com', 'legacygames.com'],
    submissions,
    answer({ method, host, path, body }) {
      if (host === 'legacygames.com') return path === donePath ? html('<h2>Thanks for redeeming your Amazon Luna code!</h2>') : null;
      if (path !== promoPath) return null;
      if (method === 'POST') {
        submissions.push(Object.fromEntries(new URLSearchParams(body)));
        return redirect(mode === 'accepts'
          ? `https://legacygames.com${donePath}`
          : `${promoPath}?error=${encodeURIComponent(Buffer.from('Code not valid').toString('base64'))}`);
      }
      return html(`<form method="post" action="${promoPath}">
        <input name="coupon_code" required><input type="email" name="email" required><input type="email" name="email_validate" required>
        <input type="checkbox" name="newsletter_sub" value="1" checked><button>Redeem</button></form>`, 'Legacy Games');
    },
  };
}
