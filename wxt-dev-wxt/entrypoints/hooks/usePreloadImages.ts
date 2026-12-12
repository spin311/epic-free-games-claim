import {useEffect, useRef} from "react";

// Starts the card images' downloads as the popup opens, so the Free Games tab
// shows them at once; the browser keeps them (Epic's for 30 days).
export function usePreloadImages(urls: readonly string[]): void {
    // Held until the popup closes, so no download is dropped halfway.
    const started = useRef(new Map<string, HTMLImageElement>());
    const urlsId = urls.join("\n");

    useEffect(() => {
        for (const url of urls) {
            if (!/^https?:\/\//.test(url) || started.current.has(url)) continue;
            const image = new Image();
            image.src = url;
            started.current.set(url, image);
        }
    }, [urlsId]);
}
