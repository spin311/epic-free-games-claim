import { describe, it, expect } from 'vitest';
import {parseSteamFreeGames, parseSteamLoginState} from './steamGames';
import {StoreChangedError} from './network';

// Trimmed-down copies of the search page's server-rendered header (signed-out
// form confirmed live, Oct 2026) around an empty result list — Steam usually
// has no free-to-keep game, and the header must still be read then.
const page = (actions: string) => `
  <div id="global_header"><div id="global_actions">${actions}</div></div>
  <div id="search_result_container"><div id="search_resultsRows"></div></div>`;
const SIGNED_IN = page('<div id="account_pulldown" class="global_action_link">someone</div>');
const SIGNED_OUT = page('<a class="global_action_link" href="https://store.steampowered.com/login/">sign in</a>');

describe('parseSteamLoginState', () => {
  it('is true when the header has the account menu', () => {
    expect(parseSteamLoginState(SIGNED_IN)).toBe(true);
  });

  it('is false when the header only offers "sign in"', () => {
    expect(parseSteamLoginState(SIGNED_OUT)).toBe(false);
  });

  it('is null for a page without the store header (e.g. an error page)', () => {
    expect(parseSteamLoginState('<html><body>Access denied</body></html>')).toBeNull();
  });

  it('reads the header even when there is no free game listed', () => {
    expect(parseSteamFreeGames(SIGNED_IN)).toBeNull();
    expect(parseSteamLoginState(SIGNED_IN)).toBe(true);
  });
});

describe('parseSteamFreeGames list completeness', () => {
  const row = '<a class="search_result_row" href="/app/123/Game/"><span class="title">Game</span><img data-src="/image.jpg"></a>';
  it('still parses valid relative links and lazy images', () => {
    expect(parseSteamFreeGames(`<div id="search_result_container">${row}</div>`)).toEqual([{
      title: 'Game', platform: 'Steam', link: 'https://store.steampowered.com/app/123/Game/', img: 'https://store.steampowered.com/image.jpg',
    }]);
  });
  it.each([
    '<a class="search_result_row" href="/app/456/"><span class="new-title">Unreadable</span></a>',
    '<a class="search_result_row"><span class="title">Missing link</span></a>',
    '<a class="search_result_row" href="  "><span class="title">Blank link</span></a>',
  ])('throws rather than treating an unreadable row as an empty list: %s', (broken) => {
    expect(() => parseSteamFreeGames(`<div id="search_result_container">${broken}</div>`)).toThrow(StoreChangedError);
  });
  it('throws on a partially readable list rather than pruning the omitted game', () => {
    const broken = '<a class="search_result_row" href="/app/456/"><span class="renamed-title">Missing title</span></a>';
    expect(() => parseSteamFreeGames(`<div id="search_result_container">${row}${broken}</div>`)).toThrow(StoreChangedError);
  });
  it('retains the existing empty-container semantics', () => {
    expect(parseSteamFreeGames('<div id="search_result_container"></div>')).toBeNull();
  });
});
