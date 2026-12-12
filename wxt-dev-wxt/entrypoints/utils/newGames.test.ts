import { describe, expect, it } from 'vitest';
import { gameKey, rememberSeen, SEEN_GAMES_LIMIT } from './newGames';
import { Platforms } from '../enums/platforms';
import { FreeGame } from '../types/freeGame';

function game(link: string, platform: Platforms = Platforms.Epic): FreeGame {
  return { title: 'T', platform, link, img: '' };
}

describe('gameKey', () => {
  it('tells the same link on two stores apart', () => {
    expect(gameKey(game('https://x', Platforms.Epic))).not.toBe(gameKey(game('https://x', Platforms.Steam)));
  });
});

describe('rememberSeen', () => {
  it('adds the games not seen before, after the ones that were', () => {
    expect(rememberSeen(['a'], ['a', 'b'])).toEqual(['a', 'b']);
  });

  it('asks for no write when every game was seen', () => {
    expect(rememberSeen(['a', 'b'], ['b'])).toBeNull();
  });

  it('starts the record the first time, even with nothing listed yet', () => {
    expect(rememberSeen(null, [])).toEqual([]);
    expect(rememberSeen(undefined, ['a'])).toEqual(['a']);
  });

  it('keeps a game that is no longer listed, so a list cleared by "Claim now" marks nothing new', () => {
    expect(rememberSeen(['a', 'b'], ['c'])).toEqual(['a', 'b', 'c']);
  });

  it('drops the oldest games past the limit', () => {
    const seen = Array.from({ length: SEEN_GAMES_LIMIT }, (_, i) => `old${i}`);

    const next = rememberSeen(seen, ['new']);

    expect(next).toHaveLength(SEEN_GAMES_LIMIT);
    expect(next?.[0]).toBe('old1');
    expect(next?.at(-1)).toBe('new');
  });

  it('ignores what is not a key in a corrupt record', () => {
    expect(rememberSeen(['a', 3, null], ['a'])).toEqual(['a']);
  });
});
