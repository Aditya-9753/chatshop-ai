/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: "node",
  testMatch: ["**/tests/jest/**/*.jest.test.js"],
  testTimeout: 30000,
  // Run tests serially to avoid port/db conflicts between suites
  maxWorkers: 1,
  forceExit: true,
  detectOpenHandles: true,
  coverageDirectory: "coverage",
  collectCoverageFrom: [
    "src/**/*.js",
    "!src/assistant/**",
    "!src/billing/**",
    "!src/emi/**",
    // Covered by the node:test suite (npm test), not by Jest
    "!src/businessAssistant/**",
    "!src/expenses/**",
    "!src/integrations/**",
    "!src/inventory/**",
    "!src/khata/**",
    "!src/pricing/**",
    "!src/purchases/**",
    "!src/modules/systemGuardian/**",
    "!src/realtime/**",
    "!src/db/connection.js",
    "!src/utils/sendEmail.js",
    "!src/utils/sendOtp.js",
  ],
  coverageReporters: ["text", "lcov", "html"],
  // A floor just under today's Jest coverage (Dec 2026: statements 32%,
  // branches 15.6%, functions 19.5%, lines 34%), so a drop fails CI. Raise it
  // as Jest tests are added; the goal is 55%.
  coverageThreshold: {
    global: {
      branches: 14,
      functions: 18,
      lines: 32,
      statements: 30,
    },
  },
  // Global setup/teardown using in-memory MongoDB
  globalSetup: "./tests/jest/globalSetup.js",
  globalTeardown: "./tests/jest/globalTeardown.js",
  setupFilesAfterEnv: ["./tests/jest/setupFilesAfterEnv.js"],
};
