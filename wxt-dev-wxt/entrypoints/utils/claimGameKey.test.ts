import { describe, it, expect } from 'vitest';
import { Platforms } from '@/entrypoints/enums/platforms';
import { claimGameKey } from './claimGameKey';

describe('claimGameKey', () => {
  it('names an Epic game by its product key', () => {
    expect(claimGameKey(Platforms.Epic, 'https://store.epicgames.com/en-US/p/some-game?x=1')).toBe('p/some-game');
  });

  it('names a Steam game by its app id, also on the age check', () => {
    expect(claimGameKey(Platforms.Steam, 'https://store.steampowered.com/app/620/Portal_2/')).toBe('620');
    expect(claimGameKey(Platforms.Steam, 'https://store.steampowered.com/agecheck/app/620/')).toBe('620');
  });

  it("names a Prime Gaming offer the same on every Luna site and on its success page", () => {
    expect(claimGameKey(Platforms.PrimeGaming, 'https://luna.amazon.com/claims/hue-epic/dp/a1?ref_=x')).toBe('hue-epic/dp/a1');
    expect(claimGameKey(Platforms.PrimeGaming, 'https://luna.amazon.it/claims/hue-epic/dp/a1/details')).toBe('hue-epic/dp/a1');
    expect(claimGameKey(Platforms.PrimeGaming, 'https://luna.amazon.com/claims/home')).toBeUndefined();
  });

  it('gives no key for another platform', () => {
    expect(claimGameKey(Platforms.GOG, 'https://www.gog.com/en/game/x')).toBeUndefined();
  });

  it('gives no key for a missing or bad address or a page without a game', () => {
    expect(claimGameKey(Platforms.Epic, undefined)).toBeUndefined();
    expect(claimGameKey(Platforms.Epic, 'not a url')).toBeUndefined();
    expect(claimGameKey(Platforms.Steam, 'not a url')).toBeUndefined();
    expect(claimGameKey(Platforms.Steam, 'https://store.steampowered.com/')).toBeUndefined();
  });
});
