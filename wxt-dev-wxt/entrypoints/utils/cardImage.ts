const EPIC_IMAGE_HOST = "cdn1.epicgames.com";
// Covers the card's 104 px at three times density.
export const CARD_IMAGE_WIDTH = 320;

// Epic's feed links ~700 KB key art; its CDN scales an image on request (~14 KB).
export function cardImageUrl(img: string): string {
    let url: URL;
    try {
        url = new URL(img);
    } catch {
        return img;
    }
    if (url.hostname !== EPIC_IMAGE_HOST || url.searchParams.has("resize")) return img;
    url.searchParams.set("resize", "1");
    url.searchParams.set("w", String(CARD_IMAGE_WIDTH));
    url.searchParams.set("quality", "medium");
    return url.toString();
}
