// One hash for an unpacked build: each file's path and SHA-256, so the release gate can tell
// whether CI's build is the one `npm run live-claim` claimed with.
// Usage: node release/buildHash.mjs [unpacked build]
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const HASH_LENGTH = 16;
// Finder writes these into any folder it shows; they are not part of a build.
const IGNORED = new Set([".DS_Store"]);

function filesIn(dir) {
    return readdirSync(dir, { withFileTypes: true })
        .filter((entry) => !IGNORED.has(entry.name))
        .flatMap((entry) => {
            const path = join(dir, entry.name);
            return entry.isDirectory() ? filesIn(path) : [path];
        });
}

export function buildHash(dir) {
    const root = resolve(dir);
    const paths = filesIn(root).map((file) => relative(root, file).split(sep).join("/")).sort();
    if (paths.length === 0) throw new Error(`no files in ${root}`);
    const combined = createHash("sha256");
    for (const path of paths) {
        const digest = createHash("sha256").update(readFileSync(join(root, path))).digest("hex");
        combined.update(`${path}\0${digest}\n`);
    }
    return combined.digest("hex").slice(0, HASH_LENGTH);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    console.log(buildHash(process.argv[2] ?? "dist/chrome-mv3"));
}
