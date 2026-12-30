import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { getStorageItem, setStorageItem } from '@/entrypoints/hooks/useStorage.ts';
import {
  EPIC_ACCOUNT_SELECT_KEY,
  EPIC_CHOSEN_ACCOUNT_KEY,
  EPIC_USER_SIGNED_OUT_KEY,
  parseEpicSelectOutcome,
  pickAccountCard,
  readAccountCards,
  runEpicSignInPage,
} from './epicAccountSelect';

const A = '6be62a99f9d344abbc05439c14d3b731';
const B = '568715733bb64087be67bc2bcd45cf59';

// Epic's "Welcome back" page as read on Dec 30 2026.
function chooser(...ids: string[]) {
  const cards = ids.map((id) => `<div id="account-${id}" role="button" tabindex="0"><span>Player</span></div>`).join('');
  document.body.innerHTML = `<h1>Welcome back</h1>${cards}
    <button id="use-different-account">Use another account</button><button id="manage-accounts">Manage accounts</button>`;
}

const clicks: string[] = [];

function page({ isOurTab = true, path = '/id/login/switch-account' } = {}) {
  const outcomes: string[] = [];
  const otherAccount = vi.fn(async () => {});
  const done = runEpicSignInPage({
    doc: document,
    path,
    isSignInTab: async () => isOurTab,
    otherAccount,
    report: async (outcome) => { outcomes.push(outcome); },
    wait: async () => undefined,
    isUserClick: (event) => (event as MouseEvent).detail === 1,
  });
  return { outcomes, done, otherAccount };
}

const userClick = async (selector: string) => {
  document.querySelector(selector)!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  await new Promise((resolve) => setTimeout(resolve, 0));
};

const recordClick = (event: Event) => {
  const id = (event.target as Element).closest('[id]')?.id;
  if (id) clicks.push(id);
};

beforeEach(async () => {
  fakeBrowser.reset();
  clicks.length = 0;
  document.body.addEventListener('click', recordClick);
  await setStorageItem(EPIC_ACCOUNT_SELECT_KEY, true);
});

afterEach(() => {
  document.body.removeEventListener('click', recordClick);
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('pickAccountCard', () => {
  it('takes the only remembered account', () => {
    chooser(A);
    expect(pickAccountCard(readAccountCards(document), null)?.accountId).toBe(A);
  });

  it('guesses none of several', () => {
    chooser(A, B);
    expect(pickAccountCard(readAccountCards(document), null)).toBeNull();
  });

  it('takes the one the user last chose', () => {
    chooser(A, B);
    expect(pickAccountCard(readAccountCards(document), B)?.accountId).toBe(B);
  });

  it('takes no other account when the chosen one is gone', () => {
    chooser(A);
    expect(pickAccountCard(readAccountCards(document), B)).toBeNull();
  });
});

describe("the extension's own sign-in tab", () => {
  it('clicks the remembered account and says so', async () => {
    chooser(A);
    const { outcomes, done } = page();
    await done;
    expect(clicks).toEqual([`account-${A}`]);
    // Still on the page after the click: Epic asks for something only the user can give.
    expect(outcomes).toEqual(['selected', 'needsUser']);
  });

  it('leaves several accounts to the user', async () => {
    chooser(A, B);
    const { outcomes, done } = page();
    await done;
    expect(clicks).toEqual([]);
    expect(outcomes).toEqual(['severalAccounts']);
  });

  it('says when Epic remembers no account', async () => {
    document.body.innerHTML = '<input type="email">';
    const { outcomes, done } = page();
    await done;
    expect(outcomes).toEqual(['noAccount']);
  });
});

describe("the user's own sign-in tab", () => {
  it('is never clicked', async () => {
    chooser(A);
    const { outcomes, done } = page({ isOurTab: false });
    await done;
    expect(clicks).toEqual([]);
    expect(outcomes).toEqual([]);
  });

  it('teaches which account to pick', async () => {
    chooser(A, B);
    await page({ isOurTab: false }).done;
    await userClick(`#account-${B} span`);
    expect(await getStorageItem(EPIC_CHOSEN_ACCOUNT_KEY)).toBe(B);
  });

  it.each([B, null])('reports Use another account with previous choice %s', async (previous) => {
    await setStorageItem(EPIC_CHOSEN_ACCOUNT_KEY, previous);
    chooser(A, B);
    const { done, otherAccount } = page({ isOurTab: false });
    await done;
    await userClick('#use-different-account');
    expect(otherAccount).toHaveBeenCalledOnce();
    expect(await getStorageItem(EPIC_CHOSEN_ACCOUNT_KEY)).toBeNull();
  });

  it('takes no choice from a button inside an account card', async () => {
    chooser(A, B);
    document.querySelector(`#account-${B}`)!.insertAdjacentHTML('beforeend', '<button class="remove">Remove</button>');
    await page({ isOurTab: false }).done;
    await userClick('.remove');
    expect(await getStorageItem(EPIC_CHOSEN_ACCOUNT_KEY)).toBeNull();
  });

  // Whatever the setting: switching it on later must not undo the user's own sign-out.
  it.each([true, false])('notes a sign-out the user made, with the setting %s', async (isOn) => {
    await setStorageItem(EPIC_ACCOUNT_SELECT_KEY, isOn);
    await setStorageItem(EPIC_CHOSEN_ACCOUNT_KEY, B);
    await setStorageItem('epicLoggedIn', true);
    await page({ isOurTab: false, path: '/id/logout' }).done;
    expect(await getStorageItem(EPIC_USER_SIGNED_OUT_KEY)).toBe(true);
    expect(await getStorageItem(EPIC_CHOSEN_ACCOUNT_KEY)).toBeNull();
    expect(await getStorageItem('epicLoggedIn')).toBeNull();
  });
});

it('does nothing while the setting is off', async () => {
  await setStorageItem(EPIC_ACCOUNT_SELECT_KEY, false);
  chooser(A, B);
  const { outcomes, done } = page();
  await done;
  await userClick(`#account-${B}`);
  expect(outcomes).toEqual([]);
  expect(await getStorageItem(EPIC_CHOSEN_ACCOUNT_KEY)).toBeNull();
});

it('reads an outcome from a message only when it is a known one', () => {
  expect(parseEpicSelectOutcome('severalAccounts')).toBe('severalAccounts');
  expect(parseEpicSelectOutcome('anything')).toBeNull();
});
