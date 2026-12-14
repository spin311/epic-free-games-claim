import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing';

// The release checks: the built extension against what the stores serve now, in real browsers. Kept out of
// `npm test`: they need both builds, network and Chromium and Firefox. See RELEASING.md.
export default defineConfig({
  plugins: [WxtVitest()],
  test: {
    environment: 'node',
    include: ['release/**/*.release.ts'],
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
});
