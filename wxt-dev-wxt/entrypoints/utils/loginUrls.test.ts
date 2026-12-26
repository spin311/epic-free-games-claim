// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { Platforms } from '../enums/platforms';
import { isEpicSignInPage, storeLoginUrl } from './loginUrls';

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

// Seen live Dec 19 2026: store.epicgames.com/login answers with a redirect to www.epicgames.com/id/login.
describe('isEpicSignInPage', () => {
  it.each([
    'https://www.epicgames.com/id/login?redirectUrl=https%3A%2F%2Fstore.epicgames.com%2F',
    'https://www.epicgames.com/id/login/epic?lang=en-US',
    'https://store.epicgames.com/login?state=abc',
  ])('is Epic\'s sign-in page: %s', (url) => {
    expect(isEpicSignInPage(url)).toBe(true);
  });

  it.each([
    'https://store.epicgames.com/en-US/login',
    'https://store.epicgames.com/en-US/p/some-game-1a2b3c',
    'https://www.epicgames.com/id/logout',
    'https://www.epicgames.com/account/personal',
    'https://www.epicgames.com.example.net/id/login',
    'https://example.net/id/login',
    'http://www.epicgames.com/id/login',
    'not an address',
    '',
  ])('is not: %s', (url) => {
    expect(isEpicSignInPage(url)).toBe(false);
  });
});
