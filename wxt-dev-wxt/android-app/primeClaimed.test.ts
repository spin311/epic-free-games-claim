import { expect, it, vi } from 'vitest';
import { toListedGame } from './listing.ts';
import { isLunaClaimsPage, readClaimedPrimeIds } from './primeClaimed.ts';
import { Platforms } from '@/entrypoints/enums/platforms.ts';
import { PRIME_OFFERS, type PrimeMode, primeStore } from '@/release/offline/primeStore.ts';

const ORIGIN = 'https://luna.amazon.com';

function fetchFrom(mode: PrimeMode, alreadyClaimed: boolean) {
  const store = primeStore(['gog', 'amazon'], mode, alreadyClaimed);
  return vi.fn(async (input: string, init?: RequestInit) => {
    const { host, pathname } = new URL(input);
    const headers = { origin: ORIGIN, ...Object.fromEntries(new Headers(init?.headers)) };
    const reply = store.answer({ method: init?.method ?? 'GET', host, path: pathname, headers } as never)!;
    return new Response(reply.body, { status: reply.status ?? 200 });
  }) as unknown as typeof fetch;
}

it("gives the claimed offers the ids the app's list has", async () => {
  const { slug, title } = PRIME_OFFERS.gog;
  const listed = toListedGame({ platform: Platforms.PrimeGaming, title, link: `${ORIGIN}/claims/${slug}/dp/offline-item-${slug}`, img: '' });

  const ids = await readClaimedPrimeIds(ORIGIN, fetchFrom('prime', true));

  expect(ids).toHaveLength(2);
  expect(ids).toContain(listed.id);
  expect(await readClaimedPrimeIds(ORIGIN, fetchFrom('prime', false))).toEqual([]);
});

it('says nothing when Amazon does not', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);

  expect(await readClaimedPrimeIds(ORIGIN, fetchFrom('signedOut', true))).toBeNull();
  expect(await readClaimedPrimeIds(ORIGIN, fetchFrom('noClaimState', true))).toBeNull();
});

it("asks only on Luna's claims pages", () => {
  expect(isLunaClaimsPage(`${ORIGIN}/claims/home?g=s`)).toBe(true);
  expect(isLunaClaimsPage('https://luna.amazon.de/claims/x/dp/1')).toBe(true);
  expect(isLunaClaimsPage(`${ORIGIN}/mobile/login`)).toBe(false);
  expect(isLunaClaimsPage('https://www.amazon.com/claims/home')).toBe(false);
});
