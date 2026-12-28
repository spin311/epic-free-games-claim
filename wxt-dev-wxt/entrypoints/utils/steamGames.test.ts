import { describe, it, expect } from 'vitest';
import { isPricedSearchRow, parseSteamFreeGames, parseSteamLoginState, readRowTraits, searchRowPrice } from './steamGames';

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

  // Rows copied from Steam's search page, Dec 18 2026 (#350). The search returns a game when any of its packages
  // is free: The Holiday Express's free package also holds Train Simulator Classic, whose own row says 5,99€.
  it('leaves out a row whose own price is above zero', () => {
    const html = `<div id="search_result_container">
      <a href="https://store.steampowered.com/app/24010/Train_Simulator_Classic/?snr=1_7_7_2300_150_1" data-ds-appid="24010"
         data-ds-itemkey="App_24010" data-ds-tagids="[599,1616,4182]" class="search_result_row ds_collapse_flag">
        <span class="title">Train Simulator Classic</span>
        <div class="discount_block search_discount_block" data-price-final="599" data-bundlediscount="0" data-discount="80">
          <div class="discount_pct">-80%</div><div class="discount_final_price">5,99€</div></div></a>
      <a href="https://store.steampowered.com/app/222621/The_Holiday_Express/?snr=1_7_7_2300_150_1" data-ds-appid="222621"
         data-ds-itemkey="App_222621" data-ds-tagids="[599,1616]" class="search_result_row ds_collapse_flag">
        <span class="title">The Holiday Express</span>
        <div class="discount_block search_discount_block" data-price-final="0" data-bundlediscount="0" data-discount="100">
          <div class="discount_pct">-100%</div><div class="discount_final_price">0,--€</div></div></a>
    </div>`;

    expect(parseSteamFreeGames(html)?.map((game) => game.title)).toEqual(['The Holiday Express']);
  });

  // A layout change must not empty the list: a price that doesn't read leaves the row in, as before.
  it('keeps a row whose price it cannot read', () => {
    const html = `<div id="search_result_container">
      <a class="search_result_row" href="https://store.steampowered.com/app/1/A/"><span class="title">A</span>
        <div class="discount_block" data-price-final="">-100%</div></a>
      <a class="search_result_row" href="https://store.steampowered.com/app/2/B/"><span class="title">B</span>
        <div class="discount_block" data-price-final="free">-100%</div></a>
    </div>`;

    expect(parseSteamFreeGames(html)?.map((game) => game.title)).toEqual(['A', 'B']);
  });

  it('gives an empty list when every row has a price', () => {
    const html = `<div id="search_result_container">
      <a class="search_result_row" href="https://store.steampowered.com/app/24010/T/"><span class="title">T</span>
        <div class="discount_block" data-price-final="599" data-discount="80"></div></a>
    </div>`;

    expect(parseSteamFreeGames(html)).toEqual([]);
  });

  it('leaves out ids it cannot read', () => {
    const html = `<div id="search_result_container">
      <a class="search_result_row" href="https://store.steampowered.com/app/1/A/" data-ds-tagids="not json">
        <span class="title">A</span></a>
      <a class="search_result_row" href="https://store.steampowered.com/app/2/B/" data-ds-tagids='[1,"x",2]'>
        <span class="title">B</span></a>
      <a class="search_result_row" href="https://store.steampowered.com/app/3/C/" data-ds-tagids="[4]" data-ds-descids="{">
        <span class="title">C</span></a>
      <a class="search_result_row" href="https://evil.example/app/4/D/">
        <span class="title">D</span></a>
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

// The store tab's fallback reads its rows from the live page.
describe('isPricedSearchRow', () => {
  const liveRow = (inner: string) => {
    const row = document.createElement('a');
    row.className = 'search_result_row';
    row.innerHTML = inner;
    return row;
  };

  it('reads a live row like a parsed one', () => {
    expect(isPricedSearchRow(liveRow('<div class="discount_block" data-price-final="599" data-discount="80"></div>'))).toBe(true);
    expect(isPricedSearchRow(liveRow('<div class="discount_block" data-price-final="0" data-discount="100"></div>'))).toBe(false);
    expect(isPricedSearchRow(liveRow('<span class="title">No price block</span>'))).toBe(false);
  });

  it('tells a price that does not read from a free one', () => {
    expect(searchRowPrice(liveRow('<div data-price-final="0"></div>'))).toBe(0);
    expect(searchRowPrice(liveRow('<div data-price-final="1329"></div>'))).toBe(1329);
    expect(searchRowPrice(liveRow('<div data-price-final="5,99"></div>'))).toBeNull();
    expect(searchRowPrice(liveRow('<div></div>'))).toBeNull();
  });
});
