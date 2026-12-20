import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { Platforms } from '@/entrypoints/enums/platforms.ts';
import { setStorageItem } from '@/entrypoints/hooks/useStorage.ts';
import { healthKey, type PlatformHealth } from '@/entrypoints/utils/health.ts';
import { t } from '@/entrypoints/utils/i18n.ts';
import HealthStatus from './HealthStatus';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

async function show(platform: Platforms, problem: 'captcha' | 'changed') {
  await setStorageItem(healthKey(platform, 'claim'), {
    lastOkAt: null,
    lastError: { problem, detail: 'x', at: '2026-12-19T05:00:00.000Z' },
  } satisfies PlatformHealth);
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(createElement(HealthStatus, { platform })));
  await settle();
  return container;
}

const buttonLabels = (container: HTMLElement) =>
  [...container.querySelectorAll('.health-dialog__actions button')].map((b) => b.textContent);

beforeEach(() => {
  fakeBrowser.reset();
  HTMLDialogElement.prototype.close = vi.fn();
  HTMLDialogElement.prototype.showModal = vi.fn();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('HealthStatus Dismiss', () => {
  it('sits before Close in the retryable branch', async () => {
    const container = await show(Platforms.Epic, 'captcha');

    expect(buttonLabels(container)).toEqual([t('healthRetry'), t('healthDismiss'), t('dialogClose')]);
  });

  it('sits before Close in the report branch', async () => {
    const container = await show(Platforms.Steam, 'changed');

    expect(buttonLabels(container)).toEqual([t('reportProblem'), t('healthDismiss'), t('dialogClose')]);
  });

  it('asks the background to dismiss the store up to the warning shown, and closes the dialog', async () => {
    const send = vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockResolvedValue(undefined as never);
    const container = await show(Platforms.Steam, 'changed');
    const dismiss = [...container.querySelectorAll('button')].find((b) => b.textContent === t('healthDismiss'))!;

    act(() => dismiss.click());

    expect(send).toHaveBeenCalledWith({ target: 'background', action: 'dismissHealthWarning', data: { platform: Platforms.Steam, at: '2026-12-19T05:00:00.000Z' } });
    expect(HTMLDialogElement.prototype.close).toHaveBeenCalled();
  });
});

describe("HealthStatus for Fab's browser check", () => {
  async function showFabCheck(listOnly: boolean) {
    await setStorageItem('listOnly', listOnly);
    await setStorageItem(healthKey(Platforms.Fab, 'claim'), {
      lastOkAt: null,
      lastError: { problem: 'action', detail: '', detailKey: 'healthFabSecurityCheck', at: '2026-12-19T05:00:00.000Z' },
    } satisfies PlatformHealth);
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    act(() => root!.render(createElement(HealthStatus, { platform: Platforms.Fab })));
    await settle();
    return container;
  }

  it.each([[false, 'Claim now'], [true, 'Check now']] as const)(
    'gives Fab\'s steps with no Try again (list only: %s)', async (listOnly, button) => {
      const container = await showFabCheck(listOnly);

      expect(container.querySelector('.health-dialog__help')?.textContent)
        .toBe(`Fab checks some browsers before it answers. Open fab.com in a tab, let the check finish, then press "${button}".`);
      expect(container.querySelector('.health-dialog__detail')?.textContent).toMatch(/^Fab's browser check did not finish\. \(/);
      expect(buttonLabels(container)).toEqual([t('reportProblem'), t('healthDismiss'), t('dialogClose')]);
    });
});
