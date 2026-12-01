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
    "!src/modules/systemGuardian/**",
    "!src/realtime/**",
    "!src/db/connection.js",
    "!src/utils/sendEmail.js",
    "!src/utils/sendOtp.js",
  ],
  coverageReporters: ["text", "lcov", "html"],
  coverageThreshold: {
    global: {
      branches: 55,
      functions: 55,
      lines: 55,
      statements: 55,
    },
  },
  // Global setup/teardown using in-memory MongoDB
  globalSetup: "./tests/jest/globalSetup.js",
  globalTeardown: "./tests/jest/globalTeardown.js",
  setupFilesAfterEnv: ["./tests/jest/setupFilesAfterEnv.js"],
};
