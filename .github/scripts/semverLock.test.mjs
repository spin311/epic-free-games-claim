import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const lock = new URL("../../wxt-dev-wxt/package-lock.json", import.meta.url);

test("no nested semver 7 copy is in the affected range of GHSA-rfgr-cjwv-66j6", () => {
  const { packages } = JSON.parse(readFileSync(lock, "utf8"));
  for (const [path, { version }] of Object.entries(packages)) {
    if (!path.endsWith("/semver") || !version.startsWith("7.")) continue;
    const [, minor, patch] = version.split(".").map(Number);
    assert.ok(minor > 8 || (minor === 8 && patch >= 6), path + " resolved to " + version);
  }
});

