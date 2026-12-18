// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { profileProcessPattern } from './profileProcess.mjs';

describe('profileProcessPattern', () => {
  const pattern = new RegExp(profileProcessPattern('/Users/me/.fgc-test/chrome-profile'));

  it("matches a Chrome process on the profile, whatever follows the flag", () => {
    expect(pattern.test('Google Chrome --user-data-dir=/Users/me/.fgc-test/chrome-profile --no-first-run')).toBe(true);
    expect(pattern.test('Google Chrome Helper --type=gpu --user-data-dir=/Users/me/.fgc-test/chrome-profile')).toBe(true);
  });

  it('ignores a profile whose name only starts the same', () => {
    expect(pattern.test('Google Chrome --user-data-dir=/Users/me/.fgc-test/chrome-profile-3 --no-first-run')).toBe(false);
  });

  it("reads the path's dots as dots", () => {
    expect(pattern.test('Google Chrome --user-data-dir=/Users/me/xfgc-test/chrome-profile')).toBe(false);
  });
});
