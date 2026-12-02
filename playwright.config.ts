import { defineConfig } from '@playwright/test';

const origin = 'http://127.0.0.1:5199';

export default defineConfig({
  testDir: 'tests/browser',
  use: {
    baseURL: origin,
    channel: 'chromium-headless-shell',
  },
  // pdf.js needs a real origin to resolve its worker module, so the tests run
  // against the app's own dev server rather than an inline setContent page.
  webServer: {
    command: 'npx vite --port 5199 --strictPort',
    url: `${origin}/tests/browser/harness.html`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
