import { defineConfig, devices } from '@playwright/test'

// Mobile first: the default project is a phone-sized viewport. Dates and times
// show as on a phone in the Philippines, whatever machine runs the tests.
export default defineConfig({
  testDir: './e2e',
  use: { baseURL: 'http://localhost:4173', locale: 'en-US', timezoneId: 'Asia/Manila' },
  projects: [{ name: 'mobile', use: { ...devices['Pixel 7'] } }],
  webServer: {
    // The e2e mode is a production build that also has the UI kit page (/__kit).
    command: 'npm run build -- --mode e2e && npm run preview -- --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    // No API server in e2e builds, whatever a developer's .env.local says: specs stay on the
    // in-app notifier unless one opts in to the test-only API base (R94/R95).
    env: { VITE_API_BASE: '' },
  },
})
