import { defineConfig } from '@playwright/test'

// E2E_BASE_URL points the tests at an already running build (e.g. Docker on :3000);
// otherwise the Vite dev server is used, and started if it is not running yet.
const external = process.env.E2E_BASE_URL

/**
 * End-to-end tests in a real browser (the locally installed Google Chrome).
 * Prerequisites: Neo4j running with the graph built, and the API on :8000
 * (see README). Tests that call the real Gemini API only run with E2E_REAL_AI=1.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'e2e-report' }]],
  use: {
    baseURL: external ?? 'http://localhost:5173',
    channel: 'chrome',
    headless: true,
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  outputDir: 'e2e-results',
  webServer: external
    ? undefined
    : { command: 'npm run dev', url: 'http://localhost:5173', reuseExistingServer: !process.env.CI, timeout: 60_000 },
})
