import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type AppBridge, matchesPage, readMessage, startPage } from './pageShim.ts';

type Apis = {
  runtime: { sendMessage(message: object): Promise<unknown>; onMessage: { addListener(listener: (message: unknown) => void): void } };
  storage: { local: { get(key: string): Promise<unknown>; set(items: object): Promise<unknown> } };
  i18n: { getMessage(key: string, values?: string[]): string };
};

const here = () => location.href;

function openPage(matches = [here()]) {
  const sent: any[] = [];
  const bridge: AppBridge = { onmessage: null, postMessage: (text) => { sent.push(JSON.parse(text)); } };
  Object.assign(window, { fgcBridge: bridge });
  let apis: Apis | undefined;
  startPage({ matches, messages: { hello: { message: 'Hi $NAME$', placeholders: { name: { content: '$1' } } } } }, ({ browser }) => { apis = browser as Apis; });
  return { sent, apis: apis!, tell: (message: object) => bridge.onmessage?.({ data: JSON.stringify(message) }) };
}

describe('startPage', () => {
  beforeEach(() => { document.body.innerHTML = ''; });
  afterEach(() => { vi.restoreAllMocks(); });

  it("runs the script, tells the app, and takes the bridge away from the page", () => {
    const { sent, apis } = openPage();
    expect(apis).toBeDefined();
    expect(sent).toEqual([{ kind: 'ready', url: here() }]);
    expect('fgcBridge' in window).toBe(false);
  });

  it('leaves a page the script is not for alone, and still hides the bridge', () => {
    const { sent, apis } = openPage(['https://store.example/*']);
    expect(apis).toBeUndefined();
    expect(sent).toEqual([]);
    expect('fgcBridge' in window).toBe(false);
  });

  it("answers a message with the app's reply, and with undefined for none", async () => {
    const { sent, apis, tell } = openPage();
    const confirmed = apis.runtime.sendMessage({ action: 'claimConfirmed' });
    const closed = apis.runtime.sendMessage({ action: 'closeTab' });
    tell({ kind: 'reply', id: sent[2].id, response: null });
    tell({ kind: 'reply', id: sent[1].id, response: true });
    expect(await confirmed).toBe(true);
    expect(await closed).toBeUndefined();
  });

  it("gives the script the app's messages", () => {
    const { apis, tell } = openPage();
    const listener = vi.fn();
    apis.runtime.onMessage.addListener(listener);
    tell({ kind: 'message', message: { target: 'content', action: 'claimGames' } });
    expect(listener.mock.calls[0][0]).toEqual({ target: 'content', action: 'claimGames' });
  });

  it('keeps storage with the app', async () => {
    const { sent, apis, tell } = openPage();
    void apis.storage.local.set({ epicLoggedIn: true });
    const stored = apis.storage.local.get('epicLoggedIn');
    expect(sent.slice(1)).toMatchObject([{ kind: 'storageSet', items: { epicLoggedIn: true } }, { kind: 'storageGet', keys: ['epicLoggedIn'] }]);
    tell({ kind: 'reply', id: sent[2].id, response: { epicLoggedIn: true } });
    expect(await stored).toEqual({ epicLoggedIn: true });
  });

  it("answers Steam's page functions itself, never through the app", async () => {
    const { sent, apis } = openPage();
    expect(await apis.runtime.sendMessage({ action: 'steamAddFreeLicense', data: { subId: 'x' } })).toBe('failed');
    expect(await apis.runtime.sendMessage({ action: 'steamAddFreeLicense', data: { subId: 12 } })).toBe('no-form');
    expect(await apis.runtime.sendMessage({ action: 'steamPassAgeCheck' })).toBe('failed');
    expect(sent).toHaveLength(1);
  });

  it('reports a script that throws', () => {
    const sent: any[] = [];
    Object.assign(window, { fgcBridge: { onmessage: null, postMessage: (text: string) => sent.push(JSON.parse(text)) } });
    startPage({ matches: [here()], messages: {} }, () => { throw new Error('broken'); });
    expect(sent).toEqual([{ kind: 'scriptError', error: 'broken' }]);
  });
});

describe('matchesPage', () => {
  it('reads a pattern as the browser does: only its own host, any path under it', () => {
    const patterns = ['https://www.epicgames.com/store/*'];
    expect(matchesPage('https://www.epicgames.com/store/en-US/p/x', patterns)).toBe(true);
    expect(matchesPage('https://www.epicgames.com/id/login', patterns)).toBe(false);
    expect(matchesPage('https://wwwXepicgames.com/store/x', patterns)).toBe(false);
  });
});

describe('readMessage', () => {
  it('fills placeholders, keeps dollar signs, and gives "" for an unknown key', () => {
    const catalog = { price: { message: '$COUNT$ for $$5', placeholders: { count: { content: '$1' } } } };
    expect(readMessage(catalog, 'price', ['3'])).toBe('3 for $5');
    expect(readMessage(catalog, 'missing')).toBe('');
  });
});
