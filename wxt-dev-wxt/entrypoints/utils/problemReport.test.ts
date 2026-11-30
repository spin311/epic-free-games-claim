// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { setStorageItem } from '@/entrypoints/hooks/useStorage.ts';
import { Platforms } from '@/entrypoints/enums/platforms.ts';
import { HEALTH_KEYS, PlatformHealth } from '@/entrypoints/utils/health.ts';
import { ACCESS_GROUP_ORIGINS } from '@/entrypoints/utils/optionalAccess.ts';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  buildReportUrl,
  collectDiagnostics,
  describeHealth,
  MAX_DETAIL_LENGTH,
  MAX_DIAGNOSTICS_LENGTH,
  REPORT_TEMPLATE,
} from './problemReport';

const NETWORK_FAILURE: PlatformHealth = {
  lastOkAt: '2026-11-13T08:00:00.000Z',
  lastError: {
    problem: 'network',
    detail: 'store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions answered 503',
    at: '2026-11-14T05:30:00.000Z',
  },
};

describe('describeHealth', () => {
  it('says when nothing was recorded yet', () => {
    expect(describeHealth(null)).toBe('no record');
  });

  it('gives the last success when the store works', () => {
    expect(describeHealth({ lastOkAt: '2026-11-30T07:00:00.000Z', lastError: null })).toBe('OK (last 2026-11-30T07:00:00.000Z)');
  });

  it('gives the active problem, its detail, when it happened, and the last success', () => {
    expect(describeHealth(NETWORK_FAILURE)).toBe(
      'network at 2026-11-14T05:30:00.000Z: store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions answered 503 (last OK 2026-11-13T08:00:00.000Z)',
    );
  });

  it('names a claim tab\'s explanation by its key', () => {
    const health: PlatformHealth = {
      lastOkAt: null,
      lastError: { problem: 'captcha', detail: '', detailKey: 'healthEpicCaptcha', at: '2026-11-14T05:30:00.000Z' },
    };

    expect(describeHealth(health)).toBe('captcha at 2026-11-14T05:30:00.000Z: healthEpicCaptcha (never OK)');
  });

  it('treats a problem older than the last success as cleared', () => {
    expect(describeHealth({ ...NETWORK_FAILURE, lastOkAt: '2026-11-15T00:00:00.000Z' })).toBe('OK (last 2026-11-15T00:00:00.000Z)');
  });
});

describe('buildReportUrl', () => {
  it('opens the problem-report form with the diagnostics filled in', () => {
    const url = new URL(buildReportUrl('Extension: 3.7.0'));

    expect(`${url.origin}${url.pathname}`).toBe('https://github.com/spin311/epic-free-games-claim/issues/new');
    expect(url.searchParams.get('template')).toBe(REPORT_TEMPLATE);
    expect(url.searchParams.get('diagnostics')).toBe('Extension: 3.7.0');
    expect(url.searchParams.has('title')).toBe(false);
  });

  it('titles a store warning\'s report in English with the store and the problem', () => {
    const url = new URL(buildReportUrl('d', { platform: Platforms.Epic, problem: 'network' }));

    expect(url.searchParams.get('title')).toBe('[Epic Games] Can\'t reach store');
    expect(url.searchParams.get('store')).toBe('Epic Games');
  });
});

describe('collectDiagnostics', () => {
  const grantedNothing = { contains: async () => false };

  beforeEach(() => {
    fakeBrowser.reset();
    fakeBrowser.runtime.getManifest = (() => ({ version: '3.7.0' })) as unknown as typeof fakeBrowser.runtime.getManifest;
  });

  it('lists the version, browser, language and every store, without account data', async () => {
    await setStorageItem('epicCheck', true);
    await setStorageItem('epicLoggedIn', true);
    await setStorageItem(HEALTH_KEYS[Platforms.Epic], NETWORK_FAILURE);
    await setStorageItem('epicGames', [{ title: 'Some Game' }]);

    const text = await collectDiagnostics(grantedNothing);

    expect(text).toContain('Extension: 3.7.0');
    expect(text).toContain('Browser: ');
    expect(text).toContain('Language: en-US');
    expect(text).toContain('Epic Games: on, logged in');
    expect(text).toContain('  check: network at 2026-11-14T05:30:00.000Z');
    expect(text).toContain('  claim: no record');
    for (const platform of Object.values(Platforms)) expect(text).toContain(`${platform}: `);
    expect(text).not.toContain('Some Game');
  });

  it('says when a store is on but its site access is missing', async () => {
    await setStorageItem('gogCheck', true);

    expect(await collectDiagnostics(grantedNothing)).toContain('GOG: on, no site access');
  });

  it('counts a store as on once its access is granted', async () => {
    await setStorageItem('gogCheck', true);
    const grantedGog = {
      contains: async ({ origins }: { origins?: string[] }) =>
        JSON.stringify(origins) === JSON.stringify(ACCESS_GROUP_ORIGINS.gog),
    };

    expect(await collectDiagnostics(grantedGog)).toContain('GOG: on, login unknown');
  });
});

describe('report size', () => {
  it('cuts a long store message and the whole diagnostics, so GitHub accepts the URL', () => {
    const health: PlatformHealth = {
      lastOkAt: null,
      lastError: { problem: 'changed', detail: 'x'.repeat(5000), at: '2026-11-14T05:30:00.000Z' },
    };
    const line = describeHealth(health);
    const url = buildReportUrl('y'.repeat(20_000), { platform: Platforms.Steam, problem: 'changed' });

    expect(line.length).toBeLessThan(MAX_DETAIL_LENGTH + 100);
    expect(new URL(url).searchParams.get('diagnostics')?.length).toBe(MAX_DIAGNOSTICS_LENGTH);
    expect(url.length).toBeLessThan(8000);
  });
});

// The form's field ids are what buildReportUrl fills in.
describe('problem-report issue form', () => {
  it('exists under the template name and has the store and diagnostics fields', () => {
    const form = readFileSync(fileURLToPath(new URL(`../../../.github/ISSUE_TEMPLATE/${REPORT_TEMPLATE}`, import.meta.url)), 'utf8');

    expect(form).toMatch(/^\s+id: store$/m);
    expect(form).toMatch(/^\s+id: diagnostics$/m);
  });
});
