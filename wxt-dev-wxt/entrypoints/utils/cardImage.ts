const EPIC_IMAGE_HOST = "cdn1.epicgames.com";

// Epic's feed links its full key art (1920x1080, about 700 KB); its CDN
// scales an image on request (about 14 KB). 320 px covers the card's 104 px
// at three times density.
export function cardImageUrl(img: string): string {
    let url: URL;
    try {
        url = new URL(img);
    } catch {
        return img;
    }
    if (url.hostname !== EPIC_IMAGE_HOST || url.searchParams.has("resize")) return img;
    url.searchParams.set("resize", "1");
    url.searchParams.set("w", "320");
    url.searchParams.set("quality", "medium");
    return url.toString();
}
