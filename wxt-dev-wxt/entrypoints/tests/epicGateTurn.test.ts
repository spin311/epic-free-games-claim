import { afterEach, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { ContentScriptContext } from 'wxt/utils/content-script-context';
import epic from '../epic.content';
import { CAPTCHA_NOTICE_ID } from '@/entrypoints/utils/captchaNotice';

// A gate (date of birth, age verification, parental PIN) waits for the user without holding Epic's other games:
// the tab tells the background, and once the user is past it, asks for its turn before "Get".
const GAME_PAGE = 'https://store.epicgames.com/p/some-game-1a2b3c?lang=en-US';
const HEADER = '<egs-navigation isloggedin="true"></egs-navigation>';
const GET_BUTTON = '<section class="_sidebar_i0oc6_7"><button type="button" class="_sidebarBuyButton_i0oc6_33"><span>Get</span></button></section>';
// As in epicPageState.test.ts: a full-screen dialog over an inert page.
const DATE_OF_BIRTH_GATE =
  '<div class="_takeover_1q1t6_27"><section data-testid="content-gate" role="dialog" aria-label="Some Game">' +
  '<div><span>Enter your date of birth to continue</span>' +
  '<input aria-label="Month" placeholder="MM"><input aria-label="Day" placeholder="DD"><input aria-label="Year" placeholder="YYYY"></div>' +
  '<a href="/">Back to Store</a><button type="button" disabled>Continue</button></section></div>';
const CLOUDFLARE_CHECK =
  '<div class="_takeover_1q1t6_27 cf_challenge_container"><div class="cf_challenge_section"><h1>One more step</h1>' +
  '<p>Please complete a security check to continue</p></div></div>';
const PASSED_AFTER_MS = 5_000;
const PAGE_TITLE = 'Some Game | Epic Games Store';
const TURN_NOTICE = 'Free Game Claimer: the claim goes on by itself in a moment. No need to click anything.';

type TurnAnswer = { waitMs: number } | undefined | Error;

interface SentMessage {
  action: string;
  data?: { problem?: string; detailKey?: string; note?: string };
  afterMs: number;
  // The page as the message was sent.
  banner: string | null;
  title: string;
}

let context: ContentScriptContext | null = null;

afterEach(() => {
  context?.abort();
  context = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  fakeBrowser.reset();
  sessionStorage.clear();
  delete window._myEpicContentScriptInjected;
  document.body.replaceChildren();
});

function buyButton(): HTMLButtonElement {
  return document.querySelector<HTMLButtonElement>('button[class*="_sidebarBuyButton_"]')!;
}

// `answers` are the background's answers to the turn, in order; the last one repeats. Clicking "Get" completes
// the claim at once. `onTurnAsked` runs as the tab asks, before the answer.
async function runCheckTab({ check = DATE_OF_BIRTH_GATE, answers = [{ waitMs: 0 }], onTurnAsked = () => {} }: {
  check?: string;
  answers?: TurnAnswer[];
  onTurnAsked?: () => void;
} = {}) {
  vi.useFakeTimers();
  const start = Date.now();
  vi.stubGlobal('location', Object.assign(new URL(GAME_PAGE), { reload: vi.fn() }));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  document.body.innerHTML = `${HEADER}${check}<main inert="">${GET_BUTTON}</main>`;
  document.title = PAGE_TITLE;
  buyButton().addEventListener('click', () => { buyButton().querySelector('span')!.textContent = 'In Library'; });
  setTimeout(() => {
    document.querySelector('._takeover_1q1t6_27')?.remove();
    document.querySelector('main')?.removeAttribute('inert');
  }, PASSED_AFTER_MS);
  const queue = [...answers];
  const sent: SentMessage[] = [];
  fakeBrowser.runtime.onMessage.addListener((message: Pick<SentMessage, 'action' | 'data'> & { target: string }) => {
    if (message.target !== 'background') return undefined;
    const banner = document.getElementById(CAPTCHA_NOTICE_ID)?.textContent ?? null;
    sent.push({ action: message.action, data: message.data, afterMs: Date.now() - start, banner, title: document.title });
    if (message.action !== 'epicCheckoutTurn') return undefined;
    onTurnAsked();
    const answer = queue.length > 1 ? queue.shift() : queue[0];
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  });

  context = new ContentScriptContext('epic');
  await epic.main(context);
  await fakeBrowser.runtime.sendMessage({ target: 'content', action: 'claimGames' });
  await vi.runAllTimersAsync();
  const actions = sent.map(({ action }) => action);
  const turns = sent.filter(({ action }) => action === 'epicCheckoutTurn').map(({ afterMs }) => afterMs);
  const getAt = sent.find(({ action }) => action === 'epicCheckoutStarted')?.afterMs;
  const turnPages = sent.filter(({ action }) => action === 'epicCheckoutTurn').map(({ banner, title }) => ({ banner, title }));
  const getPage = sent.filter(({ action }) => action === 'epicCheckoutStarted').map(({ banner, title }) => ({ banner, title }))[0];
  return { sent, actions, turns, getAt, turnPages, getPage };
}

it('tells the background a gate waits for the user, with its "action" warning, and leaves showing the tab to it', async () => {
  const { sent, actions } = await runCheckTab();

  expect(sent.find(({ action }) => action === 'reportHealth')?.data).toMatchObject({ problem: 'action', detailKey: 'healthEpicGate' });
  expect(actions).toContain('epicGateWaiting');
  expect(actions).not.toContain('bringTabToFront');
});

// A captcha and Cloudflare's check belong to the whole browser, so the run's tab keeps Epic's track.
it("still brings Cloudflare's check forward itself, and asks for no turn once it is passed", async () => {
  const { actions, getAt } = await runCheckTab({ check: CLOUDFLARE_CHECK });

  expect(actions).toContain('bringTabToFront');
  expect(actions).not.toContain('epicGateWaiting');
  expect(actions).not.toContain('epicCheckoutTurn');
  expect(getAt).toBeGreaterThanOrEqual(PASSED_AFTER_MS);
});

it('asks for its turn once past the gate, asks again after at most 15 s while it must wait, and clicks "Get" at 0', async () => {
  const { turns, getAt } = await runCheckTab({ answers: [{ waitMs: 40_000 }, { waitMs: 5_000 }, { waitMs: 0 }] });

  expect(turns).toHaveLength(3);
  expect(turns[0]).toBeGreaterThanOrEqual(PASSED_AFTER_MS);
  expect(turns[1] - turns[0]).toBe(15_000);
  expect(turns[2] - turns[1]).toBe(5_000);
  expect(getAt).toBeGreaterThan(turns[2]);
});

it.each<[string, TurnAnswer]>([
  ['no answer', undefined],
  ['an error', new Error('Could not establish connection. Receiving end does not exist.')],
])('clicks "Get" when the background gives %s: the claim goes on', async (_, answer) => {
  const { turns, getAt } = await runCheckTab({ answers: [answer] });

  expect(turns).toHaveLength(1);
  expect(getAt).toBeGreaterThan(turns[0]);
});

it('clicks "Get" after 15 minutes of waiting for its turn', async () => {
  const { turns, getAt } = await runCheckTab({ answers: [{ waitMs: 5 * 60_000 }] });

  expect(getAt! - turns[0]).toBeGreaterThanOrEqual(15 * 60_000);
  expect(getAt! - turns[0]).toBeLessThan(15 * 60_000 + 1_000);
  expect(turns.length).toBeGreaterThanOrEqual(60);
});

it('reads the page again after its turn and goes the usual way when "Get" is gone', async () => {
  const { sent, actions } = await runCheckTab({
    answers: [{ waitMs: 10_000 }, { waitMs: 0 }],
    onTurnAsked: () => { buyButton().querySelector('span')!.textContent = 'In Library'; },
  });

  expect(actions).not.toContain('epicCheckoutStarted');
  const health = sent.filter(({ action }) => action === 'reportHealth');
  expect(health.at(-1)?.data?.problem).toBeUndefined();
  expect(actions.at(-1)).toBe('closeTab');
});

it('asks for no turn when the user never gets past the gate', async () => {
  const { actions } = await runCheckTab({ check: DATE_OF_BIRTH_GATE.replace('_takeover_1q1t6_27', '_takeover_kept') });

  expect(actions).toContain('epicGateWaiting');
  expect(actions).not.toContain('epicCheckoutTurn');
  expect(actions).not.toContain('epicCheckoutStarted');
  expect(actions.at(-1)).toBe('closeTab');
});

// The user, past the gate, sees "Get" while the tab waits: a click by hand would order outside the pacing.
it('says on the page that the claim goes on by itself while it waits for its turn, and stops saying it at its turn', async () => {
  const { turnPages, getPage } = await runCheckTab({ answers: [{ waitMs: 40_000 }, { waitMs: 5_000 }, { waitMs: 0 }] });

  expect(turnPages[0]).toEqual({ banner: null, title: PAGE_TITLE });
  expect(turnPages.slice(1)).toEqual([
    { banner: TURN_NOTICE, title: `⏳ ${PAGE_TITLE}` },
    { banner: TURN_NOTICE, title: `⏳ ${PAGE_TITLE}` },
  ]);
  expect(getPage).toEqual({ banner: null, title: PAGE_TITLE });
});

it('shows nothing when its turn comes at once', async () => {
  const { turnPages, getPage } = await runCheckTab({ answers: [{ waitMs: 0 }] });

  expect(turnPages).toEqual([{ banner: null, title: PAGE_TITLE }]);
  expect(getPage).toEqual({ banner: null, title: PAGE_TITLE });
});

it('stops saying it when it gives up waiting after 15 minutes', async () => {
  const { turnPages, getPage } = await runCheckTab({ answers: [{ waitMs: 5 * 60_000 }] });

  expect(turnPages.at(-1)?.banner).toBe(TURN_NOTICE);
  expect(getPage).toEqual({ banner: null, title: PAGE_TITLE });
});
