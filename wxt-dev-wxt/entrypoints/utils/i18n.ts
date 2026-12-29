import { browser } from "wxt/browser";
// Type only: the browser serves the text, so the catalog stays out of the bundles.
import type englishMessages from "@/public/_locales/en/messages.json";
import { isSafari } from "@/entrypoints/utils/safari.ts";
import { fillMarkers } from "@/entrypoints/utils/safariCatalog.ts";

// Every key in the English catalog: a key that isn't there is a compile error.
export type MessageKey = keyof typeof englishMessages;

type PluralBase<K> = K extends `${infer Base}_one` ? (`${Base}_other` extends MessageKey ? Base : never) : never;
// A count message, which has a `<key>_one` and a `<key>_other` form.
export type PluralKey = PluralBase<MessageKey>;

export function t(key: MessageKey, substitutions?: string | string[]): string {
    return isSafari() ? fillMarkers(browser.i18n.getMessage(key), substitutions) : browser.i18n.getMessage(key, substitutions);
}

// The catalog the browser serves, as a BCP 47 tag. Not the UI language: a language with no
// translation is shown in English.
export function catalogLocale(): string {
    return t("catalogLocale").replace(/_/g, "-");
}

// <html lang> for the popup: screen readers pick their voice, and browsers
// their CJK glyphs, from it, so it names the language the text is in.
export function applyDocumentLanguage(doc: Document): void {
    doc.documentElement.lang = catalogLocale();
}

// Languages written right to left: the popup mirrors its layout for them.
const RTL_LANGUAGES = new Set(["ar", "arc", "ckb", "dv", "fa", "he", "ks", "ku", "ps", "sd", "ug", "ur", "yi"]);

export function isRtlLocale(tag: string): boolean {
    return RTL_LANGUAGES.has(languageOf(tag));
}

// <html dir> for the popup: the layout mirrors when the catalogue is right to left.
export function applyDocumentDirection(doc: Document): void {
    doc.documentElement.dir = isRtlLocale(catalogLocale()) ? "rtl" : "ltr";
}

const languageOf = (tag: string): string => tag.split(/[-_]/)[0].toLowerCase();

/**
 * The text's language, so a German browser on the English catalog reads "Free until Nov 13",
 * not "13. Nov."; the browser's region stays when its language is the catalog's (en-GB).
 */
export function formatLocale(): string {
    const catalog = catalogLocale();
    const ui = browser.i18n.getUILanguage();
    return languageOf(ui) === languageOf(catalog) ? ui.replace("_", "-") : catalog;
}

/**
 * Plural forms by the catalog's language: English rules would turn a Japanese "1 game" into
 * "1 games". Falls back to `<key>_other` when the catalog lacks the form.
 */
export function tPlural(key: PluralKey, count: number, substitutions: string[] = [String(count)]): string {
    const form = new Intl.PluralRules(catalogLocale()).select(count);
    if (form === "one") return t(`${key}_one`, substitutions);
    if (form !== "other") {
        // Forms English lacks (zero, two, few, many) aren't in the generated message
        // types; localeParity.test.ts checks each catalog has its language's forms.
        const message = t(`${key}_${form}` as MessageKey, substitutions);
        if (message) return message;
    }
    return t(`${key}_other`, substitutions);
}

// Pass SLOT as a placeholder's substitution and split the text around it, so an element sits
// wherever the translation puts it. A private-use character, never text.
export const SLOT = "";

export function splitAtSlot(text: string): [before: string, after: string] {
    const at = text.indexOf(SLOT);
    return at === -1 ? [text, ""] : [text.slice(0, at), text.slice(at + SLOT.length)];
}
