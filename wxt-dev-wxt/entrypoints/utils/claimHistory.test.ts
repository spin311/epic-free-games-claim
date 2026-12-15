import { describe, expect, it } from 'vitest';
import { Platforms } from '../enums/platforms';
import { FreeGame } from '../types/freeGame';
import {
  addClaimRecord,
  CLAIMED_SEARCH_MIN,
  matchesTitleSearch,
  CLAIM_HISTORY_LIMIT,
  claimHistoryCsv,
  ClaimRecord,
  claimRecord,
  findClaimedGame,
  groupByMonth,
  pageIdentity,
  parseClaimConfirmed,
  readClaimHistory,
  seedClaimHistory,
  storeTotals,
} from './claimHistory';

const NOW = new Date('2026-12-13T18:00:00.000Z');

const game = (overrides: Partial<FreeGame> = {}): FreeGame => ({
  title: 'Julai',
  platform: Platforms.Epic,
  link: 'https://store.epicgames.com/en-US/p/julai-03ca17',
  img: 'https://cdn.example/julai.jpg',
  ...overrides,
});

const record = (overrides: Partial<ClaimRecord> = {}): ClaimRecord => ({
  title: 'Julai',
  platform: Platforms.Epic,
  claimedAt: NOW.toISOString(),
  ...overrides,
});

describe('pageIdentity', () => {
  it('drops the locale, query and the name Steam adds after the app id', () => {
    expect(pageIdentity('https://store.epicgames.com/en-US/p/julai-03ca17?lang=en-US')).toBe('store.epicgames.com/p/julai-03ca17');
    expect(pageIdentity('https://store.epicgames.com/p/julai-03ca17')).toBe('store.epicgames.com/p/julai-03ca17');
    expect(pageIdentity('https://store.steampowered.com/app/123/Some_Game/?snr=1_2')).toBe('store.steampowered.com/app/123');
    expect(pageIdentity('https://www.gog.com/en/game/dead_age_2')).toBe('www.gog.com/game/dead_age_2');
    expect(pageIdentity('https://freebies.indiegala.com/some-freebie/')).toBe('freebies.indiegala.com/some-freebie');
  });

  // A one-segment IndieGala slug can look like a language code.
  it('keeps a lone first segment even when it looks like a locale', () => {
    expect(pageIdentity('https://freebies.indiegala.com/ab-12/')).toBe('freebies.indiegala.com/ab-12');
  });

  it('is null for something that is no address', () => {
    expect(pageIdentity('not a url')).toBeNull();
  });
});

describe('parseClaimConfirmed', () => {
  it('takes a known platform and the text fields', () => {
    expect(parseClaimConfirmed({ platform: 'Prime Gaming', title: ' Horn ', store: 'GOG' }))
      .toEqual({ platform: Platforms.PrimeGaming, title: 'Horn', store: 'GOG' });
    expect(parseClaimConfirmed({ platform: 'Epic Games' })).toEqual({ platform: Platforms.Epic });
  });

  it('refuses anything else', () => {
    expect(parseClaimConfirmed({ platform: 'Origin' })).toBeNull();
    expect(parseClaimConfirmed(null)).toBeNull();
    expect(parseClaimConfirmed({ platform: 'Steam', title: 42 })).toEqual({ platform: Platforms.Steam });
  });

  it('cuts a long title or store', () => {
    const claim = parseClaimConfirmed({ platform: 'Steam', title: 'x'.repeat(500), store: 'y'.repeat(500) });
    expect(claim?.title).toHaveLength(200);
    expect(claim?.store).toHaveLength(200);
  });
});

describe('findClaimedGame', () => {
  const games = [
    game(),
    game({ title: 'Some Game', platform: Platforms.Steam, link: 'https://store.steampowered.com/app/123/Some_Game/' }),
    game({ title: 'Horn', platform: Platforms.PrimeGaming, link: 'https://luna.amazon.com/claims/horn/dp/x', store: 'GOG' }),
  ];

  it('finds the game from the claim tab\'s address', () => {
    expect(findClaimedGame(games, { platform: Platforms.Epic }, 'https://store.epicgames.com/p/julai-03ca17?lang=en-US')?.title).toBe('Julai');
    expect(findClaimedGame(games, { platform: Platforms.Steam }, 'https://store.steampowered.com/app/123/')?.title).toBe('Some Game');
  });

  it('finds it by title when the tab named one', () => {
    expect(findClaimedGame(games, { platform: Platforms.PrimeGaming, title: 'horn' }, 'https://www.gog.com/redeem')?.link)
      .toBe('https://luna.amazon.com/claims/horn/dp/x');
  });

  // A Prime offer's page heading can differ from its card's title.
  it('falls back to the address when no title matches', () => {
    expect(findClaimedGame(games, { platform: Platforms.PrimeGaming, title: 'Horn: Collector\'s' }, 'https://luna.amazon.com/claims/horn/dp/x')?.title)
      .toBe('Horn');
  });

  it('looks only at the claim\'s own store', () => {
    expect(findClaimedGame(games, { platform: Platforms.Steam }, 'https://store.epicgames.com/p/julai-03ca17')).toBeNull();
    expect(findClaimedGame(games, { platform: Platforms.Epic }, undefined)).toBeNull();
  });
});

describe('claimRecord', () => {
  it('takes the listed game\'s title, link and image', () => {
    expect(claimRecord({ platform: Platforms.Epic }, game(), NOW)).toEqual({
      title: 'Julai', platform: Platforms.Epic, link: game().link, img: game().img, claimedAt: NOW.toISOString(),
    });
  });

  it('keeps the store a Prime Gaming game went to', () => {
    const prime = game({ title: 'Horn', platform: Platforms.PrimeGaming, store: 'GOG' });
    expect(claimRecord({ platform: Platforms.PrimeGaming, title: 'Horn' }, prime, NOW)?.store).toBe('GOG');
    expect(claimRecord({ platform: Platforms.PrimeGaming, title: 'Horn', store: 'Legacy Games' }, null, NOW))
      .toEqual({ title: 'Horn', platform: Platforms.PrimeGaming, store: 'Legacy Games', claimedAt: NOW.toISOString() });
  });

  it('is null when neither the list nor the tab names the game', () => {
    expect(claimRecord({ platform: Platforms.Epic }, null, NOW)).toBeNull();
  });
});

describe('addClaimRecord', () => {
  it('puts the newest first', () => {
    const older = record({ title: 'Zi', claimedAt: '2026-12-01T10:00:00.000Z' });
    expect(addClaimRecord([older], record()).map((r) => r.title)).toEqual(['Julai', 'Zi']);
  });

  it('keeps one entry per listed game', () => {
    const history = [record({ link: game().link })];
    expect(addClaimRecord(history, record({ title: 'julai', link: game().link, claimedAt: '2026-12-14T10:00:00.000Z' }))).toBe(history);
  });

  it('tells apart one game sent to two stores', () => {
    const toGog = record({ platform: Platforms.PrimeGaming, store: 'GOG', link: 'https://luna.amazon.com/claims/horn' });
    expect(addClaimRecord([toGog], record({ platform: Platforms.PrimeGaming, store: 'Legacy Games', link: 'https://luna.amazon.com/claims/horn' })))
      .toHaveLength(2);
  });

  // A redeem page without the game's name reports "GOG game" for every code.
  it('keeps every claim no listed game matched', () => {
    const code = record({ title: 'GOG game', platform: Platforms.PrimeGaming, store: 'GOG' });
    expect(addClaimRecord([code], { ...code, claimedAt: '2026-12-14T10:00:00.000Z' })).toHaveLength(2);
  });

  it('keeps at most the limit, dropping the oldest', () => {
    const full = Array.from({ length: CLAIM_HISTORY_LIMIT }, (_, i) => record({ title: `Game ${i}` }));
    const next = addClaimRecord(full, record({ title: 'Newest' }));
    expect(next).toHaveLength(CLAIM_HISTORY_LIMIT);
    expect(next[0].title).toBe('Newest');
    expect(next.at(-1)?.title).toBe(`Game ${CLAIM_HISTORY_LIMIT - 2}`);
  });
});

describe('readClaimHistory', () => {
  it('keeps only well-formed entries', () => {
    expect(readClaimHistory([record(), { title: 'x' }, 'y', record({ platform: 'Origin' as Platforms })])).toEqual([record()]);
    expect(readClaimHistory(undefined)).toEqual([]);
  });
});

describe('seedClaimHistory', () => {
  it('starts with this week\'s games marked claimed, once each', () => {
    const lists = [game({ claimed: true }), game({ title: 'Zi' }), game({ claimed: true }),
      game({ title: 'Horn', platform: Platforms.PrimeGaming, store: 'GOG', claimed: true })];
    expect(seedClaimHistory(lists, NOW).map((r) => `${r.platform}|${r.store ?? ''}|${r.title}`))
      .toEqual(['Epic Games||Julai', 'Prime Gaming|GOG|Horn']);
  });
});

describe('groupByMonth', () => {
  it('groups by month in the history\'s order', () => {
    const history = [
      record({ title: 'A', claimedAt: '2026-12-10T10:00:00.000Z' }),
      record({ title: 'B', claimedAt: '2026-12-02T10:00:00.000Z' }),
      record({ title: 'C', claimedAt: '2026-11-20T10:00:00.000Z' }),
    ];
    const groups = groupByMonth(history, 'en-US');
    expect(groups.map((g) => [g.label, g.records.map((r) => r.title)])).toEqual([
      ['December 2026', ['A', 'B']],
      ['November 2026', ['C']],
    ]);
  });
});

describe('storeTotals', () => {
  it('counts each store, Prime Gaming games under Prime Gaming', () => {
    const history = [record(), record({ title: 'Zi' }), record({ platform: Platforms.PrimeGaming, store: 'GOG' })];
    expect(storeTotals(history)).toEqual(new Map([[Platforms.Epic, 2], [Platforms.PrimeGaming, 1]]));
  });
});

describe('claimHistoryCsv', () => {
  it('writes one row per claim under a header', () => {
    const csv = claimHistoryCsv([
      record({ link: 'https://store.epicgames.com/p/julai-03ca17' }),
      record({ title: 'Horn, "Deluxe"', platform: Platforms.PrimeGaming, store: 'GOG' }),
    ]);
    expect(csv.split('\r\n')).toEqual([
      'date,platform,store,title,link',
      '2026-12-13,Epic Games,,Julai,https://store.epicgames.com/p/julai-03ca17',
      '2026-12-13,Prime Gaming,GOG,"Horn, ""Deluxe""",',
    ]);
  });

  // A spreadsheet would run a title that starts like a formula.
  it('keeps a title that looks like a formula as text', () => {
    expect(claimHistoryCsv([record({ title: '=HYPERLINK("x")' })]).split('\r\n')[1])
      .toBe('2026-12-13,Epic Games,,"\'=HYPERLINK(""x"")",');
  });
});

describe('matchesTitleSearch', () => {
  it('matches any part of the title, ignoring case and accents', () => {
    expect(matchesTitleSearch('Pokémon Café Mix', 'cafe')).toBe(true);
    expect(matchesTitleSearch('Pokémon Café Mix', 'POKEMON')).toBe(true);
    expect(matchesTitleSearch('Pokémon Café Mix', 'zelda')).toBe(false);
  });

  it('matches everything for an empty or blank query', () => {
    expect(matchesTitleSearch('Zi', '')).toBe(true);
    expect(matchesTitleSearch('Zi', '   ')).toBe(true);
  });

  it('shows the field only once the list is long', () => {
    expect(CLAIMED_SEARCH_MIN).toBeGreaterThan(10);
  });
});
