import { describe, it, expect } from 'vitest';
import { parseSteamFreeGames, parseSteamLoginState } from './steamGames';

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

describe('parseSteamFreeGames', () => {
  // Steam's search links carry a navigation token (seen live Dec 10 2026:
  // ?snr=1_7_7_2300_150_1) that encodes the result's position; the link keys
  // a game's claim attempts, so it must not change with the page around it.
  it('drops the query from the game links', () => {
    const html = `<div id="search_result_container">
      <a class="search_result_row" href="https://store.steampowered.com/app/204450/Call_of_Juarez_Gunslinger/?snr=1_7_7_2300_150_1">
        <span class="title">Call of Juarez: Gunslinger</span>
      </a>
    </div>`;

    expect(parseSteamFreeGames(html)?.map((game) => game.link)).toEqual([
      'https://store.steampowered.com/app/204450/Call_of_Juarez_Gunslinger/',
    ]);
  });
});
