import { describe, expect, it } from 'vitest';
import { Platforms } from '../enums/platforms';
import { FreeGame } from '../types/freeGame';
import { ALL_PLATFORMS, isFromStores, platformsWithGames, readVisiblePlatforms, shortStoreName, showsStoreChips, withClaimedLast, withStoreShown } from './platformFilter';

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

describe('isFromStores', () => {
  it('follows the picked chips', () => {
    expect(isFromStores(game(Platforms.Epic), [Platforms.Epic])).toBe(true);
    expect(isFromStores(game(Platforms.Steam), [Platforms.Epic])).toBe(false);
  });

  // 4.3.0 showed every game while one store had games, so a user who had hidden Epic saw only Epic.
  it('keeps a hidden store hidden when it is the only one with games', () => {
    expect(isFromStores(game(Platforms.Epic), [Platforms.Steam])).toBe(false);
  });

  it('starts with every store picked', () => {
    expect(ALL_PLATFORMS).toEqual([Platforms.Epic, Platforms.Fab, Platforms.PrimeGaming, Platforms.Steam, Platforms.GOG, Platforms.IndieGala, Platforms.Meta]);
  });
});

describe('showsStoreChips', () => {
  it('shows them while two stores or more have games', () => {
    expect(showsStoreChips([Platforms.Epic, Platforms.Steam], ALL_PLATFORMS)).toBe(true);
  });

  it('leaves them out for one store that is shown', () => {
    expect(showsStoreChips([Platforms.Epic], ALL_PLATFORMS)).toBe(false);
    expect(showsStoreChips([], ALL_PLATFORMS)).toBe(false);
  });

  // Its chip is the only way to show it again.
  it('shows them for one store that is hidden', () => {
    expect(showsStoreChips([Platforms.Epic], [Platforms.Steam])).toBe(true);
  });
});

describe('readVisiblePlatforms', () => {
  it('reads the stored pick', () => {
    expect(readVisiblePlatforms([Platforms.Steam, Platforms.GOG])).toEqual([Platforms.Steam, Platforms.GOG]);
  });

  it('shows every store when nothing usable is stored', () => {
    expect(readVisiblePlatforms(undefined)).toEqual(ALL_PLATFORMS);
    expect(readVisiblePlatforms(null)).toEqual(ALL_PLATFORMS);
    expect(readVisiblePlatforms('Steam')).toEqual(ALL_PLATFORMS);
  });

  it('drops values that are not stores', () => {
    expect(readVisiblePlatforms([Platforms.Steam, 3, 'Origin'])).toEqual([Platforms.Steam]);
  });
});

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

describe('withStoreShown', () => {
  it('adds the store to a saved chip list', () => {
    expect(withStoreShown([Platforms.Epic, Platforms.Steam], Platforms.Fab)).toEqual([Platforms.Epic, Platforms.Steam, Platforms.Fab]);
  });

  it('leaves an unsaved list unsaved', () => {
    expect(withStoreShown(undefined, Platforms.Fab)).toBeUndefined();
    expect(withStoreShown(null, Platforms.Fab)).toBeUndefined();
  });

  it('does not add the store twice, and ignores a list that is not strings', () => {
    expect(withStoreShown([Platforms.Fab], Platforms.Fab)).toEqual([Platforms.Fab]);
    expect(withStoreShown([1, 2], Platforms.Fab)).toBeUndefined();
    expect(withStoreShown('Steam', Platforms.Fab)).toBeUndefined();
  });
});
