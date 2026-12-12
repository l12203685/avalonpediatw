import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/**
 * Login flow E2E: only current email/password and auto guest routes (#285).
 * No machine-specific paths; the Vite server starts in this package directory.
 *
 * Set PLAYWRIGHT_BASE_URL for an already started local server; set its VITE_SERVER_URL
 * and E2E_GUEST_API_ORIGIN to matching loopback URLs.
 * Tests intercept all auth endpoints and never use real credentials.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['json', { outputFile: 'playwright-report/results.json' }],
  ],
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:5173',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: process.env.PLAYWRIGHT_BASE_URL ? undefined : {
    command: 'pnpm dev --host 127.0.0.1 --port 5173 --strictPort',
    env: { VITE_SERVER_URL: process.env.E2E_GUEST_API_ORIGIN || 'http://127.0.0.1:3001' },
    url: 'http://127.0.0.1:5173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    cwd: fileURLToPath(new URL('.', import.meta.url)),
  },
});
