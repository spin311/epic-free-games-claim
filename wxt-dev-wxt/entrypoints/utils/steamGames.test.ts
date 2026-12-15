import { describe, it, expect } from 'vitest';
import { parseSteamFreeGames, parseSteamLoginState, readRowTraits } from './steamGames';

// The search page's header around an empty result list: Steam usually has no
// free-to-keep game, and the header must still be read then.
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
  // Steam's `?snr=` token encodes the result's position; the link keys a game's
  // claim attempts, so it must not change with the page around it.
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

  // Attributes copied from Steam's search page, Dec 13 2026.
  it("reads each row's tag and content descriptor ids", () => {
    const html = `<div id="search_result_container">
      <a href="https://store.steampowered.com/app/1300710/Dying_Light__Hellraid/?snr=1" data-ds-appid="1300710"
         data-ds-tagids="[19,122,4667,4345,3839,1685]" data-ds-descids="[2,5]" data-ds-crtrids="[33025758]"
         class="search_result_row ds_collapse_flag "><span class="title">Dying Light - Hellraid</span></a>
      <a href="https://store.steampowered.com/app/844890/Starter_Pack/?snr=1" data-ds-appid="844890"
         data-ds-tagids="[113,128,599]" class="search_result_row"><span class="title">Starter Pack</span></a>
    </div>`;

    expect(parseSteamFreeGames(html)?.map((game) => game.traits)).toEqual([
      { tagIds: [19, 122, 4667, 4345, 3839, 1685], contentDescriptorIds: [2, 5] },
      { tagIds: [113, 128, 599], contentDescriptorIds: [] },
    ]);
  });

  it('leaves out ids it cannot read', () => {
    const html = `<div id="search_result_container">
      <a class="search_result_row" href="https://store.steampowered.com/app/1/A/" data-ds-tagids="not json">
        <span class="title">A</span></a>
      <a class="search_result_row" href="https://store.steampowered.com/app/2/B/" data-ds-tagids='[1,"x",2]'>
        <span class="title">B</span></a>
      <a class="search_result_row" href="https://store.steampowered.com/app/3/C/" data-ds-tagids="[4]" data-ds-descids="{">
        <span class="title">C</span></a>
    </div>`;

    expect(parseSteamFreeGames(html)?.map((game) => game.traits)).toEqual([
      {},
      { tagIds: [1, 2], contentDescriptorIds: [] },
      { tagIds: [4] },
    ]);
  });
});

// A store tab reads its rows from the live page, whose getAttribute answers null.
describe('readRowTraits', () => {
  const row = (attributes: Record<string, string>) => ({ getAttribute: (name: string) => attributes[name] ?? null });

  it('reads a live row like a parsed one', () => {
    expect(readRowTraits(row({ 'data-ds-tagids': '[19,1667]', 'data-ds-descids': '[2]' }))).toEqual({ tagIds: [19, 1667], contentDescriptorIds: [2] });
    expect(readRowTraits(row({ 'data-ds-tagids': '[19]' }))).toEqual({ tagIds: [19], contentDescriptorIds: [] });
    expect(readRowTraits(row({}))).toEqual({});
  });
});
