import {useEffect, useRef, useState} from "react";
import {cardImageUrl} from "@/entrypoints/utils/cardImage.ts";

const FALLBACK_IMAGE = "/icon/128.png";

// The store's own image backs up the card-sized one in case that is refused.
function CardImage({img}: {img: string}) {
    const sources = img && img !== FALLBACK_IMAGE ? [...new Set([cardImageUrl(img), img]), FALLBACK_IMAGE] : [FALLBACK_IMAGE];
    const [attempt, setAttempt] = useState(0);
    const [isLoaded, setIsLoaded] = useState(false);
    const imageRef = useRef<HTMLImageElement>(null);
    const src = sources[Math.min(attempt, sources.length - 1)];
    const isFallback = src === FALLBACK_IMAGE;

    // A cached image can finish before its load listener is attached.
    useEffect(() => {
        const image = imageRef.current;
        if (image?.complete && image.naturalWidth > 0) setIsLoaded(true);
    }, [src]);

    const classes = [isFallback && "is-fallback", !isLoaded && "is-loading"].filter(Boolean).join(" ");
    return (
        <img ref={imageRef} className={classes || undefined} src={src} alt="" decoding="async"
             onLoad={() => setIsLoaded(true)}
             onError={() => {
                 if (!isFallback) setAttempt(attempt + 1);
             }}/>
    );
}

export default CardImage;
