/**
 * Global test setup for Vitest + React Testing Library
 * This runs before every test file.
 */
import "@testing-library/jest-dom";
import { afterAll, afterEach, beforeAll } from "vitest";
import { cleanup } from "@testing-library/react";
import { server } from "./mocks/server";

// Node 25+ ships its own global localStorage (without a storage file its
// methods are missing), which hides JSDOM's. Use a plain in-memory Storage.
function memoryStorage() {
  let items = new Map();
  return {
    getItem: (key) => (items.has(String(key)) ? items.get(String(key)) : null),
    setItem: (key, value) => items.set(String(key), String(value)),
    removeItem: (key) => items.delete(String(key)),
    clear: () => (items = new Map()),
    key: (index) => [...items.keys()][index] ?? null,
    get length() {
      return items.size;
    },
  };
}
for (const name of ["localStorage", "sessionStorage"]) {
  if (typeof globalThis[name]?.getItem !== "function") {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: memoryStorage() });
  }
}

// Polyfill window.matchMedia for JSDOM
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }),
});

// Start the MSW service worker before all tests
beforeAll(() => server.listen({ onUnhandledRequest: "warn" }));

// Reset handlers after each test so test-specific handlers don't bleed
afterEach(() => {
  server.resetHandlers();
  cleanup();
});

// Stop the server after all tests
afterAll(() => server.close());
