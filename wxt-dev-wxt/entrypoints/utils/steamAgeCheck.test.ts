import { beforeEach, describe, expect, it } from 'vitest';
import {
  AGE_CHECK_MARK_MAX_AGE_MS,
  isSteamAgeCheckPage,
  markAgeCheckPassed,
  passAgeCheckInMainWorld,
  parseSteamAgeCheckOutcome,
  steamStoreItem,
  takeAgeCheckMark,
} from './steamAgeCheck';

const AGE_CHECK = 'https://store.steampowered.com/agecheck/app/204450/?snr=1_7_7_2300_150_1';
const GAME_PAGE = 'https://store.steampowered.com/app/204450/Call_of_Juarez_Gunslinger/';

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() { return items.size; },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => { items.delete(key); },
    setItem: (key, value) => { items.set(key, value); },
  };
}

describe('isSteamAgeCheckPage', () => {
  it.each([
    [AGE_CHECK, true],
    ['https://store.steampowered.com/agecheck/sub/1929633/', true],
    [GAME_PAGE, false],
    ['https://store.steampowered.com/search/?maxprice=free', false],
    ['https://example.com/agecheck/app/204450/', false],
  ])('%s: %s', (url, expected) => {
    expect(isSteamAgeCheckPage(url)).toBe(expected);
  });
});

describe('steamStoreItem', () => {
  it('names the same item for its age check and its page', () => {
    expect(steamStoreItem(AGE_CHECK)).toBe('app/204450');
    expect(steamStoreItem(GAME_PAGE)).toBe('app/204450');
  });

  it('is null for a page that is no store item', () => {
    expect(steamStoreItem('https://store.steampowered.com/search/')).toBeNull();
  });
});

describe('the mark a claim tab leaves before passing the age check', () => {
  let storage: Storage;
  const now = 1_000_000;

  beforeEach(() => {
    storage = memoryStorage();
  });

  it("is found on the game's page it leads to, once", () => {
    markAgeCheckPassed(storage, AGE_CHECK, now);

    expect(takeAgeCheckMark(storage, GAME_PAGE, now + 5_000)).toBe(true);
    expect(takeAgeCheckMark(storage, GAME_PAGE, now + 6_000)).toBe(false);
  });

  it('is found on the age check again, when Steam shows it once more', () => {
    markAgeCheckPassed(storage, AGE_CHECK, now);

    expect(takeAgeCheckMark(storage, AGE_CHECK, now + 5_000)).toBe(true);
  });

  it("isn't taken for another game's page, nor once it's old", () => {
    markAgeCheckPassed(storage, AGE_CHECK, now);
    expect(takeAgeCheckMark(storage, 'https://store.steampowered.com/app/10/', now)).toBe(false);

    markAgeCheckPassed(storage, AGE_CHECK, now);
    expect(takeAgeCheckMark(storage, GAME_PAGE, now + AGE_CHECK_MARK_MAX_AGE_MS + 1)).toBe(false);
  });

  it('is no mark when the page left none, or something else', () => {
    expect(takeAgeCheckMark(storage, GAME_PAGE, now)).toBe(false);
    storage.setItem('freeGameClaimer.steamAgeCheck', 'not json');
    expect(takeAgeCheckMark(storage, GAME_PAGE, now)).toBe(false);
  });
});

// Steam's age check as several claimers that pass it read it: three selects
// and a "View Page" button whose onclick calls ViewProductPage().
describe('passAgeCheckInMainWorld', () => {
  function ageCheckPage(years: number[] = [2026, 2000, 1990, 1900]) {
    const option = (value: string | number) => `<option value="${value}">${value}</option>`;
    document.body.innerHTML = `
      <div class="agegate_birthday_selector">
        <select id="ageDay">${[1, 2, 3].map(option).join('')}</select>
        <select id="ageMonth">${['January', 'February'].map(option).join('')}</select>
        <select id="ageYear">${years.map(option).join('')}</select>
      </div>
      <a id="view_product_page_btn" href="#"><span>View Page</span></a>`;
    document.querySelector<HTMLSelectElement>('#ageYear')!.value = String(years[0]);
    const submitted: string[] = [];
    document.querySelector('#view_product_page_btn')!.addEventListener('click', (event) => {
      event.preventDefault();
      const value = (id: string) => document.querySelector<HTMLSelectElement>(id)!.value;
      submitted.push(`${value('#ageDay')} ${value('#ageMonth')} ${value('#ageYear')}`);
    });
    return submitted;
  }

  it("answers with an adult's birth date and presses View Page", () => {
    const submitted = ageCheckPage();

    expect(passAgeCheckInMainWorld()).toBe('sent');
    expect(submitted).toEqual(['1 January 1990']);
  });

  it('takes the earliest year when 1990 is no option', () => {
    const submitted = ageCheckPage([2026, 2001, 1950]);

    passAgeCheckInMainWorld();

    expect(submitted).toEqual(['1 January 1950']);
  });

  it('presses View Page alone on the content warning, which asks no date', () => {
    document.body.innerHTML = '<a id="view_product_page_btn" href="#">View Page</a>';
    let isPressed = false;
    document.querySelector('#view_product_page_btn')!.addEventListener('click', (event) => {
      event.preventDefault();
      isPressed = true;
    });

    expect(passAgeCheckInMainWorld()).toBe('sent');
    expect(isPressed).toBe(true);
  });

  it('sends nothing on a page without the button', () => {
    document.body.innerHTML = '<div class="agegate_birthday_selector"></div>';

    expect(passAgeCheckInMainWorld()).toBe('no-form');
  });
});

describe('parseSteamAgeCheckOutcome', () => {
  it('keeps a known answer and reads anything else as failed', () => {
    expect(parseSteamAgeCheckOutcome('sent')).toBe('sent');
    expect(parseSteamAgeCheckOutcome('no-form')).toBe('no-form');
    expect(parseSteamAgeCheckOutcome(undefined)).toBe('failed');
    expect(parseSteamAgeCheckOutcome('other')).toBe('failed');
  });
});
