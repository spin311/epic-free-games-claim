// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EPIC_COUNTRY_HEADER, fetchEpicVisitorCountry, isBlockedInCountry } from './epicRegion';

const answerWithCountry = (country: string | null, status = 200) => vi.fn(async () =>
    new Response(null, { status, headers: country === null ? {} : { [EPIC_COUNTRY_HEADER]: country } }));

describe('fetchEpicVisitorCountry', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("asks the store's front page for its headers only", async () => {
    const fetchImpl = answerWithCountry('SI');

    await fetchEpicVisitorCountry(fetchImpl);

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://store.epicgames.com/');
    expect(init.method).toBe('HEAD');
  });

  it("reads the country Epic's edge names", async () => {
    expect(await fetchEpicVisitorCountry(answerWithCountry('BR'))).toBe('BR');
  });

  it('reads it in capitals, whatever its case', async () => {
    expect(await fetchEpicVisitorCountry(answerWithCountry(' de '))).toBe('DE');
  });

  it('answers null, and says so, when the header is missing or not a country code', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(await fetchEpicVisitorCountry(answerWithCountry(null))).toBeNull();
    expect(await fetchEpicVisitorCountry(answerWithCountry('XX1'))).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('answers null when the request fails, never rejecting', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => { throw new TypeError('Failed to fetch'); });

    expect(await fetchEpicVisitorCountry(fetchImpl)).toBeNull();
    expect(warn).toHaveBeenCalled();
  });

  it('answers null when Epic takes too long, so the search is not held up', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchImpl = vi.fn(() => new Promise<Response>(() => {}));

    const country = fetchEpicVisitorCountry(fetchImpl, 5_000);
    await vi.advanceTimersByTimeAsync(5_000);

    expect(await country).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('5 s'));
  });
});

describe('isBlockedInCountry', () => {
  it("is true when Epic's list names the country", () => {
    expect(isBlockedInCountry(['BR', 'DE', 'RU'], 'DE')).toBe(true);
  });

  it('is false for a country the list leaves out', () => {
    expect(isBlockedInCountry(['BR', 'DE', 'RU'], 'SI')).toBe(false);
  });

  it('is false while the country is not known', () => {
    expect(isBlockedInCountry(['BR'], null)).toBe(false);
  });

  it('is false for a missing or malformed list', () => {
    expect(isBlockedInCountry(null, 'BR')).toBe(false);
    expect(isBlockedInCountry('BR', 'BR')).toBe(false);
    expect(isBlockedInCountry([42, 'br'], 'BR')).toBe(true);
  });
});
