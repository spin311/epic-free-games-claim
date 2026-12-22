import { defineConfig } from 'vitest/config';

// Whole claims with the built extension against local stand-ins for the stores: no store is contacted. Kept out of
// `npm test`: they need the Chrome build and Playwright's Chromium. See RELEASING.md.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['release/offline/**/*.offline.ts'],
    testTimeout: 240_000,
    hookTimeout: 60_000,
    // One Chromium per test, so at most eight at once.
    maxWorkers: 2,
    maxConcurrency: 4,
  },
});
