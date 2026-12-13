import { catalogLocale } from "@/entrypoints/utils/i18n.ts";

const languageOf = (tag: string): string => tag.split("-")[0].toLowerCase();

/**
 * Not on Firefox (Mozilla counts browser settings as technical data needing consent) or for English,
 * the fallback for untranslated languages. It reads the browser's i18n, so call it where the link is used.
 */
export function withSiteLanguage(url: string, isFirefox: boolean = import.meta.env.FIREFOX === true): string {
    if (isFirefox) return url;
    const tag = catalogLocale();
    if (!tag || languageOf(tag) === "en") return url;
    const address = new URL(url);
    address.searchParams.set("lang", tag);
    return address.toString();
}
