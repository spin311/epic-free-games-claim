import { catalogLocale } from "@/entrypoints/utils/i18n.ts";

const languageOf = (tag: string): string => tag.split("-")[0].toLowerCase();

/**
 * Adds `lang=<catalog>` to a svitspindler.com address so the page opens in the popup's language.
 * Unchanged on Firefox (Mozilla counts browser settings as technical data that needs opt-in
 * consent) and for English (the fallback catalog: the website then reads the browser's language).
 * Call it where the link is used, not at import: it reads the browser's i18n.
 */
export function withSiteLanguage(url: string, isFirefox: boolean = import.meta.env.FIREFOX === true): string {
    if (isFirefox) return url;
    const tag = catalogLocale();
    if (!tag || languageOf(tag) === "en") return url;
    const address = new URL(url);
    address.searchParams.set("lang", tag);
    return address.toString();
}
