import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing';

export default defineConfig({
  plugins: [WxtVitest()],
  test: {
    // happy-dom rather than jsdom: jsdom replaces global Uint8Array/TextEncoder, which trips
    // esbuild's startup invariant, so suites fail to load at random.
    environment: 'happy-dom',
    include: ['entrypoints/**/*.{test,spec}.ts', 'release/**/*.test.ts', 'android-app/**/*.test.ts'],
    // The fake browser has no i18n; this gives every suite the English catalog.
    setupFiles: ['entrypoints/tests/setup.ts'],
  },
});
