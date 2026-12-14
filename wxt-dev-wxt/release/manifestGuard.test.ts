// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { blockingChanges, type Manifest } from './manifestGuard';

const chrome: Manifest = {
  manifest_version: 3,
  permissions: ['storage', 'tabs'],
  host_permissions: ['https://store.steampowered.com/*'],
  optional_host_permissions: ['https://www.gog.com/*'],
  content_scripts: [{ matches: ['https://store.epicgames.com/*'] }],
};

const firefox: Manifest = {
  manifest_version: 2,
  permissions: ['storage', 'https://store.steampowered.com/*'],
  optional_permissions: ['https://www.gog.com/*'],
  content_scripts: [{ matches: ['https://store.epicgames.com/*'] }],
  browser_specific_settings: {
    gecko: { id: '{abc}', strict_min_version: '113.0', data_collection_permissions: { required: ['none'] } },
    gecko_android: { strict_min_version: '120.0' },
  },
};

const keys = (published: Manifest, built: Manifest, browser: 'chrome' | 'firefox') =>
  blockingChanges(published, built, browser).map((change) => change.key);

describe('blockingChanges', () => {
  it('finds nothing when the manifest keeps what users already approved', () => {
    expect(blockingChanges(chrome, chrome, 'chrome')).toEqual([]);
    expect(blockingChanges(firefox, firefox, 'firefox')).toEqual([]);
  });

  it('lets a build drop permissions and add optional ones', () => {
    const built = { ...chrome, permissions: ['storage'], optional_host_permissions: ['https://www.gog.com/*', 'https://example.com/*'] };
    expect(blockingChanges(chrome, built, 'chrome')).toEqual([]);
  });

  it('flags a new required permission, host and content-script match on Chrome', () => {
    const built = {
      ...chrome,
      permissions: ['storage', 'tabs', 'notifications'],
      host_permissions: ['https://store.steampowered.com/*', 'https://www.gog.com/*'],
      content_scripts: [{ matches: ['https://store.epicgames.com/*'] }, { matches: ['https://luna.amazon.com/*'] }],
    };
    expect(keys(chrome, built, 'chrome')).toEqual([
      'chrome:permissions:notifications',
      'chrome:host_permissions:https://www.gog.com/*',
      'chrome:content_scripts:https://luna.amazon.com/*',
    ]);
  });

  it('flags a raised minimum Chrome version but not a lowered one', () => {
    expect(keys({ ...chrome, minimum_chrome_version: '110' }, { ...chrome, minimum_chrome_version: '120' }, 'chrome'))
      .toEqual(['chrome:minimum_chrome_version:120']);
    expect(keys({ ...chrome, minimum_chrome_version: '120' }, { ...chrome, minimum_chrome_version: '110' }, 'chrome')).toEqual([]);
  });

  it('flags a new Firefox permission, which holds the update until the user approves it', () => {
    const built = { ...firefox, permissions: ['storage', 'https://store.steampowered.com/*', 'https://www.gog.com/*'] };
    expect(keys(firefox, built, 'firefox')).toEqual(['firefox:permissions:https://www.gog.com/*']);
  });

  it('flags a changed add-on id, raised Firefox versions and a data collection change', () => {
    const built: Manifest = {
      ...firefox,
      browser_specific_settings: {
        gecko: { id: '{def}', strict_min_version: '128.0', data_collection_permissions: { required: ['technicalAndInteraction'] } },
        gecko_android: { strict_min_version: '128.0' },
      },
    };
    expect(keys(firefox, built, 'firefox')).toEqual([
      'firefox:gecko.id:{def}',
      'firefox:gecko.strict_min_version:128.0',
      'firefox:gecko_android.strict_min_version:128.0',
      'firefox:gecko.data_collection_permissions:{"required":["technicalAndInteraction"]}',
    ]);
  });

  it('flags a manifest version change', () => {
    expect(keys(firefox, { ...firefox, manifest_version: 3 }, 'firefox')).toEqual(['firefox:manifest_version:3']);
  });

  it('compares versions by number, not as text', () => {
    expect(keys({ ...chrome, minimum_chrome_version: '99' }, { ...chrome, minimum_chrome_version: '100' }, 'chrome'))
      .toEqual(['chrome:minimum_chrome_version:100']);
  });
});
