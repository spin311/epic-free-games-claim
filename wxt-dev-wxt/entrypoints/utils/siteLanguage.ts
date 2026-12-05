import { catalogLocale } from "@/entrypoints/utils/i18n.ts";

const languageOf = (tag: string): string => tag.split("-")[0].toLowerCase();

/**
 * A svitspindler.com address with `lang=<catalog>` added, so the page opens in
 * the language the popup is shown in. Left unchanged when:
 * - the build is Firefox's: Mozilla counts browser settings as technical data
 *   that needs opt-in consent (the uninstall address drops `lang` there too);
 * - the catalog is English: it is the fallback for every language without a
 *   translation, so the website reads the browser's own language instead.
 * Existing parameters stay first and a `#section` stays last. Call it where the
 * link is used, not at import: it reads the browser's i18n.
 */
export function withSiteLanguage(url: string, isFirefox: boolean = import.meta.env.FIREFOX === true): string {
    if (isFirefox) return url;
    const tag = catalogLocale();
    if (!tag || languageOf(tag) === "en") return url;
    const address = new URL(url);
    address.searchParams.set("lang", tag);
    return address.toString();
}
