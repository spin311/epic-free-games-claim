// Starts the store-screenshot captions for a new language: writes
// source/i18n/<locale>.json with the English captions of source/screenshot-*.html
// to translate in place, and adds the locale to source/i18n/locales.json.
//   node store-assets/tools/captions.mjs <locale> [--tag <Chrome language tag>]
// <locale> is the extension's _locales folder name (pl, pt_BR, es_419). The tag is
// the language Chrome runs in for the capture; it defaults to the locale with "-".
import fs from "node:fs";
import path from "node:path";

const SOURCE_DIR = path.join(import.meta.dirname, "..", "source");
const I18N_DIR = path.join(SOURCE_DIR, "i18n");
const LOCALES_FILE = path.join(I18N_DIR, "locales.json");
const EXTENSION_LOCALES_DIR = path.join(import.meta.dirname, "..", "..", "wxt-dev-wxt", "public", "_locales");
const LOCALE_PATTERN = /^[a-z]{2,3}(_([A-Z]{2}|\d{3}))?$/;
const ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };

const plainText = (html) => html.replace(/<[^>]*>/g, "").replace(/&(amp|lt|gt|quot|#39);/g, (entity) => ENTITIES[entity]).trim();

// Each screenshot page's headline (h), subline (s) and callouts (c, in the page's order).
function englishCaptions() {
    const pages = fs.readdirSync(SOURCE_DIR).filter((file) => /^screenshot-.*\.html$/.test(file)).sort();
    return Object.fromEntries(pages.map((file) => {
        const html = fs.readFileSync(path.join(SOURCE_DIR, file), "utf8");
        const caption = html.match(/<div class="caption">([\s\S]*?)<\/div>/)?.[1] ?? "";
        const headline = caption.match(/<h1>([\s\S]*?)<\/h1>/)?.[1];
        const subline = caption.match(/<p>([\s\S]*?)<\/p>/)?.[1];
        if (headline === undefined || subline === undefined) throw new Error(`${file}: its caption has no <h1> or <p>`);
        const callouts = [...html.matchAll(/<div class="callout"[^>]*>([\s\S]*?)<\/div>/g)].map((match) => plainText(match[1]));
        return [file.replace(/\.html$/, ""), { h: plainText(headline), s: plainText(subline), c: callouts }];
    }));
}

function parseArguments(argv) {
    const [locale, ...rest] = argv;
    const tagIndex = rest.indexOf("--tag");
    const tag = tagIndex >= 0 ? rest[tagIndex + 1] : locale?.replace("_", "-");
    if (!locale || !LOCALE_PATTERN.test(locale) || !tag) {
        throw new Error("usage: node store-assets/tools/captions.mjs <locale> [--tag <Chrome language tag>], e.g. pl or pt_BR");
    }
    if (locale === "en") throw new Error("English captions live in source/*.html");
    return { locale, tag: Intl.getCanonicalLocales(tag)[0] };
}

function main() {
    const { locale, tag } = parseArguments(process.argv.slice(2));
    const captionsFile = path.join(I18N_DIR, `${locale}.json`);
    if (fs.existsSync(captionsFile)) throw new Error(`source/i18n/${locale}.json exists already: edit it`);
    fs.writeFileSync(captionsFile, `${JSON.stringify(englishCaptions(), null, 2)}\n`);

    const config = JSON.parse(fs.readFileSync(LOCALES_FILE, "utf8"));
    const updated = { ...config, locales: { ...config.locales, [locale]: { tag } } };
    fs.writeFileSync(LOCALES_FILE, `${JSON.stringify(updated, null, 2)}\n`);

    console.log(`Wrote store-assets/source/i18n/${locale}.json with the English captions, and added ${locale} (Chrome language ${tag}) to locales.json.`);
    console.log("Translate each h (headline), s (subline) and c (callouts, in order). Keep them short: each headline and subline stays on one line.");
    console.log("If a screenshot doesn't apply to the language's countries, add it to the locale's \"skip\" list in locales.json and delete it from the file.");
    if (!fs.existsSync(path.join(EXTENSION_LOCALES_DIR, locale))) {
        console.log(`wxt-dev-wxt/public/_locales/${locale}/messages.json doesn't exist yet: the screenshots show the popup in that language, so it's needed too.`);
    }
    console.log("Then run npm test in wxt-dev-wxt. Rendering the images is optional: the maintainer does it before a release.");
}

try {
    main();
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
