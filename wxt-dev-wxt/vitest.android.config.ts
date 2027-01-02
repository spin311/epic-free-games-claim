import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Whole claims in the Android app on an emulator, against the local stand-ins for the stores. See android/README.md.
export default defineConfig({
  resolve: { alias: { '@': resolve(import.meta.dirname), '#imports': resolve(import.meta.dirname, 'android-app/stubs/imports.ts'), 'wxt/browser': resolve(import.meta.dirname, 'android-app/stubs/browser.ts') } },
  test: {
    environment: 'node',
    include: ['android-app/e2e/**/*.emulator.ts'],
    testTimeout: 200_000,
    // One emulator.
    fileParallelism: false,
  },
});
