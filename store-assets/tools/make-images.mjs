// Makes the store images in one command, from wxt-dev-wxt/: npm run store-images
// That builds the extension, captures its popup and renders every image: English for
// Chrome and Firefox, each language in source/i18n/locales.json, the README images
// (docs/readme/) and the icon for the store's "Store icon" upload (chrome/store-icon-128.png).
// npm run store-images -- pl it   does only those languages; "en" is the English set.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ASSETS_DIR = path.join(import.meta.dirname, "..");
const REPO_DIR = path.join(ASSETS_DIR, "..");
const CHROME_DIR = path.join(ASSETS_DIR, "chrome");
const I18N = JSON.parse(fs.readFileSync(path.join(ASSETS_DIR, "source", "i18n", "locales.json"), "utf8"));
const EXTENSION_ICON = path.join(REPO_DIR, "wxt-dev-wxt", "public", "icon", "128.png");
// The README shows the marquee as its banner and screenshots 2 to 5.
const README_IMAGES = {
    "promo-marquee-1400x560.png": "banner.png",
    "screenshot-2-settings.png": "screenshot-2-settings.png",
    "screenshot-3-prime.png": "screenshot-3-prime.png",
    "screenshot-4-library.png": "screenshot-4-library.png",
    "screenshot-5-pending.png": "screenshot-5-pending.png",
};

function run(command, args, env = {}) {
    console.log(`\n> ${[command, ...args].join(" ")}`);
    execFileSync(command, args, { stdio: "inherit", env: { ...process.env, ...env } });
}

// "es_419" is a copy of "es" (locales.json "copies"): asking for it renders es.
function requestedNames(argv) {
    const known = ["en", ...Object.keys(I18N.locales)];
    const names = argv.length ? argv.map((name) => I18N.copies?.[name] ?? name) : known;
    const unknown = names.filter((name) => !known.includes(name));
    if (unknown.length) {
        throw new Error(`unknown language ${unknown.join(", ")}. Known: ${known.join(", ")}. `
            + "Add one with node store-assets/tools/captions.mjs <locale> from the repository's root.");
    }
    return [...new Set(names)];
}

function copyReadmeImages() {
    for (const [from, to] of Object.entries(README_IMAGES)) {
        fs.copyFileSync(path.join(CHROME_DIR, from), path.join(REPO_DIR, "docs", "readme", to));
    }
    console.log(`copied ${Object.keys(README_IMAGES).length} images to docs/readme/`);
}

function main() {
    if (!fs.existsSync("wxt.config.ts")) throw new Error("run it from wxt-dev-wxt/: npm run store-images");
    const names = requestedNames(process.argv.slice(2));
    const withEnglish = names.includes("en");
    const locales = names.filter((name) => name !== "en");

    run("npm", ["run", "build"]);
    if (withEnglish) {
        run("npm", ["run", "build:firefox"]);
        run("node", ["../store-assets/tools/capture.mjs"]);
        run("python3", ["../store-assets/tools/capture_firefox.py"], { MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" });
        run("node", ["../store-assets/tools/render.mjs"]);
        copyReadmeImages();
        fs.copyFileSync(EXTENSION_ICON, path.join(CHROME_DIR, "store-icon-128.png"));
        console.log("copied the extension's icon to chrome/store-icon-128.png");
    }
    for (const locale of locales) {
        run("node", ["../store-assets/tools/capture.mjs", "--locale", locale]);
        run("node", ["../store-assets/tools/render.mjs", "--locale", locale]);
    }
    console.log(`\nDone: ${names.join(", ")}. Look at store-assets/chrome/ before uploading.`);
}

try {
    main();
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
