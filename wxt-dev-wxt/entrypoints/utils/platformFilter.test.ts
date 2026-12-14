import { describe, expect, it } from 'vitest';
import { Platforms } from '../enums/platforms';
import { FreeGame } from '../types/freeGame';
import { ALL_PLATFORMS, isShownByFilter, platformsWithGames, shortStoreName, withClaimedLast } from './platformFilter';

const game = (platform: Platforms): FreeGame => ({ title: 'A game', platform, link: 'https://example.com/a', img: '' });

describe('shortStoreName', () => {
  it('shortens the long store names and keeps the rest', () => {
    expect(shortStoreName(Platforms.Epic)).toBe('Epic');
    expect(shortStoreName(Platforms.PrimeGaming)).toBe('Prime');
    expect(shortStoreName('Epic Games Store')).toBe('Epic');
    expect(shortStoreName('Amazon Games App')).toBe('Amazon Games');
    expect(shortStoreName(Platforms.Steam)).toBe('Steam');
    expect(shortStoreName('Microsoft Store')).toBe('Microsoft Store');
  });
});

describe('platformsWithGames', () => {
  it('lists only the stores that have a game, in the chips\' order', () => {
    const games = [game(Platforms.Steam), game(Platforms.Epic), game(Platforms.Epic)];
    expect(platformsWithGames(games)).toEqual([Platforms.Epic, Platforms.Steam]);
  });

  it('is empty without games', () => {
    expect(platformsWithGames([])).toEqual([]);
  });
});

describe('isShownByFilter', () => {
  it('follows the picked chips while there are two stores or more', () => {
    const chips = [Platforms.Epic, Platforms.Steam];
    expect(isShownByFilter(game(Platforms.Epic), chips, [Platforms.Epic])).toBe(true);
    expect(isShownByFilter(game(Platforms.Steam), chips, [Platforms.Epic])).toBe(false);
  });

  // No chip is shown then, so a store hidden earlier couldn't be shown again.
  it('shows every game when only one store has games', () => {
    expect(isShownByFilter(game(Platforms.Epic), [Platforms.Epic], [Platforms.Steam])).toBe(true);
  });

  it('starts with every store picked', () => {
    expect(ALL_PLATFORMS).toEqual([Platforms.Epic, Platforms.PrimeGaming, Platforms.Steam, Platforms.GOG, Platforms.IndieGala]);
  });
});

// Games still to claim lead each section; the order otherwise stays the stores' own.
describe('withClaimedLast', () => {
  it('moves games already on the account to the end, keeping both groups in order', () => {
    const games = [
      { ...game(Platforms.Epic), title: 'A', claimed: true },
      { ...game(Platforms.Epic), title: 'B' },
      { ...game(Platforms.Steam), title: 'C', claimed: true },
      { ...game(Platforms.Steam), title: 'D', claimed: false },
    ];
    expect(withClaimedLast(games).map((g) => g.title)).toEqual(['B', 'D', 'A', 'C']);
  });
});
