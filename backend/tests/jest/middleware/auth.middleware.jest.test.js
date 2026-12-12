/**
 * Middleware Tests: auth.middleware.js
 * Tests protect, authorizeAdmin, ownerOnly, checkSubscription.
 */
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { setupDB, teardownDB, clearDB } = require("../testDb");

// Set env before the app/middleware loads
process.env.JWT_SECRET = "jest-test-secret-key-for-testing-only";
process.env.NODE_ENV = "test";

const {
  protect,
  authorizeAdmin,
  ownerOnly,
  checkSubscription,
} = require("../../../src/middleware/auth.middleware");
const User = require("../../../src/models/User.model");
const bcrypt = require("bcryptjs");

// ─── Mock next / res helpers ───────────────────────────────────────────────
function mockNext() {
  return jest.fn();
}

function mockRes() {
  const r = { _status: 200, _body: null };
  r.status = jest.fn().mockImplementation((s) => { r._status = s; return r; });
  r.json = jest.fn().mockImplementation((b) => { r._body = b; return r; });
  return r;
}

// ─── Setup ────────────────────────────────────────────────────────────────
beforeAll(() => setupDB("middleware_auth_tests"));
afterAll(() => teardownDB());
beforeEach(() => clearDB());

// Helper: create a user and return a signed JWT for them
async function createUserWithToken(overrides = {}) {
  const hashed = await bcrypt.hash("Password123", 10);
  const user = await User.create({
    name: "Test User",
    email: `u${Date.now()}@example.com`,
    password: hashed,
    phone: "+919999999999",
    role: "user",
    isVerified: true,
    emailVerifiedAt: new Date(),
    subscription: { plan: "premium", status: "active" },
    ...overrides,
  });

  const token = jwt.sign(
    {
      id: user._id,
      ...(user.role === "staff" && { staffAuthVersion: user.staffAuthVersion || 0 }),
    },
    process.env.JWT_SECRET,
    {
      expiresIn: "1h",
    }
  );

  return { user, token };
}

// ─── protect middleware ────────────────────────────────────────────────────
describe("protect middleware", () => {
  it("returns 401 when no Authorization header is present", async () => {
    const req = { headers: {}, originalUrl: "/api/products" };
    const res = mockRes();
    const next = mockNext();

    await protect(req, res, next);

    expect(res._status).toBe(401);
    expect(res._body.success).toBe(false);
    expect(next).not.toHaveBeenCalled();
  });

  it("returns 401 for a malformed / invalid token", async () => {
    const req = {
      headers: { authorization: "Bearer not-a-valid-token" },
      originalUrl: "/api/products",
    };
    const res = mockRes();
    const next = mockNext();

    await protect(req, res, next);

    expect(res._status).toBe(401);
    expect(res._body.message).toMatch(/invalid token/i);
  });

  it("returns 401 for an expired token", async () => {
    const expiredToken = jwt.sign(
      { id: new mongoose.Types.ObjectId() },
      process.env.JWT_SECRET,
      { expiresIn: "-1s" }
    );
    const req = {
      headers: { authorization: `Bearer ${expiredToken}` },
      originalUrl: "/api/products",
    };
    const res = mockRes();
    const next = mockNext();

    await protect(req, res, next);

    expect(res._status).toBe(401);
  });

  it("returns 401 when the user ID in the token does not exist in DB", async () => {
    const ghostId = new mongoose.Types.ObjectId();
    const token = jwt.sign({ id: ghostId }, process.env.JWT_SECRET, {
      expiresIn: "1h",
    });
    const req = {
      headers: { authorization: `Bearer ${token}` },
      originalUrl: "/api/products",
    };
    const res = mockRes();
    const next = mockNext();

    await protect(req, res, next);

    expect(res._status).toBe(401);
    expect(res._body.message).toMatch(/user not found/i);
  });

  it("returns 401 when password was changed after token was issued", async () => {
    const { user, token } = await createUserWithToken();

    // Simulate password change AFTER the token was issued
    await User.updateOne(
      { _id: user._id },
      { passwordChangedAt: new Date(Date.now() + 2000) }
    );

    const req = {
      headers: { authorization: `Bearer ${token}` },
      originalUrl: "/api/products",
    };
    const res = mockRes();
    const next = mockNext();

    await protect(req, res, next);

    expect(res._status).toBe(401);
    expect(res._body.message).toMatch(/password was changed/i);
  });

  it("calls next() and attaches req.user for a valid token", async () => {
    const { user, token } = await createUserWithToken();

    const req = {
      headers: { authorization: `Bearer ${token}` },
      originalUrl: "/api/products",
    };
    const res = mockRes();
    const next = mockNext();

    await protect(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(req.user).toBeDefined();
    expect(req.user._id.toString()).toBe(user._id.toString());
    expect(req.user.password).toBeUndefined(); // select: false
  });

  it("returns 403 for a staff account hitting a non-staff path", async () => {
    const { token } = await createUserWithToken({ role: "staff" });
    const req = {
      headers: { authorization: `Bearer ${token}` },
      originalUrl: "/api/products",
    };
    const res = mockRes();
    const next = mockNext();

    await protect(req, res, next);

    expect(res._status).toBe(403);
    expect(res._body.message).toMatch(/staff accounts/i);
  });

  it("allows a staff account to reach /api/emi", async () => {
    const { token } = await createUserWithToken({ role: "staff" });
    const req = {
      headers: { authorization: `Bearer ${token}` },
      originalUrl: "/api/emi/invoices",
    };
    const res = mockRes();
    const next = mockNext();

    await protect(req, res, next);

    expect(next).toHaveBeenCalled();
  });

  it("rejects a 2FA challenge token (purpose claim)", async () => {
    const { user } = await createUserWithToken();
    const challengeToken = jwt.sign(
      { id: user._id, purpose: "2fa" },
      process.env.JWT_SECRET,
      { expiresIn: "5m" }
    );
    const req = {
      headers: { authorization: `Bearer ${challengeToken}` },
      originalUrl: "/api/products",
    };
    const res = mockRes();
    const next = mockNext();

    await protect(req, res, next);

    expect(res._status).toBe(401);
  });
});

// ─── authorizeAdmin ────────────────────────────────────────────────────────
describe("authorizeAdmin middleware", () => {
  it("calls next() when user has admin role", () => {
    const req = { user: { role: "admin" } };
    const res = mockRes();
    const next = mockNext();

    authorizeAdmin(req, res, next);

    expect(next).toHaveBeenCalled();
  });

  it("returns 403 when user has non-admin role", () => {
    const req = { user: { role: "user" } };
    const res = mockRes();
    const next = mockNext();

    authorizeAdmin(req, res, next);

    expect(res._status).toBe(403);
    expect(res._body.message).toMatch(/admin privileges/i);
  });

  it("returns 403 when req.user is not set", () => {
    const req = {};
    const res = mockRes();
    const next = mockNext();

    authorizeAdmin(req, res, next);

    expect(res._status).toBe(403);
  });
});

// ─── ownerOnly ─────────────────────────────────────────────────────────────
describe("ownerOnly middleware", () => {
  it("calls next() when req.actingAdmin is not set", () => {
    const req = {};
    const res = mockRes();
    const next = mockNext();

    ownerOnly(req, res, next);

    expect(next).toHaveBeenCalled();
  });

  it("returns 403 when req.actingAdmin is set (super admin acting as shop)", () => {
    const req = { actingAdmin: new mongoose.Types.ObjectId() };
    const res = mockRes();
    const next = mockNext();

    ownerOnly(req, res, next);

    expect(res._status).toBe(403);
    expect(res._body.message).toMatch(/shop owner/i);
  });
});

// ─── checkSubscription ─────────────────────────────────────────────────────
describe("checkSubscription middleware", () => {
  it("calls next() for admin users (no subscription check)", () => {
    const req = { user: { role: "admin" } };
    const res = mockRes();
    const next = mockNext();

    checkSubscription(req, res, next);

    expect(next).toHaveBeenCalled();
  });

  it("calls next() for users with active subscription", () => {
    const req = { user: { role: "user", subscription: { status: "active" } } };
    const res = mockRes();
    const next = mockNext();

    checkSubscription(req, res, next);

    expect(next).toHaveBeenCalled();
  });

  it("returns 403 when subscription is inactive", () => {
    const req = { user: { role: "user", subscription: { status: "inactive" } } };
    const res = mockRes();
    const next = mockNext();

    checkSubscription(req, res, next);

    expect(res._status).toBe(403);
    expect(res._body.message).toMatch(/subscription/i);
  });

  it("returns 403 when subscription is not set", () => {
    const req = { user: { role: "user" } };
    const res = mockRes();
    const next = mockNext();

    checkSubscription(req, res, next);

    expect(res._status).toBe(403);
  });
});
