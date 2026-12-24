import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { getStorageItem, setStorageItem } from '../../hooks/useStorage';
import { ACCESS_GROUP_ORIGINS } from '../../utils/optionalAccess';
import EpicSettings from './EpicSettings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement;
let grantedOrigins: string[] = [];

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

async function renderSettings() {
  container = document.createElement('div');
  root = createRoot(container);
  act(() => root!.render(createElement(EpicSettings)));
  await settle();
}

beforeEach(() => {
  fakeBrowser.reset();
  grantedOrigins = [...ACCESS_GROUP_ORIGINS.fab];
  vi.spyOn(fakeBrowser.permissions, 'contains').mockImplementation((async (request: { origins?: string[] }) =>
      (request.origins ?? []).every((origin) => grantedOrigins.includes(origin))) as never);
  const permissionEvent = { addListener: () => {}, removeListener: () => {} };
  vi.spyOn(fakeBrowser.permissions, 'onAdded', 'get').mockReturnValue(permissionEvent as never);
  vi.spyOn(fakeBrowser.permissions, 'onRemoved', 'get').mockReturnValue(permissionEvent as never);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.restoreAllMocks();
});

const fabSwitch = () => container.querySelector<HTMLInputElement>('#fab-assets');
const licenseSelect = () => container.querySelector<HTMLSelectElement>('#fab-license');

describe('EpicSettings Fab', () => {
  it('shows the Fab switch under Epic, and the licence select only while Fab is on', async () => {
    await setStorageItem('fabCheck', true);
    await renderSettings();

    expect(fabSwitch()?.checked).toBe(true);
    expect(container.querySelector('label[for="fab-assets"]')?.textContent).toContain('Fab assets');
    expect(container.querySelector('label[for="fab-license"]')?.textContent).toBe('License');
    expect(licenseSelect()?.value).toBe('professional');
  });

  it('stores the chosen licence', async () => {
    await setStorageItem('fabCheck', true);
    await renderSettings();

    await act(async () => {
      const select = licenseSelect()!;
      select.value = 'personal';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();

    expect(await getStorageItem('fabLicense')).toBe('personal');
  });

  it('has no licence select while Fab is off', async () => {
    await renderSettings();

    expect(fabSwitch()?.checked).toBe(false);
    expect(licenseSelect()).toBeNull();
  });

  it("says before Fab is switched on that its license agreement gets accepted", async () => {
    await renderSettings();

    expect(fabSwitch()?.checked).toBe(false);
    expect(container.querySelector('.check-row.has-tip .info-tip__text')?.textContent).toContain("Fab's license agreement");
  });

  it('shows no Fab switch while Epic is off', async () => {
    await setStorageItem('epicCheck', false);
    await renderSettings();

    expect(fabSwitch()).toBeNull();
  });

  it('shows the switch off, with no licence select or status, while fab.com access is not granted', async () => {
    grantedOrigins = [];
    await setStorageItem('fabCheck', true);
    await renderSettings();

    expect(fabSwitch()?.checked).toBe(false);
    expect(licenseSelect()).toBeNull();
    expect(container.querySelector('label[for="fab-assets"]')?.parentElement?.querySelector('.health-status, .login-status')).toBeNull();
  });
});
