import { defineConfig, devices } from '@playwright/test'

// The two-person journey against the real Worker on a local database. Run it through
// `npm run test:accounts` (scripts/e2e-accounts.mjs), which starts the Worker first and checks
// afterwards that the database holds no readable med.
export default defineConfig({
  testDir: './e2e-live',
  timeout: 180_000,
  expect: { timeout: 15_000 },
  workers: 1,
  use: {
    baseURL: 'http://localhost:4174',
    locale: 'en-US',
    timezoneId: 'Asia/Manila',
    trace: 'retain-on-failure',
    actionTimeout: 15_000,
    // A machine with another Chromium than this Playwright's own can name it here.
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
  projects: [{ name: 'mobile', use: { ...devices['Pixel 7'] } }],
  webServer: {
    command: 'npx vite build --mode localworker --outDir dist-live && npx vite preview --outDir dist-live --port 4174 --strictPort',
    url: 'http://localhost:4174',
    reuseExistingServer: false,
    env: { VITE_API_BASE: 'http://localhost:8799' },
  },
})
