// The app's texts that the extension already has in every language, by their Android name.
export const SHARED_STRINGS = {
  settings: 'settingsTab',
  stores: 'storesLabel',
  check_now: 'checkNowButton',
  checking: 'checkNowButtonBusy',
  checked_just_now: 'lastCheckJustNow',
  checked_at: 'lastCheckToday',
  checked_on: 'lastCheckEarlier',
  no_new_games: 'newGamesNone',
  check_summary: 'lastCheckSummary',
  tag_new: 'gameNewTag',
  notify_new_games: 'notifyNewGamesSwitch',
  logged_in: 'loginLoggedIn',
  log_in: 'loginLogIn',
  not_logged_in: 'signedOutNotice',
  problem_network: 'healthNetwork',
  problem_changed: 'healthChanged',
  try_again: 'healthRetry',
  report_problem: 'reportProblemFooter',
  contact: 'footerContact',
  epic_sales: 'epicSales',
  epic_android: 'epicAndroid',
  epic_ios: 'epicIos',
  no_games: 'gamesEmpty',
  no_games_for_filter: 'gamesFilterEmpty',
  coming_next: 'comingNextTitle',
  claimed: 'gameClaimedPrime',
  claimed_tab: 'claimedTab',
  in_library: 'gameInLibrary',
  claim: 'gameClaimButton',
  claiming: 'headerClaimingStatus',
  claiming_progress: 'headerClaimingProgress',
  free_until: 'gameFreeUntil',
  free_from: 'gameFreeFrom',
  free_range: 'gameDateRange',
  copy: 'pendingCopy',
  copied: 'pendingCopied',
  open_on_amazon: 'pendingOpenOnAmazon',
  code_not_read: 'pendingAmazonCodeNotRead',
  not_now: 'promptNotNow',
  donate: 'sponsorCardButton',
  how_it_works: 'welcomeHowItWorks',
  no_prime: 'primeNoMembership',
  result_limit: 'healthEpicFreeGameLimit',
  pick_one: 'primePickAtLeastOne',
  free_games: 'freeGamesTab',
  hide: 'gameHideButton',
  unhide: 'gameUnhideButton',
  hidden_title: 'hiddenTitle',
  hidden_tip: 'hiddenTip',
  skip_games: 'skipRulesTitle',
  skipped: 'gameSkipped',
  skip_reason_ai: 'skipReasonAi',
  skip_reason_mature: 'skipReasonMature',
  skip_reason_rating: 'skipReasonRating',
  ai_disclosure: 'skipAiDisclosed',
  mature_content: 'skipMature',
  min_rating: 'steamMinRatingLabel',
  any_rating: 'steamMinRatingAny',
  tags: 'skipTagsLabel',
  tag_horror: 'skipTagHorror',
  tag_anime: 'skipTagAnime',
  tag_visual_novel: 'skipTagVisualNovel',
  tag_dating_sim: 'skipTagDatingSim',
  tag_early_access: 'skipTagEarlyAccess',
  tag_casual: 'skipTagCasual',
  tag_puzzle: 'skipTagPuzzle',
  tag_simulation: 'skipTagSimulation',
  tag_strategy: 'skipTagStrategy',
  tag_sports: 'skipTagSports',
  tag_racing: 'skipTagRacing',
  tag_shooter: 'skipTagShooter',
  tag_survival: 'skipTagSurvival',
  tag_mmo: 'skipTagMmo',
};

export const SHARED_PLURALS = {
  new_games: 'newGamesCount',
  notice_title: 'newGamesNoticeTitle',
};

// The languages the app has its own texts in, by catalog, with Android's folder names.
export const LANGUAGES = {
  en: 'values',
  es: 'values-es',
  es_419: 'values-b+es+419',
  fr: 'values-fr',
  it: 'values-it',
  pl: 'values-pl',
  pt_BR: 'values-pt-rBR',
  sl: 'values-sl',
  vi: 'values-vi',
  zh_CN: 'values-zh-rCN',
  zh_TW: 'values-zh-rTW',
};

const PLURAL_FORMS = ['zero', 'one', 'two', 'few', 'many', 'other'];
const xmlEscapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };

// `$COUNT$` becomes `%1$s`, with Android's escapes for quotes and a leading ? or @.
export function toAndroidText({ message, placeholders = {} }) {
  const positions = new Map(Object.entries(placeholders).map(([name, { content }]) => [name.toLowerCase(), content.slice(1)]));
  const hasPlaceholders = positions.size > 0;
  const text = message
    .replace(/%/g, hasPlaceholders ? '%%' : '%')
    .replace(/\$([A-Za-z0-9_@]+)\$/g, (match, name) => (positions.has(name.toLowerCase()) ? `%${positions.get(name.toLowerCase())}$s` : match))
    .replace(/\$\$/g, '$');
  return text
    .replace(/[&<>]/g, (character) => xmlEscapes[character])
    .replace(/(["'\\])/g, '\\$1')
    .replace(/^([?@])/, '\\$1');
}

// `catalogName` lets the app pick the page scripts' texts by the language Android picked for its own.
export function sharedStringsXml(catalog, catalogName) {
  const read = (key) => {
    if (!catalog[key]) throw new Error(`The extension has no text called ${key}`);
    return toAndroidText(catalog[key]);
  };
  const strings = Object.entries(SHARED_STRINGS).map(([name, key]) => `    <string name="${name}" formatted="false">${read(key)}</string>`);
  const plurals = Object.entries(SHARED_PLURALS).map(([name, key]) => {
    const items = PLURAL_FORMS.filter((form) => catalog[`${key}_${form}`])
      .map((form) => `        <item quantity="${form}">${read(`${key}_${form}`)}</item>`);
    return `    <plurals name="${name}">\n${items.join('\n')}\n    </plurals>`;
  });
  return `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n${[`    <string name="extension_catalog" translatable="false">${catalogName}</string>`, ...strings, ...plurals].join('\n')}\n</resources>\n`;
}
