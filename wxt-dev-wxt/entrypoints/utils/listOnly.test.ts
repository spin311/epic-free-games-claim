// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { Platforms } from '@/entrypoints/enums/platforms';
import { FreeGame } from '@/entrypoints/types/freeGame';
import { AccessGroup } from '@/entrypoints/utils/optionalAccess';
import { canClaimFromCard, canOpenFromCard, isListOnly, parseGamePick, pickablePlatforms } from './listOnly';

const ALL_GROUPS: ReadonlySet<AccessGroup> = new Set(['gog', 'indieGala', 'primeGaming', 'fab'] as AccessGroup[]);

function game(platform: Platforms, extra: Partial<FreeGame> = {}): FreeGame {
  return { title: 'A game', platform, link: 'https://example.com/a', img: '', ...extra };
}

describe('isListOnly', () => {
  it('is on only for a stored true', () => {
    expect(isListOnly(true)).toBe(true);
    expect(isListOnly(false)).toBe(false);
    expect(isListOnly(null)).toBe(false);
    expect(isListOnly('true')).toBe(false);
  });
});

describe('pickablePlatforms', () => {
  it('has Epic and Steam on a fresh install, as their switches default on', () => {
    expect([...pickablePlatforms({}, ALL_GROUPS)].sort()).toEqual([Platforms.Epic, Platforms.Steam]);
  });

  it('adds GOG and IndieGala once switched on with their site access', () => {
    const platforms = pickablePlatforms({ gogCheck: true, indieGalaCheck: true, primeGamingCheck: true }, ALL_GROUPS);
    expect([...platforms].sort()).toEqual([Platforms.Epic, Platforms.GOG, Platforms.IndieGala, Platforms.Steam]);
  });

  it('adds Fab once switched on with its site access, and not without it', () => {
    expect(pickablePlatforms({ fabCheck: true }, ALL_GROUPS).has(Platforms.Fab as never)).toBe(true);
    expect(pickablePlatforms({ fabCheck: true }, new Set()).has(Platforms.Fab as never)).toBe(false);
  });

  // A claim tab there needs the store's content script, registered only
  // while its hosts are granted.
  it('leaves out GOG and IndieGala without their site access', () => {
    const platforms = pickablePlatforms({ gogCheck: true, indieGalaCheck: true }, new Set());
    expect([...platforms].sort()).toEqual([Platforms.Epic, Platforms.Steam]);
  });

  it('leaves out a store that is switched off', () => {
    expect([...pickablePlatforms({ epicCheck: false, steamCheck: false }, ALL_GROUPS)]).toEqual([]);
  });

  // Its claims page claims every unclaimed offer in one visit.
  it('never has Prime Gaming', () => {
    expect(pickablePlatforms({ primeGamingCheck: true }, ALL_GROUPS).has(Platforms.PrimeGaming as never)).toBe(false);
  });
});

// "Open" is for claiming on the store's own page, without the extension.
describe('canOpenFromCard', () => {
  it.each(Object.values(Platforms))('shows Open on a free %s game in list-only mode', (platform) => {
    expect(canOpenFromCard(game(platform), true)).toBe(true);
  });

  it('shows no Open while list-only is off: the whole card opens the page', () => {
    expect(canOpenFromCard(game(Platforms.Epic), false)).toBe(false);
  });

  it('shows no Open on an upcoming game or one already on the account', () => {
    expect(canOpenFromCard(game(Platforms.Epic, { future: true }), true)).toBe(false);
    expect(canOpenFromCard(game(Platforms.Steam, { claimed: true }), true)).toBe(false);
  });
});

describe('canClaimFromCard', () => {
  const stores = pickablePlatforms({ gogCheck: true, indieGalaCheck: true, primeGamingCheck: true }, ALL_GROUPS);

  // Also outside list-only mode: a claim that failed today waits a day for its retry, and a new
  // install waits 30 minutes before its first run.
  it.each([Platforms.Epic, Platforms.Steam, Platforms.GOG, Platforms.IndieGala])('shows Claim on a free %s game not yet on the account', (platform) => {
    expect(canClaimFromCard(game(platform), stores)).toBe(true);
  });

  it('shows Claim on games the rules skip or Epic does not sell here', () => {
    expect(canClaimFromCard(game(Platforms.Steam, { traits: { contentDescriptorIds: [2] } }), stores)).toBe(true);
    expect(canClaimFromCard(game(Platforms.Epic, { unavailable: true }), stores)).toBe(true);
  });

  it('shows no Claim on Prime Gaming cards', () => {
    expect(canClaimFromCard(game(Platforms.PrimeGaming), stores)).toBe(false);
  });

  it('shows no Claim on an upcoming game', () => {
    expect(canClaimFromCard(game(Platforms.Epic, { future: true }), stores)).toBe(false);
  });

  it('shows no Claim on a game already on the account', () => {
    expect(canClaimFromCard(game(Platforms.Steam, { claimed: true }), stores)).toBe(false);
  });

  it('shows no Claim on a store it cannot claim from right now', () => {
    expect(canClaimFromCard(game(Platforms.GOG), pickablePlatforms({}, ALL_GROUPS))).toBe(false);
  });
});

describe('parseGamePick', () => {
  it('reads a pickable store and a link', () => {
    expect(parseGamePick({ platform: Platforms.IndieGala, link: 'https://freebies.indiegala.com/leaper' }))
      .toEqual({ platform: Platforms.IndieGala, link: 'https://freebies.indiegala.com/leaper' });
  });

  it.each([
    ['Prime Gaming', { platform: Platforms.PrimeGaming, link: 'https://luna.amazon.com/claims/home' }],
    ['an unknown store', { platform: 'Origin', link: 'https://example.com' }],
    ['no link', { platform: Platforms.Epic }],
    ['an empty link', { platform: Platforms.Epic, link: '' }],
    ['a link that is no string', { platform: Platforms.Epic, link: 42 }],
    ['nothing', undefined],
    ['a string', 'Epic Games'],
  ])('refuses %s', (_name, data) => {
    expect(parseGamePick(data)).toBeNull();
  });
});
