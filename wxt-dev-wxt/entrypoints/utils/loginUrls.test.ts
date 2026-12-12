// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { Platforms } from '../enums/platforms';
import { storeLoginUrl } from './loginUrls';

describe('storeLoginUrl', () => {
  it('signs in on Epic\'s login page, which returns to the store', () => {
    expect(storeLoginUrl(Platforms.Epic, null)).toBe(
      'https://www.epicgames.com/id/login?redirectUrl=https%3A%2F%2Fstore.epicgames.com%2Fen-US%2F');
  });

  it('signs in to Prime Gaming on the user\'s own Luna site once it is known', () => {
    expect(storeLoginUrl(Platforms.PrimeGaming, 'luna.amazon.de')).toBe('https://luna.amazon.de/claims/home');
    expect(storeLoginUrl(Platforms.PrimeGaming, null)).toBe('https://gaming.amazon.com/home');
    expect(storeLoginUrl(Platforms.PrimeGaming, 'example.com')).toBe('https://gaming.amazon.com/home');
  });
});
