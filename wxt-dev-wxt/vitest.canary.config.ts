import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing';

// The live store checks, kept out of `npm test`. Node environment so fetch is
// Node's own, not a DOM emulation's with CORS rules.
export default defineConfig({
  plugins: [WxtVitest()],
  test: {
    environment: 'node',
    include: ['canary/**/*.canary.ts'],
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
