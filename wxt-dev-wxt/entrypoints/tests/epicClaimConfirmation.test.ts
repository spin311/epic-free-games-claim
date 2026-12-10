import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {fakeBrowser} from 'wxt/testing';
import {browser} from 'wxt/browser';
import {background} from '../background';
import {EPIC_CLAIMED_KEY} from '../utils/epicGames';
import {getStorageItem} from '../hooks/useStorage';
import type {MessageRequest} from '../types/messageRequest';

const effects = vi.hoisted(() => ({
  claim: undefined as undefined | (() => void | Promise<void>),
  close: vi.fn(),
}));
vi.mock('wxt/utils/define-content-script', () => ({defineContentScript: (options: unknown) => options}));
vi.mock('../utils/contentMessaging', () => ({
  onClaimMessage: (handlers: {claimGames: () => void | Promise<void>}) => {effects.claim = handlers.claimGames;},
  closeCurrentTab: effects.close,
}));
vi.mock('../utils/oncePerPageRun', () => ({oncePerPageRun: () => true}));
vi.mock('../utils/loginState', async (original) => ({
  ...await original<typeof import('../utils/loginState')>(),
  detectAndRecordLoginState: vi.fn(),
}));
vi.mock('../utils/epicClaimStart', () => ({waitForClaimablePage: async () => ({kind: 'owned'})}));
vi.mock('../utils/helpers', async (original) => ({
  ...await original<typeof import('../utils/helpers')>(),
  waitForPageLoad: async () => {},
  wait: async () => {},
}));
const senderUrl = 'https://store.epicgames.com/en-US/p/synthetic-owned';
function isConfirmation(request: unknown): request is MessageRequest {
  return request !== null && typeof request === 'object' && 'action' in request
    && request.action === 'epicClaimResult';
}

beforeEach(() => {
  fakeBrowser.reset();
  vi.clearAllMocks();
  effects.claim = undefined;
  vi.stubGlobal('location', new URL(senderUrl));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function claimOwned() {
  const {default: content} = await import('../epic.content');
  content.main({} as never);
  expect(effects.claim).toBeDefined();
  await effects.claim!();
}

describe('Epic content confirmation routing', () => {
  it('reports an owned game through the background, which stores the browser sender identity', async () => {
    const send = vi.spyOn(browser.runtime, 'sendMessage').mockImplementation(async (request: unknown) => {
      if (isConfirmation(request)) await background.receiveMessage(request, {url: senderUrl});
    });
    await claimOwned();
    expect(send).toHaveBeenCalledWith({target: 'background', action: 'epicClaimResult'});
    expect(await getStorageItem(EPIC_CLAIMED_KEY)).toEqual(['p/synthetic-owned']);
    expect(effects.close).toHaveBeenCalledOnce();
  });

  it('waits for the confirmation write before closing its page', async () => {
    let release!: () => void;
    let entered!: () => void;
    const writing = new Promise<void>(resolve => {entered = resolve;});
    const blocked = new Promise<void>(resolve => {release = resolve;});
    vi.spyOn(browser.runtime, 'sendMessage').mockImplementation(async (request: unknown) => {
      if (isConfirmation(request)) {
        entered();
        await blocked;
        await background.receiveMessage(request, {url: senderUrl});
      }
    });
    const running = claimOwned();
    try {
      // Let both versions settle without waiting forever for a message that
      // the original direct-storage implementation never sends.
      await vi.waitFor(() => expect(effects.claim).toBeDefined());
      await Promise.race([writing, running]);
      expect(effects.close).not.toHaveBeenCalled();
      expect(await getStorageItem(EPIC_CLAIMED_KEY)).toBeNull();
    } finally {
      release();
      await running;
    }
    expect(await getStorageItem(EPIC_CLAIMED_KEY)).toEqual(['p/synthetic-owned']);
    expect(effects.close).toHaveBeenCalledOnce();
  });

  it('still closes after a confirmation message fails', async () => {
    vi.spyOn(browser.runtime, 'sendMessage').mockImplementation(async (request: unknown) => {
      if (isConfirmation(request)) throw new Error('synthetic confirmation failure');
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await claimOwned();
    expect(error).toHaveBeenCalled();
    expect(await getStorageItem(EPIC_CLAIMED_KEY)).toBeNull();
    expect(effects.close).toHaveBeenCalledOnce();
  });
});
