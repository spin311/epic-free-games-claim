// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { setStorageItem } from '@/entrypoints/hooks/useStorage.ts';
import { Platforms } from '@/entrypoints/enums/platforms.ts';
import { HEALTH_KEYS, PlatformHealth } from '@/entrypoints/utils/health.ts';
import { ACCESS_GROUP_ORIGINS } from '@/entrypoints/utils/optionalAccess.ts';
import { logActivity } from '@/entrypoints/utils/activityLog.ts';
import { ALARM_NAME } from '@/entrypoints/utils/scheduling.ts';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  buildReportUrl,
  collectDiagnostics,
  describeHealth,
  MAX_DETAIL_LENGTH,
  MAX_DIAGNOSTICS_LENGTH,
  MAX_REPORT_URL_LENGTH,
  openProblemReport,
  pasteReportUrl,
  REPORT_TEMPLATE,
  reportClipboardText,
} from './problemReport';

// Shown: never OK, or failing for more than 20 hours.
const NETWORK_FAILURE: PlatformHealth = {
  lastOkAt: null,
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
      'network at 2026-11-14T05:30:00.000Z: store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions answered 503 (never OK)',
    );
  });

  it('says since when a "can\'t reach" has been failing', () => {
    const health: PlatformHealth = {
      lastOkAt: '2026-11-12T08:00:00.000Z',
      lastError: { ...NETWORK_FAILURE.lastError!, since: '2026-11-13T05:00:00.000Z' },
    };

    expect(describeHealth(health)).toBe(
      'network at 2026-11-14T05:30:00.000Z, failing since 2026-11-13T05:00:00.000Z: ' +
      'store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions answered 503 (last OK 2026-11-12T08:00:00.000Z)',
    );
  });

  // The popup shows nothing yet, but a report filed for anything else still
  // says the store could not be reached, and when.
  it('still gives a "can\'t reach" the popup does not show yet, as not shown', () => {
    const health: PlatformHealth = {
      lastOkAt: '2026-11-14T01:00:00.000Z',
      lastError: { ...NETWORK_FAILURE.lastError!, since: '2026-11-14T02:30:00.000Z' },
    };

    expect(describeHealth(health)).toBe(
      'OK (last 2026-11-14T01:00:00.000Z); not shown yet: network at 2026-11-14T05:30:00.000Z, ' +
      'failing since 2026-11-14T02:30:00.000Z: store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions answered 503',
    );
  });

  it('names a claim tab\'s explanation by its key', () => {
    const health: PlatformHealth = {
      lastOkAt: null,
      lastError: { problem: 'captcha', detail: '', detailKey: 'healthEpicCaptcha', at: '2026-11-14T05:30:00.000Z' },
    };

    expect(describeHealth(health)).toBe('captcha at 2026-11-14T05:30:00.000Z: healthEpicCaptcha (never OK)');
  });

  it('adds the claim tab\'s note on what its page showed', () => {
    const health: PlatformHealth = {
      lastOkAt: null,
      lastError: { problem: 'changed', detail: 'buy button "Unavailable"', detailKey: 'healthEpicGetButtonMissing', at: '2026-11-27T19:40:53.258Z', since: '2026-11-26T19:40:53.258Z' },
    };

    expect(describeHealth(health)).toBe('changed at 2026-11-27T19:40:53.258Z, failing since 2026-11-26T19:40:53.258Z: healthEpicGetButtonMissing (buy button "Unavailable") (never OK)');
  });

  // A first missing buy button waits for a second one; a fresh install has no OK yet.
  it('lists a problem not shown yet on a store that never had an OK', () => {
    const health: PlatformHealth = {
      lastOkAt: null,
      lastError: { problem: 'changed', detail: 'no buy button', detailKey: 'healthEpicGetButtonMissing', at: '2026-12-17T11:21:00.000Z', since: '2026-12-17T11:21:00.000Z' },
    };

    expect(describeHealth(health)).toBe('never OK; not shown yet: changed at 2026-12-17T11:21:00.000Z: healthEpicGetButtonMissing (no buy button)');
  });

  it.each([
    ['dismissed', 'dismissed'],
    ['gameGone', 'game no longer listed'],
    ['update', 'update'],
    ['storeOff', 'store off'],
  ] as const)('says a problem set aside as %s was set aside, not "not shown yet"', (why, words) => {
    const health: PlatformHealth = {
      lastOkAt: '2026-11-14T01:00:00.000Z',
      lastError: { problem: 'captcha', detail: 'hCaptcha', at: '2026-11-14T05:30:00.000Z' },
      dismissedAt: '2026-11-14T06:00:00.000Z',
      dismissedWhy: why,
    };

    expect(describeHealth(health)).toBe(
      `OK (last 2026-11-14T01:00:00.000Z); set aside at 2026-11-14T06:00:00.000Z (${words}): captcha at 2026-11-14T05:30:00.000Z: hCaptcha`,
    );
  });

  it.each(['somethingNew', 'toString', undefined])('words a set-aside reason it does not know (%s) as dismissed', (why) => {
    const health = {
      lastOkAt: null,
      lastError: { problem: 'captcha', detail: 'hCaptcha', at: '2026-11-14T05:30:00.000Z' },
      dismissedAt: '2026-11-14T06:00:00.000Z',
      dismissedWhy: why,
    } as unknown as PlatformHealth;

    expect(describeHealth(health)).toBe('never OK; set aside at 2026-11-14T06:00:00.000Z (dismissed): captcha at 2026-11-14T05:30:00.000Z: hCaptcha');
  });

  it('says never OK when a set-aside problem has no success before it', () => {
    const health: PlatformHealth = {
      lastOkAt: null,
      lastError: { problem: 'captcha', detail: '', detailKey: 'healthEpicCaptcha', at: '2026-11-14T05:30:00.000Z' },
      dismissedAt: '2026-11-14T06:00:00.000Z',
      dismissedWhy: 'dismissed',
    };

    expect(describeHealth(health)).toBe(
      'never OK; set aside at 2026-11-14T06:00:00.000Z (dismissed): captcha at 2026-11-14T05:30:00.000Z: healthEpicCaptcha',
    );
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

// Firefox: FGC declares to Mozilla that it collects no data, so nothing from
// the browser goes into the form's address; the details go to the clipboard.
describe('pasteReportUrl', () => {
  it('opens the form with only the template, leaving Diagnostics empty', () => {
    const url = new URL(pasteReportUrl());

    expect(`${url.origin}${url.pathname}`).toBe('https://github.com/spin311/epic-free-games-claim/issues/new');
    expect([...url.searchParams.entries()]).toEqual([['template', REPORT_TEMPLATE]]);
  });
});

describe('reportClipboardText', () => {
  it("starts with the store warning's title, which Firefox can't put in the address", () => {
    expect(reportClipboardText('Extension: 4.1.5', { platform: Platforms.Epic, problem: 'network' }))
      .toBe("[Epic Games] Can't reach store\nExtension: 4.1.5");
  });

  it('is the diagnostics alone for the footer report', () => {
    expect(reportClipboardText('Extension: 4.1.5')).toBe('Extension: 4.1.5');
  });
});

describe('openProblemReport', () => {
  const writeText = vi.fn<(text: string) => Promise<void>>();
  const openedUrls: string[] = [];

  beforeEach(() => {
    fakeBrowser.reset();
    fakeBrowser.runtime.getManifest = (() => ({ version: '4.1.5' })) as unknown as typeof fakeBrowser.runtime.getManifest;
    vi.spyOn(fakeBrowser.permissions, 'contains').mockResolvedValue(false);
    openedUrls.length = 0;
    vi.spyOn(fakeBrowser.tabs, 'create').mockImplementation((async ({ url }: { url?: string }) => {
      openedUrls.push(url ?? '');
      return {};
    }) as unknown as typeof fakeBrowser.tabs.create);
    writeText.mockReset().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { userAgent: 'Test browser', clipboard: { writeText } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('in Firefox copies the details and keeps them out of the address', async () => {
    await openProblemReport({ platform: Platforms.Epic, problem: 'network' }, true);

    expect(writeText).toHaveBeenCalledOnce();
    const copied = writeText.mock.calls[0][0];
    expect(copied).toMatch(/^\[Epic Games\] Can't reach store\nExtension: 4\.1\.5\n/);
    expect(openedUrls).toEqual([pasteReportUrl()]);
  });

  it('in Firefox opens the bare form when the clipboard refuses', async () => {
    writeText.mockRejectedValue(new Error('Clipboard write was blocked'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await openProblemReport(undefined, true);

    expect(openedUrls).toEqual([pasteReportUrl()]);
  });

  it('in Chrome fills the details into the address, as before', async () => {
    await openProblemReport({ platform: Platforms.Epic, problem: 'network' }, false);

    expect(writeText).not.toHaveBeenCalled();
    const url = new URL(openedUrls[0]);
    expect(url.searchParams.get('title')).toBe("[Epic Games] Can't reach store");
    expect(url.searchParams.get('store')).toBe('Epic Games');
    expect(url.searchParams.get('diagnostics')).toMatch(/^Extension: 4\.1\.5\n/);
  });

  it('opens one form for a double click', async () => {
    await Promise.all([openProblemReport(undefined, true), openProblemReport(undefined, true)]);

    expect(writeText).toHaveBeenCalledOnce();
    expect(openedUrls).toHaveLength(1);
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

    const text = await collectDiagnostics(grantedNothing);

    expect(text).toContain('Extension: 3.7.0');
    expect(text).toContain('Browser: ');
    expect(text).toContain('Language: en-US');
    expect(text).toContain('Epic Games: on, logged in');
    expect(text).toContain('  check: network at 2026-11-14T05:30:00.000Z');
    expect(text).toContain('  claim: no record');
    for (const platform of Object.values(Platforms)) expect(text).toContain(`${platform}: `);
  });

  // For "Doesn't run by itself" reports.
  it('gives the schedule: switch, frequency, last run and next check', async () => {
    await setStorageItem('claimFrequency', 'daily');
    await setStorageItem('claimHour', 10);
    await setStorageItem('lastOpened', '2026-11-30T09:00:12.000Z');
    await fakeBrowser.alarms.create(ALARM_NAME, { when: Date.parse('2026-11-30T10:00:00.000Z'), periodInMinutes: 1440 });

    expect(await collectDiagnostics(grantedNothing)).toContain(
      'Schedule: on, daily at 10:00; last run 2026-11-30T09:00:12.000Z; next check 2026-11-30T10:00:00.000Z',
    );
  });

  it('names the first claim while waiting', async () => {
    await setStorageItem('firstClaimAt', '2026-12-04T10:30:00.000Z');
    await fakeBrowser.alarms.create('firstClaim', { when: Date.parse('2026-12-04T10:30:00.000Z') });

    const text = await collectDiagnostics(grantedNothing);

    expect(text).toContain('first claim at 2026-12-04T10:30:00.000Z');
    expect(text).toContain('first claim alarm 2026-12-04T10:30:00.000Z');
  });

  it('names the unlock check while it is set', async () => {
    await fakeBrowser.alarms.create('epicUnlock', { when: Date.parse('2026-12-19T16:03:00.000Z') });

    expect(await collectDiagnostics(grantedNothing)).toContain('unlock check 2026-12-19T16:03:00.000Z');
  });

  it('does not mention an unlock check without the alarm', async () => {
    expect(await collectDiagnostics(grantedNothing)).not.toContain('unlock check');
  });

  it('does not mention the first claim without a wait or alarm', async () => {
    expect(await collectDiagnostics(grantedNothing)).not.toContain('first claim');
  });

  // "Nothing gets claimed" reports: list-only mode claims nothing by design.
  it('says when list-only mode is on, after the switch and frequency', async () => {
    await setStorageItem('listOnly', true);

    expect(await collectDiagnostics(grantedNothing)).toContain('Schedule: on, daily, list only; last run never');
  });

  it('says when it is switched off or never ran', async () => {
    await setStorageItem('active', false);

    expect(await collectDiagnostics(grantedNothing)).toContain('Schedule: off, daily; last run never; next check none');
  });

  it('lists the optional site access granted', async () => {
    const grantedGog = {
      contains: async ({ origins }: { origins?: string[] }) =>
        JSON.stringify(origins) === JSON.stringify(ACCESS_GROUP_ORIGINS.gog),
    };

    expect(await collectDiagnostics(grantedGog)).toContain('Site access: gog');
    expect(await collectDiagnostics(grantedNothing)).toContain('Site access: none');
  });

  it("gives Epic's extra sources as the background applies them", async () => {
    await setStorageItem('epicCheck', true);
    await setStorageItem('epicAndroidCheck', true);

    expect(await collectDiagnostics(grantedNothing)).toContain(
      'Epic Games: on, login unknown; -100% sales on, no site access; Android on, no site access; iOS off',
    );
  });

  // Reports of Epic signed out at every browser start (#430, #444): how often a sign-in didn't last.
  it("adds how often Epic's sign-in turned into a sign-out in the last 14 days", async () => {
    await setStorageItem('epicCheck', true);
    const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
    await setStorageItem('epicSignOuts', [new Date(Date.now() - 20 * 24 * 3_600_000).toISOString(), hoursAgo(30), hoursAgo(5)]);

    expect(await collectDiagnostics(grantedNothing)).toContain('iOS off; account select off; signed out after a sign-in 2 times in 14 days');
  });

  it('says nothing about sign-outs while none was recorded', async () => {
    await setStorageItem('epicCheck', true);

    expect(await collectDiagnostics(grantedNothing)).not.toContain('signed out after a sign-in');
  });

  // Epic keeps its claims apart from its list, by product key (epicClaimed), so a
  // report reading only the list shows every claimed game as "tried".
  it("lists a store's current free games with what happened to each", async () => {
    const link = (slug: string) => `https://store.epicgames.com/en-US/p/${slug}`;
    await setStorageItem('epicCheck', true);
    await setStorageItem('epicGames', [
      { title: 'Firestone – Idle Clicker Online RPG', link: link('firestone') },
      { title: 'Bread and Fred', link: link('bread-and-fred') },
      { title: 'Next Week', link: link('next'), future: true },
      { title: 'New Today', link: link('new') },
    ]);
    await setStorageItem('epicClaimed', ['p/firestone']);
    await setStorageItem('epicClaimAttempts', {
      [link('firestone')]: '2026-11-27T19:40:20.000Z',
      [link('bread-and-fred')]: '2026-11-27T19:40:30.000Z',
    });

    expect(await collectDiagnostics(grantedNothing)).toContain(
      '  games: Firestone – Idle Clicker Online RPG: claimed; Bread and Fred: tried 2026-11-27T19:40:30.000Z; New Today: not tried',
    );
  });

  it('says which Epic games are not available in the region', async () => {
    const link = (slug: string) => `https://store.epicgames.com/en-US/p/${slug}`;
    await setStorageItem('epicCheck', true);
    await setStorageItem('epicGames', [
      { title: 'Pinlody Midnight Gold', link: link('pinlody-midnight-gold-0befd9') },
      { title: 'Julai', link: link('julai-03ca17') },
    ]);
    await setStorageItem('epicUnavailable', ['p/pinlody-midnight-gold-0befd9']);

    expect(await collectDiagnostics(grantedNothing)).toContain('  games: Pinlody Midnight Gold: not available here; Julai: not tried');
  });

  // Nothing stores a switch's default, and runs read an untouched Steam or Epic switch as on.
  it('reads untouched store switches as runs do: Steam and Epic on, the others off', async () => {
    await setStorageItem('steamGames', [{ title: 'Starter Pack', link: 'https://store.steampowered.com/app/844890/' }]);

    const text = await collectDiagnostics(grantedNothing);

    expect(text).toContain('Steam: on, login unknown');
    expect(text).toContain('  games: Starter Pack: not tried');
    expect(text).toContain('Epic Games: on, login unknown');
    expect(text).toContain('GOG: off');
    expect(text).toContain('Prime Gaming: off');
  });

  it('says which rule skips a game', async () => {
    await setStorageItem('steamCheck', true);
    await setStorageItem('skipMature', true);
    await setStorageItem('steamGames', [
      { title: 'Dying Light - Hellraid', link: 'https://store.steampowered.com/app/1300710/', traits: { contentDescriptorIds: [2, 5] } },
      { title: 'Starter Pack', link: 'https://store.steampowered.com/app/844890/', traits: { contentDescriptorIds: [] } },
    ]);

    expect(await collectDiagnostics(grantedNothing)).toContain(
      '  games: Dying Light - Hellraid: skipped: mature content; Starter Pack: not tried',
    );
  });

  it('lists the skip rules, and the AI one without its site access', async () => {
    expect(await collectDiagnostics(grantedNothing)).toContain('Skip rules: none');

    await setStorageItem('skipAiDisclosed', true);
    await setStorageItem('skipMature', true);
    await setStorageItem('steamMinPositivePercent', 70);
    await setStorageItem('skipTags', ['horror', 'anime']);

    expect(await collectDiagnostics(grantedNothing)).toContain(
      'Skip rules: AI disclosure (no site access); mature content; min rating 70%; tags horror, anime',
    );
  });

  it('says when a Steam game was last tried', async () => {
    const link = 'https://store.steampowered.com/app/204450/Call_of_Juarez_Gunslinger/';
    await setStorageItem('steamCheck', true);
    await setStorageItem('steamGames', [{ title: 'Call of Juarez: Gunslinger', link }]);
    await setStorageItem('steamClaimAttempts', { [link]: '2026-12-10T12:42:38.000Z' });

    expect(await collectDiagnostics(grantedNothing)).toContain(
      '  games: Call of Juarez: Gunslinger: tried 2026-12-10T12:42:38.000Z',
    );
  });

  // Without IndieGala's attempts, every freebie reads "not tried" even after its
  // claim tab answered.
  it("gives IndieGala's freebies claimed, tried (when) or not tried", async () => {
    const link = (slug: string) => `https://freebies.indiegala.com/${slug}`;
    await setStorageItem('indieGalaCheck', true);
    await setStorageItem('indieGalaGames', [
      { title: 'My Darkest Witch', link: link('my-darkest-witch'), claimed: true },
      { title: 'ANCIENT EVIL', link: link('ancient-evil') },
      { title: 'Leaper', link: link('leaper') },
    ]);
    await setStorageItem('indieGalaClaimAttempts', {
      [link('my-darkest-witch')]: '2026-12-09T08:00:00.000Z',
      [link('ancient-evil')]: '2026-12-09T08:00:03.000Z',
    });

    expect(await collectDiagnostics(grantedNothing)).toContain(
      '  games: My Darkest Witch: claimed; ANCIENT EVIL: tried 2026-12-09T08:00:03.000Z; Leaper: not tried',
    );
  });

  it('says when a store that is on lists no free game', async () => {
    await setStorageItem('epicCheck', true);

    expect(await collectDiagnostics(grantedNothing)).toMatch(/Epic Games: on[^\n]*\n(  [^\n]*\n)*  games: none listed/);
  });

  // Stored data is read as found: a damaged record must not break the report.
  it("reads Epic's games as unclaimed when its claim record is not a list of keys", async () => {
    await setStorageItem('epicCheck', true);
    await setStorageItem('epicGames', [{ title: 'Bread and Fred', link: 'https://store.epicgames.com/en-US/p/bread-and-fred' }]);
    await setStorageItem('epicClaimed', 'p/bread-and-fred');

    expect(await collectDiagnostics(grantedNothing)).toContain('  games: Bread and Fred: not tried');
  });

  it('ends with the recent activity, newest first', async () => {
    await logActivity('run (scheduled): Epic Games OK; 1 claim tab', new Date('2026-11-27T19:40:20.000Z'));
    await logActivity('Epic Games claim store.epicgames.com/p/game: changed', new Date('2026-11-27T19:40:53.000Z'));

    const text = await collectDiagnostics(grantedNothing);

    expect(text.endsWith([
      'Recent activity (newest first):',
      '  2026-11-27T19:40:53.000Z Epic Games claim store.epicgames.com/p/game: changed',
      '  2026-11-27T19:40:20.000Z run (scheduled): Epic Games OK; 1 claim tab',
    ].join('\n'))).toBe(true);
  });

  it('keeps within its length by leaving out the oldest activity', async () => {
    for (let i = 0; i < 30; i++) await logActivity(`entry ${i} ${'x'.repeat(180)}`, new Date(Date.UTC(2026, 10, 30, 12, i)));

    const text = await collectDiagnostics(grantedNothing);

    expect(text.length).toBeLessThanOrEqual(MAX_DIAGNOSTICS_LENGTH);
    expect(text).toContain('entry 29');
    expect(text).not.toContain('entry 0 ');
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

  it("gives Fab's switch, sign-in, health and assets, and Fab off while Epic Games is", async () => {
    const grantedFab = {
      contains: async ({ origins }: { origins?: string[] }) =>
        JSON.stringify(origins) === JSON.stringify(ACCESS_GROUP_ORIGINS.fab),
    };
    await setStorageItem('fabCheck', true);
    await setStorageItem('fabLoggedIn', true);
    await setStorageItem(HEALTH_KEYS[Platforms.Fab], {
      lastOkAt: null,
      lastError: { problem: 'changed', detail: "Fab's free content list has no tiles", at: '2026-12-16T05:30:00.000Z' },
    });
    await setStorageItem('fabGames', [
      { title: 'Frostscape', link: 'https://www.fab.com/listings/d998e898-995e-4287-a765-7f60df233438', claimed: true },
      { title: 'Rocks', link: 'https://www.fab.com/listings/26d11592-c261-4c4f-be68-30f25f0d837d' },
    ]);
    await setStorageItem('fabClaimAttempts', { 'https://www.fab.com/listings/26d11592-c261-4c4f-be68-30f25f0d837d': '2026-12-16T05:00:00.000Z' });

    const text = await collectDiagnostics(grantedFab);

    expect(text).toContain([
      'Fab: on, logged in; licence professional',
      "  check: changed at 2026-12-16T05:30:00.000Z: Fab's free content list has no tiles (never OK)",
      '  claim: no record',
      '  games: Frostscape: claimed; Rocks: tried 2026-12-16T05:00:00.000Z',
    ].join('\n'));
    await setStorageItem('fabLicense', 'personal');
    expect(await collectDiagnostics(grantedFab)).toContain('Fab: on, logged in; licence personal\n');
    expect(await collectDiagnostics(grantedNothing)).toContain('Fab: on, no site access');
    await setStorageItem('epicCheck', false);
    expect(await collectDiagnostics(grantedFab)).toContain('Fab: off');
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

  // Encoded, one "–" or CJK character takes 9 characters of the URL.
  it('keeps the URL within its limit for text that encodes long', () => {
    const url = buildReportUrl('Bread – 面包\n'.repeat(400), { platform: Platforms.Epic, problem: 'changed' });

    expect(url.length).toBeLessThanOrEqual(MAX_REPORT_URL_LENGTH);
    expect(new URL(url).searchParams.get('diagnostics')).toMatch(/^Bread – 面包\n/);
  });
});

// The form's field ids are what buildReportUrl fills in.
describe('problem-report issue form', () => {
  it('exists under the template name and has the store and diagnostics fields', () => {
    const form = readFileSync(fileURLToPath(new URL(`../../../.github/ISSUE_TEMPLATE/${REPORT_TEMPLATE}`, import.meta.url)), 'utf8');

    expect(form).toMatch(/^\s+id: store$/m);
    expect(form).toMatch(/^\s+id: diagnostics$/m);
  });

  it('names every store in the Store field', () => {
    const form = readFileSync(fileURLToPath(new URL(`../../../.github/ISSUE_TEMPLATE/${REPORT_TEMPLATE}`, import.meta.url)), 'utf8');
    const field = form.slice(form.indexOf('id: store'), form.indexOf('id: what-happened'));

    for (const platform of Object.values(Platforms)) expect(field).toContain(platform);
  });

  // So a Firefox report can't go out without the pasted diagnostics.
  it('requires Diagnostics and asks for the paste in its placeholder', () => {
    const form = readFileSync(fileURLToPath(new URL(`../../../.github/ISSUE_TEMPLATE/${REPORT_TEMPLATE}`, import.meta.url)), 'utf8');
    const field = form.slice(form.indexOf('id: diagnostics'));

    expect(field).toMatch(/^\s+placeholder: .*[Pp]aste/m);
    expect(field).toMatch(/validations:\s+required: true/);
  });
});
