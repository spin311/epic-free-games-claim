import { describe, expect, it } from 'vitest';
import { cardImageUrl } from './cardImage';

describe('cardImageUrl', () => {
  it("asks Epic's CDN for a card-sized image instead of the full key art", () => {
    const url = new URL(cardImageUrl('https://cdn1.epicgames.com/offer/abc/Wide_1920x1080-123'));

    expect(url.origin + url.pathname).toBe('https://cdn1.epicgames.com/offer/abc/Wide_1920x1080-123');
    expect(url.searchParams.get('resize')).toBe('1');
    expect(url.searchParams.get('w')).toBe('320');
  });

  it('leaves an Epic address that already asks for a size alone', () => {
    const sized = 'https://cdn1.epicgames.com/offer/abc/x?resize=1&w=640';
    expect(cardImageUrl(sized)).toBe(sized);
  });

  it("leaves other stores' images and the extension's own icon alone", () => {
    const steam = 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1/capsule_231x87.jpg?t=1';
    expect(cardImageUrl(steam)).toBe(steam);
    expect(cardImageUrl('/icon/128.png')).toBe('/icon/128.png');
    expect(cardImageUrl('')).toBe('');
  });
});
