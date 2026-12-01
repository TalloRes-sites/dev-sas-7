import { defineConfig, devices } from '@playwright/test';

// Live preview tests: the built preview (`npm run preview-site:build` first, without CLOUDFLARE_ENV) in
// workerd, with the mock TalloRes API and app. See docs/preview.md.
export default defineConfig({
  testDir: 'tests/e2e-preview',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 }, baseURL: 'http://localhost:4322', trace: 'retain-on-failure' },
  webServer: [
    { command: 'npm run preview-site:mock', url: 'http://localhost:8788/', reuseExistingServer: !process.env.CI },
    // Any answer means it is up: without a token this is a 401.
    { command: 'npx astro preview --config astro.preview.config.mjs --port 4322', port: 4322, reuseExistingServer: !process.env.CI },
  ],
});
