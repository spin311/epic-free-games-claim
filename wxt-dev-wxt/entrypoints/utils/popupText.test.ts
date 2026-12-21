import { afterEach, describe, it, expect, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { canRetryClaim, cardDescription, checkTimesLabel, claimedDateLabel, firstClaimLabel, lastCheckLabel, loginDisplay, claimedCountLabel, gameDateLabel, healthHelp, healthTooltip, manualRunLabel, pendingReasonText, platformLabel, epicWaitLabel, runStatusLabel, skipLabel } from './popupText';
import { HealthDetailKey, HealthError } from './health';
import { PendingReasonKey, PendingRedemption } from './pendingRedemptions';
import { Platforms } from '../enums/platforms';
import { FreeGame } from '../types/freeGame';

// Local noon: the labels are in the browser's own time zone, so UTC instants
// would land on another day east of about UTC+8.
function localNoon(year: number, month: number, day: number): string {
  return new Date(year, month - 1, day, 12).toISOString();
}

const NOW = new Date(localNoon(2026, 11, 8));

function game(overrides: Partial<FreeGame> = {}): FreeGame {
  return { title: 'T', platform: Platforms.Epic, link: 'https://x', img: '', ...overrides };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('claimedCountLabel', () => {
  it('uses the singular for one game', () => {
    expect(claimedCountLabel(1)).toBe('1 game claimed');
  });

  it('uses the plural otherwise, zero included', () => {
    expect(claimedCountLabel(0)).toBe('0 games claimed');
    expect(claimedCountLabel(47)).toBe('47 games claimed');
  });
});

describe('skipLabel', () => {
  it('names the rule that skips a game', () => {
    expect(skipLabel({ rule: 'ai' })).toBe('Skipped: AI disclosure');
    expect(skipLabel({ rule: 'mature' })).toBe('Skipped: mature content');
    expect(skipLabel({ rule: 'rating' })).toBe('Skipped: rating');
  });

  it("names a tag as the store's tag", () => {
    expect(skipLabel({ rule: 'tag', tag: 'visualNovel' })).toBe('Skipped: Visual Novel');
  });
});

describe('platformLabel', () => {
  it('is the platform alone for a store giveaway', () => {
    expect(platformLabel(game({ platform: Platforms.Steam }))).toBe('Steam');
  });

  it('names the store a Prime Gaming offer goes to', () => {
    expect(platformLabel(game({ platform: Platforms.PrimeGaming, store: 'GOG' }))).toBe('Prime → GOG');
  });
});

describe('claimedDateLabel', () => {
  it('is the day of the claim', () => {
    expect(claimedDateLabel({ claimedAt: localNoon(2026, 12, 13) }, NOW, 'en-US')).toBe('Dec 13');
  });

  it('adds the year for another year\'s claim', () => {
    expect(claimedDateLabel({ claimedAt: localNoon(2025, 12, 13) }, NOW, 'en-US')).toBe('Dec 13, 2025');
  });
});

describe('cardDescription', () => {
  it('is the store\'s description', () => {
    expect(cardDescription(game({ title: 'Zi', description: 'A classical tank shooter.' }))).toBe('A classical tank shooter.');
  });

  // Epic's mystery games and some bundles repeat the title.
  it('is nothing when it only repeats the title', () => {
    expect(cardDescription(game({ title: 'Mystery Game 2', description: ' mystery game 2. ' }))).toBeNull();
    expect(cardDescription(game({ title: 'Zi', description: '' }))).toBeNull();
    expect(cardDescription(game({ title: 'Zi' }))).toBeNull();
  });
});

describe('gameDateLabel', () => {
  it('says until when a current giveaway is free', () => {
    expect(gameDateLabel(game({ endDate: localNoon(2026, 11, 13) }), NOW, 'en-US')).toBe('Free until Nov 13');
  });

  it('gives an upcoming giveaway its date range', () => {
    const upcoming = game({ future: true, startDate: localNoon(2026, 11, 13), endDate: localNoon(2026, 11, 20) });
    expect(gameDateLabel(upcoming, NOW, 'en-US')).toBe('Nov 13 – Nov 20');
  });

  it('gives an upcoming giveaway without an end its start', () => {
    expect(gameDateLabel(game({ future: true, startDate: localNoon(2026, 11, 13) }), NOW, 'en-US')).toBe('From Nov 13');
  });

  it('adds the year when a date falls in another year', () => {
    expect(gameDateLabel(game({ endDate: localNoon(2027, 1, 2) }), NOW, 'en-US')).toBe('Free until Jan 2, 2027');
  });

  // A German browser shown the English catalogue: "Free until 13. Nov."
  // would mix two languages in one line.
  it("formats the date in the catalogue's language, not the browser's", () => {
    vi.spyOn(fakeBrowser.i18n, 'getUILanguage').mockReturnValue('de');

    expect(gameDateLabel(game({ endDate: localNoon(2026, 11, 13) }), NOW)).toBe('Free until Nov 13');
  });

  it('has no label without dates', () => {
    expect(gameDateLabel(game(), NOW, 'en-US')).toBeNull();
  });

  // Epic's formatter writes new Date(0) when a promotion has no end date.
  it('ignores the epoch and unparseable dates', () => {
    expect(gameDateLabel(game({ endDate: '1970-01-01T00:00:00.000Z' }), NOW, 'en-US')).toBeNull();
    expect(gameDateLabel(game({ endDate: 'soon' }), NOW, 'en-US')).toBeNull();
    expect(gameDateLabel(game({ future: true, startDate: '1970-01-01T00:00:00.000Z' }), NOW, 'en-US')).toBeNull();
  });
});

describe('healthTooltip', () => {
  const AT = '2026-11-13T09:30:00.000Z';
  const time = new Date(AT).toLocaleString('en-US');
  const error = (overrides: Partial<HealthError>): HealthError => ({ problem: 'captcha', detail: '', at: AT, ...overrides });

  it('gives a claim tab\'s explanation in the catalogue\'s words, then when', () => {
    expect(healthTooltip(error({ detailKey: 'healthEpicCaptcha' }), 'en-US'))
      .toBe(`Epic wants a captcha solved in its open tab to finish a claim (${time})`);
  });

  it('keeps a check\'s own diagnostic as it is', () => {
    expect(healthTooltip(error({ problem: 'network', detail: 'Failed to fetch' }), 'en-US')).toBe(`Failed to fetch (${time})`);
  });

  // What to do about it is the dialog's job (healthHelp), not this line's.
  it('reads the same for a changed store', () => {
    expect(healthTooltip(error({ problem: 'changed', detailKey: 'healthEpicGetButtonMissing' }), 'en-US'))
      .toBe(`Couldn't find the "Get" button on a free game's page (${time})`);
  });

  // A key a later release renamed resolves to "": the tooltip must not
  // become " (11/13/2026, ...)".
  it('falls back to the warning\'s name when a stored explanation no longer resolves', () => {
    expect(healthTooltip(error({ detailKey: 'renamedKey' as HealthDetailKey }), 'en-US')).toBe(`Needs captcha (${time})`);
    expect(healthTooltip(error({ problem: 'unfinished' }), 'en-US')).toBe(`Claim unfinished (${time})`);
  });
});

describe('pendingReasonText', () => {
  const entry = (overrides: Partial<PendingRedemption>): PendingRedemption =>
    ({ code: 'K', platform: 'Steam', title: 'T', redeemUrl: 'https://x', addedAt: '2026-11-13T09:30:00.000Z', ...overrides });

  it('translates a stored reason key', () => {
    expect(pendingReasonText(entry({ reasonKey: 'pendingReasonSteamSignedOut' }))).toBe('Sign in to Steam, then activate it');
  });

  it('shows the English reason earlier versions stored', () => {
    expect(pendingReasonText(entry({ reason: 'Steam says the key isn\'t valid' }))).toBe('Steam says the key isn\'t valid');
  });

  it('gives nothing, not an empty line, when a stored key no longer resolves', () => {
    expect(pendingReasonText(entry({ reasonKey: 'renamedKey' as PendingReasonKey }))).toBeUndefined();
    expect(pendingReasonText(entry({}))).toBeUndefined();
  });
});

describe('healthHelp', () => {
  it('explains a problem with the store\'s name in it', () => {
    expect(healthHelp('network', 'Epic Games')).toContain('couldn\'t connect to Epic Games');
    expect(healthHelp('changed', 'GOG')).toMatch(/^GOG answered/);
  });

  it('has an explanation for every problem', () => {
    for (const problem of ['network', 'changed', 'captcha', 'action', 'unfinished'] as const) {
      expect(healthHelp(problem, 'Steam')).toContain('Steam');
      expect(healthHelp(problem, 'Steam', true)).toContain('Steam');
    }
  });

  // In list-only mode the dialog has no Try again and no run claims it
  // later: the game's card is where it's claimed again.
  it("points to the game's card instead of Try again in list-only mode", () => {
    for (const problem of ['action', 'unfinished'] as const) {
      expect(healthHelp(problem, 'Epic Games')).toContain('Try again');
      expect(healthHelp(problem, 'Epic Games', true)).not.toContain('Try again');
      expect(healthHelp(problem, 'Epic Games', true)).toContain("Claim on the game's card");
    }
  });

  it('says the same as always about the other problems in list-only mode', () => {
    for (const problem of ['network', 'changed', 'captcha'] as const) {
      expect(healthHelp(problem, 'Epic Games', true)).toBe(healthHelp(problem, 'Epic Games'));
    }
  });

  // Fab's tab is always closed and its dialog has no Try again: the user passes the check on fab.com and runs again.
  it("gives Fab's own steps for its browser check, with the button each mode shows", () => {
    expect(healthHelp('action', Platforms.Fab))
      .toBe('Fab checks some browsers before it answers. Open fab.com in a tab, let the check finish, then press "Claim now".');
    expect(healthHelp('action', Platforms.Fab, true))
      .toBe('Fab checks some browsers before it answers. Open fab.com in a tab, let the check finish, then press "Check now".');
    expect(healthHelp('action', Platforms.Epic)).toContain('Try again');
    expect(healthHelp('changed', Platforms.Fab)).toBe(healthHelp('changed', 'Fab'));
    expect(healthHelp('changed', Platforms.Fab)).toMatch(/^Fab answered/);
  });

  // A -100% sale goes through Epic's checkout in Fab's claim tab, which is closed by the time the warning shows.
  it('names "Claim now" for an unfinished Fab checkout, and the card in list-only mode', () => {
    expect(healthHelp('unfinished', Platforms.Fab))
      .toBe('A claim on Fab stopped before the game was added. Press "Claim now", or it\'s tried again on the next run.');
    expect(healthHelp('unfinished', Platforms.Fab, true)).toContain("Claim on the game's card");
    expect(healthHelp('unfinished', Platforms.Epic)).toContain('Try again');
  });
});

describe('canRetryClaim', () => {
  // The captcha's tab may be gone (closed, or given up after 10 minutes):
  // the warning offers to claim again right away.
  it("offers to try again on Epic's captcha warning", () => {
    expect(canRetryClaim(Platforms.Epic, 'captcha')).toBe(true);
  });

  // An age gate or security check left for the user: once they have passed
  // it on the store, a fresh tab claims.
  it('offers it on a check Epic left for the user too', () => {
    expect(canRetryClaim(Platforms.Epic, 'action')).toBe(true);
  });

  it("offers Try again for Epic's unfinished claim", () => {
    expect(canRetryClaim(Platforms.Epic, 'unfinished')).toBe(true);
  });

  // "Try again" reruns Epic's claim for every game it lists, which list-only
  // mode leaves to the user, one card at a time.
  it('offers it in list-only mode nowhere', () => {
    for (const problem of ['captcha', 'action', 'unfinished'] as const) {
      expect(canRetryClaim(Platforms.Epic, problem, true)).toBe(false);
    }
  });

  it('offers it nowhere else', () => {
    expect(canRetryClaim(Platforms.GOG, 'unfinished')).toBe(false);
    expect(canRetryClaim(Platforms.Epic, 'changed')).toBe(false);
    expect(canRetryClaim(Platforms.Epic, 'network')).toBe(false);
    expect(canRetryClaim(Platforms.GOG, 'captcha')).toBe(false);
  });
});

describe('manualRunLabel', () => {
  it('reads Claim now, and Claiming… during a run', () => {
    expect(manualRunLabel(false, false)).toBe('Claim now');
    expect(manualRunLabel(false, true)).toBe('Claiming…');
  });

  // List-only runs claim nothing.
  it('reads Check now, and Checking… during a run, in list-only mode', () => {
    expect(manualRunLabel(true, false)).toBe('Check now');
    expect(manualRunLabel(true, true)).toBe('Checking…');
  });
});

describe('runStatusLabel', () => {
  it('reads Claiming…, or Checking… in list-only mode', () => {
    expect(runStatusLabel(false, null)).toBe('Claiming…');
    expect(runStatusLabel(true, null)).toBe('Checking…');
  });

  it('counts the claim tabs while a store\'s claims go on', () => {
    expect(runStatusLabel(false, { current: 2, total: 5 })).toBe('Claiming 2 of 5');
  });

  // Switched on mid-run, list-only mode lets the claim tab already open finish.
  it('counts them in list-only mode too', () => {
    expect(runStatusLabel(true, { current: 2, total: 5 })).toBe('Claiming 2 of 5');
  });
});

describe('epicWaitLabel', () => {
  const now = new Date(NOW);

  it('is nothing without a stored wait, with a bad one or a past one', () => {
    expect(epicWaitLabel(undefined, now)).toBeNull();
    expect(epicWaitLabel('soon', now)).toBeNull();
    expect(epicWaitLabel(Number.NaN, now)).toBeNull();
    expect(epicWaitLabel(now.getTime() - 1000, now)).toBeNull();
    expect(epicWaitLabel(now.getTime(), now)).toBeNull();
  });

  it('counts down as m:ss', () => {
    expect(epicWaitLabel(now.getTime() + 220_000, now)).toBe('Next Epic game in 3:40');
    expect(epicWaitLabel(now.getTime() + 59_000, now)).toBe('Next Epic game in 0:59');
  });
});

describe('loginDisplay', () => {
    it.each([
        [true, false, 'signedIn'],
        [true, true, 'accountWarning'],
        [false, false, 'signedOut'],
        [false, true, 'signedOut'],
        [null, false, 'unchecked'],
        [null, true, 'unchecked'],
        [undefined, false, 'unchecked'],
        [undefined, true, 'unchecked'],
    ] as const)('state %s with warning %s shows %s', (state, warning, expected) => {
        expect(loginDisplay(state as boolean | null, warning)).toBe(expected);
    });
});

describe('firstClaimLabel', () => {
  const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();
  const now = new Date(2026, 11, 8, 10, 0);

  it('names the time when the first claim is later today', () => {
    expect(firstClaimLabel(at(8, 10, 30), now, 'en-GB')).toBe('First claim at 10:30');
  });

  it('says tomorrow when the first claim falls on another day', () => {
    expect(firstClaimLabel(at(9, 0, 5), now, 'en-GB')).toBe('First claim tomorrow at 00:05');
  });

  it('says it starts in a moment once the time has come', () => {
    expect(firstClaimLabel(at(8, 9, 0), now, 'en-GB')).toBe('First claim starts in a moment');
    expect(firstClaimLabel(now.toISOString(), now, 'en-GB')).toBe('First claim starts in a moment');
  });

  it('is null without a usable time', () => {
    expect(firstClaimLabel('garbage', now, 'en-GB')).toBeNull();
    expect(firstClaimLabel(null, now, 'en-GB')).toBeNull();
    expect(firstClaimLabel(undefined, now, 'en-GB')).toBeNull();
  });
});

describe('lastCheckLabel', () => {
  const now = new Date(2026, 11, 12, 14, 30);
  const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();

  it('says "just now" for a check within the last minute, with the new games', () => {
    expect(lastCheckLabel(new Date(2026, 11, 12, 14, 29, 30).toISOString(), 2, now, 'en-GB')).toBe('Checked just now, 2 new games');
  });

  it('counts a check stamped a moment after the clock the popup last read as just now', () => {
    expect(lastCheckLabel(new Date(2026, 11, 12, 14, 30, 5).toISOString(), 1, now, 'en-GB')).toBe('Checked just now, 1 new game');
  });

  it('names the time for a check earlier today', () => {
    expect(lastCheckLabel(at(12, 9, 5), 0, now, 'en-GB')).toBe('Checked at 09:05, no new games');
  });

  it('names the day for an older check', () => {
    expect(lastCheckLabel(at(11, 9, 5), 0, now, 'en-GB')).toBe('Checked on 11 Dec, 09:05, no new games');
  });

  it('is null before any check, and for a corrupt value', () => {
    expect(lastCheckLabel(null, 0, now)).toBeNull();
    expect(lastCheckLabel('not a date', 0, now)).toBeNull();
    expect(lastCheckLabel(5, 0, now)).toBeNull();
  });
});

describe('checkTimesLabel', () => {
  const now = new Date(2026, 11, 19, 14, 30);
  const checkedAt = new Date(2026, 11, 19, 14, 5).toISOString();

  it('is null before any check', () => {
    expect(checkTimesLabel(null, { kind: 'at', at: new Date(2026, 11, 19, 20, 5) }, now, 'en-GB')).toBeNull();
  });

  it('says only when the check ran when there is no next check', () => {
    expect(checkTimesLabel(checkedAt, null, now, 'en-GB')).toBe('Checked at 14:05');
  });

  it('names the time for a next check later today', () => {
    expect(checkTimesLabel(checkedAt, { kind: 'at', at: new Date(2026, 11, 19, 20, 5) }, now, 'en-GB')).toBe('Checked at 14:05, next at 20:05');
  });

  it('names the day for a next check on another day', () => {
    expect(checkTimesLabel(checkedAt, { kind: 'at', at: new Date(2026, 11, 20, 8, 0) }, now, 'en-GB')).toBe('Checked at 14:05, next on 20 Dec, 08:00');
  });

  it('says the browser start', () => {
    expect(checkTimesLabel(checkedAt, { kind: 'browserStart' }, now, 'en-GB')).toBe('Checked at 14:05, next when the browser starts');
  });

  it('says soon for a check due within a minute', () => {
    expect(checkTimesLabel(checkedAt, { kind: 'at', at: new Date(2026, 11, 19, 14, 30, 40) }, now, 'en-GB')).toBe('Checked at 14:05, next check soon');
  });
});
