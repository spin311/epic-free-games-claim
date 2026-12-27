// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Platforms } from '@/entrypoints/enums/platforms.ts';
import { type DetailsInput, lookUpDetails } from './gameDetails.ts';
import type { ListedGame } from './listing.ts';

const NOW = new Date('2026-12-27T12:00:00Z');

const game = (title: string, change: Partial<ListedGame> = {}): ListedGame => ({
  id: title, title, platform: Platforms.Epic, storeLabel: 'Epic', link: `https://store.epicgames.com/p/${title}`, claimLink: '',
  canClaim: true, image: '', future: false, unavailable: false, ...change,
});
const steamGame = game('Orchard', { platform: Platforms.Steam, link: 'https://store.steampowered.com/app/77/Orchard/', traits: { tagIds: [597], contentDescriptorIds: [] } });
const input = (games: ListedGame[], change: Partial<DetailsInput> = {}): DetailsInput => ({ games, matches: {}, details: {}, ...change });

const row = (appId: number, title: string, tags: number[], descriptors: number[] = []) =>
  `<a class="search_result_row" data-ds-appid="${appId}" data-ds-tagids="[${tags}]" data-ds-descids="[${descriptors}]"><span class="title">${title}</span></a>`;
const item = (appid: number, notes: string | null, count: number, percent: number) => ({
  appid, success: 1, extra_details: notes === null ? {} : { content_survey_ai_notes: notes },
  reviews: { summary_filtered: { review_count: count, percent_positive: percent } },
});

let asked: string[];
function serve({ rows = {}, items = [], searchStatus = 200, itemsStatus = 200 }: {
  rows?: Record<string, string>; items?: object[]; searchStatus?: number; itemsStatus?: number;
}) {
  asked = [];
  vi.stubGlobal('fetch', async (address: string) => {
    const url = new URL(address);
    if (url.hostname === 'api.steampowered.com') {
      asked.push(`items ${JSON.parse(url.searchParams.get('input_json')!).ids.map(({ appid }: { appid: number }) => appid)}`);
      return new Response(JSON.stringify({ response: { store_items: items } }), { status: itemsStatus });
    }
    const term = url.searchParams.get('term')!;
    asked.push(term);
    const html = rows[term] ?? '';
    return new Response(JSON.stringify({ results_html: html, total_count: html ? 1 : 0 }), { status: searchStatus });
  });
}

describe('lookUpDetails', () => {
  beforeEach(() => {
    const realSetTimeout = setTimeout;
    vi.stubGlobal('setTimeout', (callback: () => void, ms = 0) => realSetTimeout(callback, ms / 100));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("tells what Steam says about its own and the other stores' games", async () => {
    serve({ rows: { Night: row(5, 'Night™', [1667, 21], [2, 5]) }, items: [item(5, 'Some art was generated.', 200, 81), item(77, null, 0, 0)] });
    const { details } = await lookUpDetails(input([game('Night'), steamGame]), NOW);
    expect(details).toEqual({
      Night: { isOnSteam: true, tags: ['horror'], mature: true, ai: true, reviews: 200, percent: 81 },
      Orchard: { isOnSteam: true, tags: ['casual'], mature: false, ai: false, reviews: 0, percent: 0 },
    });
    expect(asked).toEqual(['Night', 'items 5,77']);
  });

  it('says so when Steam does not have the game, and asks again only a day later', async () => {
    serve({});
    const first = await lookUpDetails(input([game('Unknown')]), NOW);
    expect(first.details).toEqual({ Unknown: { isOnSteam: false, tags: [], mature: false } });
    serve({});
    await lookUpDetails(input([game('Unknown')], first), NOW);
    expect(asked).toEqual([]);
    await lookUpDetails(input([game('Unknown')], first), new Date(NOW.getTime() + 25 * 3_600_000));
    expect(asked).toEqual(['Unknown']);
  });

  it('looks up no game that is not free yet', async () => {
    serve({});
    expect((await lookUpDetails(input([game('Mystery', { future: true })]), NOW)).details).toEqual({});
    expect(asked).toEqual([]);
  });

  it('stops when Steam refuses, and leaves games it did not answer about without details', async () => {
    serve({ searchStatus: 429 });
    const output = await lookUpDetails(input([game('A'), game('B')]), NOW);
    expect(output).toEqual({ details: {}, matches: {}, refused: true });
    expect(asked).toEqual(['A']);
  });

  it('keeps what was known when the details fail, and drops games no longer listed', async () => {
    serve({ rows: { Night: row(5, 'Night', [1667]) }, items: [item(5, 'AI', 200, 81)] });
    const first = await lookUpDetails(input([game('Night')]), NOW);
    serve({ itemsStatus: 500 });
    const second = await lookUpDetails(input([game('Night')], { ...first, details: { ...first.details, Gone: first.details.Night } }), NOW);
    expect(second.details).toEqual(first.details);
  });
});
