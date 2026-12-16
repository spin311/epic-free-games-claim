// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildHash } from './buildHash.mjs';

const dirs: string[] = [];

function build(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'fgc-build-hash-'));
  dirs.push(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('buildHash', () => {
  const files = { 'manifest.json': '{}', 'content-scripts/epic.js': 'a', 'background.js': 'b' };

  it('gives 16 hex characters, the same for the same files written in any order', () => {
    const reversed = Object.fromEntries(Object.entries(files).reverse());
    expect(buildHash(build(files))).toMatch(/^[0-9a-f]{16}$/);
    expect(buildHash(build(files))).toBe(buildHash(build(reversed)));
  });

  it("changes with a file's content, name or folder", () => {
    const hash = buildHash(build(files));
    expect(buildHash(build({ ...files, 'background.js': 'c' }))).not.toBe(hash);
    expect(buildHash(build({ 'manifest.json': '{}', 'content-scripts/epic.js': 'a', 'worker.js': 'b' }))).not.toBe(hash);
    expect(buildHash(build({ 'manifest.json': '{}', 'epic.js': 'a', 'background.js': 'b' }))).not.toBe(hash);
  });

  it('changes when a file is added, even an empty one', () => {
    expect(buildHash(build({ ...files, 'LICENSE': '' }))).not.toBe(buildHash(build(files)));
  });

  it("ignores Finder's .DS_Store files", () => {
    expect(buildHash(build({ ...files, '.DS_Store': 'x', 'content-scripts/.DS_Store': 'y' }))).toBe(buildHash(build(files)));
  });

  it('refuses an empty folder', () => {
    expect(() => buildHash(build({}))).toThrow(/no files/);
  });
});
