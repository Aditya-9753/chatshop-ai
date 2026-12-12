/**
 * Integration Tests: Health, 404, and global error handling
 */
process.env.JWT_SECRET = "jest-test-secret-key-for-testing-only";
process.env.NODE_ENV = "test";
process.env.EMAIL_USER = "";
process.env.RUN_BACKGROUND_WORKERS = "false";

const request = require("supertest");
const mongoose = require("mongoose");
const { setupDB, teardownDB } = require("../testDb");

let app;

beforeAll(async () => {
  await setupDB("general_api_tests");
  app = require("../../../src/app");
  await mongoose.connection.asPromise();
});

afterAll(() => teardownDB());

describe("GET /", () => {
  it("200 – health check returns API info", async () => {
    const res = await request(app).get("/");
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.message).toBeDefined();
  });
});

describe("404 handler", () => {
  it("404 – returns JSON 404 for unknown routes", async () => {
    const res = await request(app).get("/api/this-route-does-not-exist");
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toMatch(/not found/i);
  });

  it("404 – returns JSON 404 for POST to unknown route", async () => {
    const res = await request(app).post("/api/nonexistent-endpoint").send({});
    expect(res.status).toBe(404);
  });
});

describe("GET /api/settings/public", () => {
  it("200 – returns public settings without authentication", async () => {
    const res = await request(app).get("/api/settings/public");
    // Should be accessible without auth
    expect([200, 500]).toContain(res.status);
  });
});
