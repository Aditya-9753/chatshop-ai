// @ts-check
const { defineConfig, devices } = require("@playwright/test");

/**
 * Playwright E2E Configuration
 * Runs against the locally-started frontend dev server with mocked API calls.
 *
 * To run: npx playwright test (from project root)
 * With UI:  npx playwright test --ui
 */
module.exports = defineConfig({
  testDir: "./e2e",
  // Max failure tolerance before aborting
  maxFailures: 5,
  // Each test file runs for up to 60 s
  timeout: 60_000,
  // Expect calls time out after 10 s
  expect: { timeout: 10_000 },
  // Run all tests in parallel
  fullyParallel: true,
  // Fail CI if test.only leaks into the suite
  forbidOnly: !!process.env.CI,
  // Retry flaky tests once in CI
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 1 : undefined,

  reporter: [
    ["html", { outputFolder: "playwright-report", open: "never" }],
    ["list"],
  ],

  use: {
    // The base URL of the running frontend
    baseURL: process.env.PLAYWRIGHT_BASE_URL || "http://localhost:5174",
    // Record traces on the first retry
    trace: "on-first-retry",
    // Record screenshots on failure
    screenshot: "only-on-failure",
    // Headless by default
    headless: true,
  },

  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "firefox",
      use: { ...devices["Desktop Firefox"] },
    },
  ],

  // Start the frontend dev server automatically for the E2E tests.
  webServer: {
    command: "npm run dev --prefix frontend",
    url: "http://localhost:5174",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
