import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { getStorageItem } from '@/entrypoints/hooks/useStorage.ts';
import { reactPage } from '@/entrypoints/tests/reactDom';
import {
  CHECKOUT_CAPTURES_KEY,
  CheckoutCapture,
  checkoutSnapshot,
  EMAIL_PLACEHOLDER,
  ID_PLACEHOLDER,
  IP_PLACEHOLDER,
  IPV6_PLACEHOLDER,
  NAME_PLACEHOLDER,
  REMOVED_VALUE,
  saveCheckoutCapture,
} from './epicCheckoutCapture';
import { readOrder } from './epicOrderTotal';
import { BUILT_IN_EPIC_LABELS } from './epicLabels';

const FREE_CHECKOUT = `<h6>Checkout</h6>
  <div class="purchase-avatar"><span><span>J</span></span><p>JaneDoe77</p></div>
  <div><span>Sample Game</span><span>€0.00</span></div>
  <h5>This is free. Add it to your library to get started.</h5>
  <button><span>Add to library</span></button>`;

const readKind = (doc: Document) => readOrder([doc], BUILT_IN_EPIC_LABELS).kind;

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

// One text node per run of text, as a value React puts in a sentence still is.
function plainPage(body: string): Document {
  const doc = document.implementation.createHTMLDocument();
  doc.body.innerHTML = body;
  return doc;
}

describe('checkoutSnapshot', () => {
  it("keeps React's <!-- --> marks, so the snapshot reads as the page did", () => {
    const live = reactPage(FREE_CHECKOUT);
    const snapshot = checkoutSnapshot(live);
    expect(snapshot).toContain('<span>€<!-- -->0<!-- -->.<!-- -->00</span>');
    expect(readKind(parse(snapshot))).toBe(readKind(live));
  });

  it('marks text nodes side by side, which markup would merge', () => {
    const live = document.implementation.createHTMLDocument();
    const p = live.createElement('p');
    p.append('over ', '18', ', are');
    live.body.append(p);
    const snapshot = checkoutSnapshot(live);
    expect(snapshot).toContain('<p>over <!---->18<!---->, are</p>');
    const texts = Array.from(parse(snapshot).querySelector('p')!.childNodes).filter((node) => node.nodeType === 3);
    expect(texts.map((node) => node.textContent)).toEqual(['over ', '18', ', are']);
  });

  it('empties scripts, styles, noscript and svg, and drops inline styles', () => {
    const live = reactPage(`<script>window.x = 1</script><style>p { color: red }</style><noscript>Turn on JavaScript</noscript>
      <svg viewBox="0 0 1 1"><path d="M0 0"></path></svg><p style="color: red" class="price">€0.00</p>`);
    const snapshot = checkoutSnapshot(live);
    expect(snapshot).toContain('<script></script>');
    expect(snapshot).toContain('<style></style>');
    expect(snapshot).toContain('<noscript></noscript>');
    expect(snapshot).toContain('<svg viewBox="0 0 1 1"></svg>');
    expect(snapshot).toContain('<p class="price">');
    expect(snapshot).not.toMatch(/window\.x|color: red|JavaScript|M0 0/);
  });

  it("keeps the script that sets Epic's messages and empties the others", () => {
    const live = plainPage(`<script>window.i18n={messageProperties:{"add.to.library":"Add to library"}}</script><script>var t="secret"</script>`);
    const snapshot = checkoutSnapshot(live);
    expect(snapshot).toContain('add.to.library');
    expect(snapshot).not.toContain('secret');
  });

  it("removes the account id and the client keys from the messages script's page state", () => {
    const live = plainPage(`<script>window.i18n={messageProperties:{"add.to.library":"Add to library"}};
      window.state={"identityId":"0123456789abcdef0123456789abcdef","adyenClientKey":"test-adyen-key",
      "statsigClientKey":"test-statsig-key","quoted":"{\\"identityId\\":\\"fedcba9876543210fedcba9876543210\\"}"}</script>`);
    const snapshot = checkoutSnapshot(live);
    expect(snapshot).not.toMatch(/0123456789abcdef|fedcba9876543210|test-adyen-key|test-statsig-key/);
    expect(snapshot).toContain(`"identityId":"${REMOVED_VALUE}"`);
    expect(snapshot).toContain(`"adyenClientKey":"${REMOVED_VALUE}"`);
    expect(snapshot).toContain(`\\"identityId\\":\\"${REMOVED_VALUE}\\"`);
    expect(snapshot).toContain('add.to.library');
  });

  it("removes the purchase token the messages script sets, and Cloudflare's beacon token, and keeps texts keyed like them", () => {
    const live = plainPage(`<script>window.__locale = "en-US"; window.purchaseToken = "0123456789abcdef0123456789abcdef";
      window.i18n={messageProperties:{"errors.invalid_token":"Payment session expired"}}</script>
      <script data-cf-beacon='{"version":"2024.11.0","token":"fedcba9876543210fedcba9876543210"}'></script>`);
    const snapshot = checkoutSnapshot(live);
    expect(snapshot).not.toMatch(/0123456789abcdef|fedcba9876543210/);
    expect(snapshot).toContain(`window.purchaseToken = "${REMOVED_VALUE}"`);
    expect(parse(snapshot).querySelector('[data-cf-beacon]')!.getAttribute('data-cf-beacon')).toBe(
      `{"version":"2024.11.0","token":"${REMOVED_VALUE}"}`,
    );
    expect(snapshot).toContain('"errors.invalid_token":"Payment session expired"');
  });

  it('scrubs IPv6 addresses', () => {
    const snapshot = checkoutSnapshot(plainPage('<p>IP Address: 2a02:1234:abcd:0:1::5</p><p>at 12:30</p><p>::</p>'));
    expect(snapshot).toContain(`IP Address: ${IPV6_PLACEHOLDER}`);
    expect(snapshot).not.toContain('2a02');
    expect(snapshot).toContain('at 12:30');
    expect(snapshot).toContain('<p>::</p>');
  });

  it("replaces the account's display name and initial in its avatar, even split into text nodes", () => {
    const snapshot = checkoutSnapshot(reactPage(FREE_CHECKOUT));
    expect(snapshot).not.toMatch(/JaneDoe|>J</);
    expect(snapshot).toContain(`<div class="purchase-avatar"><span><span>P</span></span><p>${NAME_PLACEHOLDER}</p></div>`);
    expect(readKind(parse(snapshot))).toBe('free');
  });

  it('replaces the display name wherever else it shows', () => {
    const snapshot = checkoutSnapshot(plainPage(`${FREE_CHECKOUT}<p title="Signed in as JaneDoe77">Thanks, JaneDoe77</p>`));
    expect(snapshot).not.toContain('JaneDoe77');
    expect(snapshot).toContain(`<p title="Signed in as ${NAME_PLACEHOLDER}">Thanks, ${NAME_PLACEHOLDER}</p>`);
  });

  it('replaces e-mail addresses in text and attributes', () => {
    const live = reactPage('<p>Your receipt goes to jane.doe@mail.example.</p><input value="jane.doe@mail.example">');
    const snapshot = checkoutSnapshot(live);
    expect(snapshot).not.toContain('jane.doe');
    expect(snapshot).toContain(EMAIL_PLACEHOLDER);
  });

  it("replaces the security check's IP address and session id, and empties hidden inputs", () => {
    const live = plainPage(`${FREE_CHECKOUT}<p><b>Session ID</b>: 01a27f3d-adba-79fe-913e-59b3c901536c | <b>IP Address</b>: 198.51.100.73</p>
      <input type="hidden" id="purchaseToken" value="0123456789abcdef0123456789abcdef">`);
    const snapshot = checkoutSnapshot(live);
    expect(snapshot).not.toMatch(/01a27f3d|198\.51\.100\.73|0123456789abcdef/);
    expect(snapshot).toContain(`: ${ID_PLACEHOLDER} | `);
    expect(snapshot).toContain(`: ${IP_PLACEHOLDER}`);
    expect(snapshot).toContain('<input type="hidden" id="purchaseToken" value="">');
  });

  // A link's query can carry a purchase token.
  it("drops links' queries and fragments", () => {
    const live = reactPage('<a href="https://store.epicgames.com/purchase?token=abc#top">x</a><img src="/avatar.png?id=123">');
    const snapshot = checkoutSnapshot(live);
    expect(snapshot).toContain('href="https://store.epicgames.com/purchase"');
    expect(snapshot).toContain('src="/avatar.png"');
    expect(snapshot).not.toMatch(/token|id=123/);
  });

  it('leaves the page itself alone', () => {
    const live = reactPage(`${FREE_CHECKOUT}<p style="color: red">x</p>`);
    const before = live.documentElement.outerHTML;
    checkoutSnapshot(live);
    expect(live.documentElement.outerHTML).toBe(before);
  });
});

describe('saveCheckoutCapture', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  async function captures(): Promise<CheckoutCapture[]> {
    return (await getStorageItem<CheckoutCapture[]>(CHECKOUT_CAPTURES_KEY)) ?? [];
  }

  it('saves the snapshot with what the claim read, the page and the time, and no price', async () => {
    const live = reactPage(FREE_CHECKOUT);
    await saveCheckoutCapture(live, 'free');
    const [capture] = await captures();
    expect(capture).toMatchObject({ html: checkoutSnapshot(live), read: 'free', page: `${location.origin}${location.pathname}` });
    expect(Object.keys(capture).sort()).toEqual(['at', 'frame', 'html', 'page', 'read']);
    expect(Date.parse(capture.at)).not.toBeNaN();
  });

  // A checkout the claim never read free (another language, a reworded label) is what a later fix needs.
  it('saves a checkout held to the deadline as held', async () => {
    await saveCheckoutCapture(plainPage('<button disabled>Pay Now</button>'), 'held');
    const [capture] = await captures();
    expect(capture.read).toBe('held');
  });

  it("records the checkout frame's own path", async () => {
    const live = plainPage('<p>checkout</p>');
    Object.defineProperty(live, 'location', { value: { pathname: '/purchase' } });
    await saveCheckoutCapture(live, 'free');
    const [capture] = await captures();
    expect(capture.frame).toBe('/purchase');
  });

  it('skips a snapshot the same as the last one', async () => {
    const live = reactPage(FREE_CHECKOUT);
    await saveCheckoutCapture(live, 'free');
    await saveCheckoutCapture(live, 'free');
    expect(await captures()).toHaveLength(1);
  });

  it('keeps the last 10', async () => {
    for (let i = 1; i <= 12; i++) await saveCheckoutCapture(plainPage(`<p>checkout ${i}</p>`), 'free');
    const saved = await captures();
    expect(saved).toHaveLength(10);
    expect(saved[0].html).toContain('checkout 3');
    expect(saved[9].html).toContain('checkout 12');
  });
});
