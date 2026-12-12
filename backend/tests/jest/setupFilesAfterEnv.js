/**
 * Jest setup file executed in each test environment after Jest framework is loaded.
 * Suppresses expected console.error and console.log noise produced by controllers
 * handling negative test cases (e.g. 400 Bad Request, 404 Not Found, SMTP warnings).
 */

if (!process.env.DEBUG_TESTS) {
  // Silence console.error and console.log during tests unless DEBUG_TESTS=true
  jest.spyOn(console, "error").mockImplementation(() => {});
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "warn").mockImplementation(() => {});
}
