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
  [...container.querySelectorAll('.health-dialog__actions .btn')].map((b) => b.textContent);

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

describe('HealthStatus buttons', () => {
  it('has Try again and Dismiss in the retryable branch', async () => {
    const container = await show(Platforms.Epic, 'captcha');

    expect(buttonLabels(container)).toEqual([t('healthRetry'), t('healthDismiss')]);
  });

  it('has Report this problem and Dismiss in the report branch', async () => {
    const container = await show(Platforms.Steam, 'changed');

    expect(buttonLabels(container)).toEqual([t('reportProblem'), t('healthDismiss')]);
  });

  // A third button wrapped onto its own row at 360 px (Dec 21 2026): closing is an icon beside the title.
  it('closes from the icon beside the title', async () => {
    const container = await show(Platforms.Steam, 'changed');
    const close = container.querySelector<HTMLButtonElement>('.health-dialog__header .health-dialog__close')!;

    expect(close.getAttribute('aria-label')).toBe(t('dialogClose'));
    expect(close.querySelector('svg')).not.toBeNull();
    act(() => close.click());

    expect(HTMLDialogElement.prototype.close).toHaveBeenCalled();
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
  async function showFabCheck(listOnly: boolean, detailKey: 'healthFabSecurityCheck' | 'healthFabTerms' = 'healthFabSecurityCheck') {
    await setStorageItem('listOnly', listOnly);
    await setStorageItem(healthKey(Platforms.Fab, 'claim'), {
      lastOkAt: null,
      lastError: { problem: 'action', detail: '', detailKey, at: '2026-12-19T05:00:00.000Z' },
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
      expect(buttonLabels(container)).toEqual([t('reportProblem'), t('healthDismiss')]);
    });

  it.each([[false, '"Claim now"'], [true, "Claim on the asset's card"]] as const)(
    "gives the licence agreement's steps (list only: %s)", async (listOnly, button) => {
      const container = await showFabCheck(listOnly, 'healthFabTerms');

      expect(container.querySelector('.health-dialog__help')?.textContent)
        .toBe(`Fab wants you to accept its license agreement first. On fab.com, add one free asset to your library, accept the agreement Fab shows, then press ${button}.`);
      expect(container.querySelector('.health-dialog__detail')?.textContent).toMatch(/^Fab's license agreement is not accepted yet\. \(/);
    });

  it("leads to Fab's free assets for the licence agreement, with reporting one line below", async () => {
    const container = await showFabCheck(false, 'healthFabTerms');
    const open = container.querySelector<HTMLAnchorElement>('.health-dialog__actions a.btn-primary')!;

    expect(buttonLabels(container)).toEqual([t('healthOpenFab'), t('healthDismiss')]);
    expect(open.href).toBe('https://www.fab.com/limited-time-free');
    expect(open.target).toBe('_blank');
    expect(open.rel).toBe('noopener noreferrer');
    expect(container.querySelector('.health-dialog__report button')?.textContent).toBe(t('healthReportIt'));
  });
});
