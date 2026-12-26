import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { setStorageItem } from '@/entrypoints/hooks/useStorage.ts';
import { t } from '@/entrypoints/utils/i18n.ts';
import AutoClaimSwitch from './AutoClaimSwitch';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

async function render() {
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(createElement(AutoClaimSwitch)));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  return container;
}

const switchLabel = (container: HTMLElement) => container.querySelector('label.setting-label')?.textContent;

beforeEach(() => {
  fakeBrowser.reset();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

describe('AutoClaimSwitch', () => {
  it('says Auto-claim', async () => {
    expect(switchLabel(await render())).toBe(t('autoClaimSwitch'));
  });

  // As Claim now reads Check now: the scheduled checks only list then (Dec 21 2026).
  it('says Auto-check in list-only mode', async () => {
    await setStorageItem('listOnly', true);

    expect(switchLabel(await render())).toBe(t('autoCheckSwitch'));
    expect(t('autoCheckSwitch')).toBe('Auto-check');
  });
});
