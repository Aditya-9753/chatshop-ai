/**
 * Integration Tests: Auth API  (/api/auth/*)
 * Uses Supertest against the Express app connected to an in-memory MongoDB.
 */
process.env.JWT_SECRET = "jest-test-secret-key-for-testing-only";
process.env.NODE_ENV = "test";
process.env.EMAIL_USER = "";
process.env.FRONTEND_URL = "http://localhost:5174";
process.env.VERIFICATION_SECRET = "jest-verification-secret";
process.env.RUN_BACKGROUND_WORKERS = "false";

const request = require("supertest");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const { setupDB, teardownDB, clearDB } = require("../testDb");

let app;

beforeAll(async () => {
  await setupDB("auth_api_tests");
  app = require("../../../src/app");
  await mongoose.connection.asPromise();
});

afterAll(() => teardownDB());
beforeEach(() => clearDB());

// ─── Helper ───────────────────────────────────────────────────────────────
const baseUser = () => ({
  name: "Jane Doe",
  email: `jane-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`,
  password: "Password123",
  phone: "+919876543210",
});

async function registerAndLogin(overrides = {}) {
  const data = { ...baseUser(), ...overrides };
  const reg = await request(app).post("/api/auth/register").send(data);
  expect(reg.status).toBe(201);
  return { token: reg.body.data.token, user: reg.body.data.user, email: data.email, password: data.password };
}

// ─── POST /api/auth/register ───────────────────────────────────────────────
describe("POST /api/auth/register", () => {
  it("201 – registers a new user successfully", async () => {
    const data = baseUser();
    const res = await request(app).post("/api/auth/register").send(data);

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.token).toBeDefined();
    expect(res.body.data.user.email).toBe(data.email.toLowerCase());
    // Password must NOT be returned
    expect(res.body.data.user.password).toBeUndefined();
  });

  it("400 – rejects missing name", async () => {
    const { name, ...rest } = baseUser();
    const res = await request(app).post("/api/auth/register").send(rest);
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it("400 – rejects invalid email format", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ ...baseUser(), email: "not-an-email" });
    expect(res.status).toBe(400);
  });

  it("400 – rejects password shorter than 6 characters", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ ...baseUser(), password: "abc" });
    expect(res.status).toBe(400);
  });

  it("400 – rejects missing phone", async () => {
    const { phone, ...rest } = baseUser();
    const res = await request(app).post("/api/auth/register").send(rest);
    expect(res.status).toBe(400);
  });

  it("400 – rejects duplicate email", async () => {
    const data = baseUser();
    // First registration succeeds
    await request(app).post("/api/auth/register").send(data);
    // Second registration with same email
    const res = await request(app).post("/api/auth/register").send(data);
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/already exists/i);
  });

  it("201 – new account gets an active trial subscription", async () => {
    const res = await request(app).post("/api/auth/register").send(baseUser());
    expect(res.status).toBe(201);
    expect(res.body.data.user.subscription.status).toBe("active");
    expect(res.body.data.user.subscription.trial).toBe(true);
  });
});

// ─── POST /api/auth/login ──────────────────────────────────────────────────
describe("POST /api/auth/login", () => {
  it("200 – logs in with valid credentials", async () => {
    const { email, password } = await registerAndLogin();

    const res = await request(app)
      .post("/api/auth/login")
      .send({ email, password });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.token).toBeDefined();
    expect(res.body.data.user.email).toBe(email.toLowerCase());
  });

  it("401 – rejects wrong password", async () => {
    const { email } = await registerAndLogin();

    const res = await request(app)
      .post("/api/auth/login")
      .send({ email, password: "WrongPassword!" });

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it("401 – rejects non-existent email", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "nobody@nowhere.com", password: "Password123" });

    expect(res.status).toBe(401);
  });

  it("400 – rejects missing email field", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ password: "Password123" });

    expect(res.status).toBe(400);
  });

  it("400 – rejects missing password field", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "test@example.com" });

    expect(res.status).toBe(400);
  });

  it("token is a valid JWT containing the user id", async () => {
    const { email, password } = await registerAndLogin();

    const res = await request(app)
      .post("/api/auth/login")
      .send({ email, password });

    const decoded = jwt.verify(res.body.data.token, process.env.JWT_SECRET);
    expect(decoded.id).toBeDefined();
  });
});

// ─── POST /api/auth/forgot-password ──────────────────────────────────────
describe("POST /api/auth/forgot-password", () => {
  it("200 – always returns success (no email disclosure)", async () => {
    const res = await request(app)
      .post("/api/auth/forgot-password")
      .send({ email: "nobody@nowhere.com" });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it("200 – same response for a real email (no disclosure)", async () => {
    const { email } = await registerAndLogin();

    const res = await request(app)
      .post("/api/auth/forgot-password")
      .send({ email });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it("400 – rejects invalid email format", async () => {
    const res = await request(app)
      .post("/api/auth/forgot-password")
      .send({ email: "not-email" });

    expect(res.status).toBe(400);
  });
});

// ─── GET /api/auth/reset-password/:token ─────────────────────────────────
describe("GET /api/auth/reset-password/:token", () => {
  it("400 – returns error for a fake / expired token", async () => {
    const fakeToken = crypto.randomBytes(32).toString("hex");
    const res = await request(app).get(
      `/api/auth/reset-password/${fakeToken}`
    );

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });
});

// ─── POST /api/auth/reset-password ───────────────────────────────────────
describe("POST /api/auth/reset-password", () => {
  it("400 – rejects missing token", async () => {
    const res = await request(app)
      .post("/api/auth/reset-password")
      .send({ password: "NewPass123" });

    expect(res.status).toBe(400);
  });

  it("400 – rejects password shorter than 6 characters", async () => {
    const res = await request(app)
      .post("/api/auth/reset-password")
      .send({ token: "sometoken", password: "ab" });

    expect(res.status).toBe(400);
  });

  it("400 – rejects an invalid / expired reset token", async () => {
    const fakeToken = crypto.randomBytes(32).toString("hex");
    const res = await request(app)
      .post("/api/auth/reset-password")
      .send({ token: fakeToken, password: "NewPassword123" });

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/expired/i);
  });
});

// ─── POST /api/auth/verify-email ──────────────────────────────────────────
describe("POST /api/auth/verify-email", () => {
  it("400 – rejects a non-hex token", async () => {
    const res = await request(app)
      .post("/api/auth/verify-email")
      .send({ token: "not-hex-at-all!!" });

    expect(res.status).toBe(400);
  });

  it("400 – rejects a token that is not 64 hex chars", async () => {
    const shortToken = "abc123";
    const res = await request(app)
      .post("/api/auth/verify-email")
      .send({ token: shortToken });

    expect(res.status).toBe(400);
  });

  it("400 – rejects a correctly-formatted but unknown token", async () => {
    const unknownToken = crypto.randomBytes(32).toString("hex"); // 64 hex chars
    const res = await request(app)
      .post("/api/auth/verify-email")
      .send({ token: unknownToken });

    expect(res.status).toBe(400);
  });
});

// ─── POST /api/auth/verify-email/code ─────────────────────────────────────
describe("POST /api/auth/verify-email/code", () => {
  it("400 – rejects an invalid email format", async () => {
    const res = await request(app)
      .post("/api/auth/verify-email/code")
      .send({ email: "not-email", code: "123456" });

    expect(res.status).toBe(400);
  });

  it("400 – rejects a code that is not 6 digits", async () => {
    const { email } = await registerAndLogin();
    const res = await request(app)
      .post("/api/auth/verify-email/code")
      .send({ email, code: "12" });

    expect(res.status).toBe(400);
  });

  it("400 – rejects a code that is non-numeric", async () => {
    const { email } = await registerAndLogin();
    const res = await request(app)
      .post("/api/auth/verify-email/code")
      .send({ email, code: "ABCDEF" });

    expect(res.status).toBe(400);
  });

  it("400 – returns error for unknown email+code combination", async () => {
    const res = await request(app)
      .post("/api/auth/verify-email/code")
      .send({ email: "unknown@example.com", code: "123456" });

    expect(res.status).toBe(400);
  });
});
