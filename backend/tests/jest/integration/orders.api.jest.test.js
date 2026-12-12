/**
 * Integration Tests: Orders API (/api/orders/*)
 */
process.env.JWT_SECRET = "jest-test-secret-key-for-testing-only";
process.env.NODE_ENV = "test";
process.env.EMAIL_USER = "";
process.env.FRONTEND_URL = "http://localhost:5174";
process.env.RUN_BACKGROUND_WORKERS = "false";

const request = require("supertest");
const mongoose = require("mongoose");
const { setupDB, teardownDB, clearDB } = require("../testDb");

let app;

beforeAll(async () => {
  await setupDB("orders_api_tests");
  app = require("../../../src/app");
  await mongoose.connection.asPromise();
});

afterAll(() => teardownDB());
beforeEach(() => clearDB());

// ─── Shared helpers ────────────────────────────────────────────────────────
async function registerUser(overrides = {}) {
  const data = {
    name: "Shop Owner",
    email: `order-owner-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`,
    password: "Password123",
    phone: "+919999900001",
    ...overrides,
  };
  const res = await request(app).post("/api/auth/register").send(data);
  if (res.status !== 201) throw new Error(`Register failed: ${JSON.stringify(res.body)}`);
  return { token: res.body.data.token, user: res.body.data.user };
}

function authHeader(token) {
  return { Authorization: `Bearer ${token}` };
}

async function createCustomer(app, token) {
  const Customer = require("../../../src/models/Customer.model");
  const User = require("../../../src/models/User.model");
  const user = await User.findOne({ email: { $regex: "order-owner" } });
  // We'll directly create a customer via the model for test setup
  const decoded = require("jsonwebtoken").verify(token, process.env.JWT_SECRET);
  const customer = await Customer.create({
    userId: decoded.id,
    name: "Test Customer",
    phone: "+919876500001",
    platform: "whatsapp",
    platformId: `wa_${Date.now()}`,
  });
  return customer;
}

function validOrder(customerId) {
  return {
    customerId: customerId.toString(),
    platform: "whatsapp",
    items: [
      {
        productId: new mongoose.Types.ObjectId().toString(),
        name: "Widget",
        quantity: 2,
        price: 100,
        total: 200,
      },
    ],
    subtotal: 200,
    total: 236,
    tax: 36,
    status: "pending",
    paymentStatus: "pending",
    paymentMethod: "cod",
  };
}

// ─── GET /api/orders ───────────────────────────────────────────────────────
describe("GET /api/orders", () => {
  it("401 – rejects unauthenticated request", async () => {
    const res = await request(app).get("/api/orders");
    expect(res.status).toBe(401);
  });

  it("200 – returns empty list for a new user", async () => {
    const { token } = await registerUser();
    const res = await request(app).get("/api/orders").set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.pagination).toBeDefined();
  });
});

// ─── GET /api/orders/stats ─────────────────────────────────────────────────
describe("GET /api/orders/stats", () => {
  it("401 – rejects unauthenticated request", async () => {
    const res = await request(app).get("/api/orders/stats");
    expect(res.status).toBe(401);
  });

  it("200 – returns stats for authenticated user", async () => {
    const { token } = await registerUser();
    const res = await request(app)
      .get("/api/orders/stats")
      .set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });
});

// ─── POST /api/orders ──────────────────────────────────────────────────────
describe("POST /api/orders", () => {
  it("401 – rejects unauthenticated request", async () => {
    const res = await request(app).post("/api/orders").send({});
    expect(res.status).toBe(401);
  });

  it("201 – creates an order successfully", async () => {
    const { token } = await registerUser();
    const customer = await createCustomer(app, token);
    const orderData = validOrder(customer._id);

    const res = await request(app)
      .post("/api/orders")
      .set(authHeader(token))
      .send(orderData);

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data._id).toBeDefined();
    expect(res.body.data.orderNumber).toMatch(/^ORD-/);
    expect(res.body.data.status).toBe("pending");
  });

  it("400 – rejects order without items", async () => {
    const { token } = await registerUser();
    const customer = await createCustomer(app, token);
    const orderData = { ...validOrder(customer._id), items: [] };

    const res = await request(app)
      .post("/api/orders")
      .set(authHeader(token))
      .send(orderData);

    expect(res.status).toBe(400);
  });

  it("400 – rejects order without a customerId", async () => {
    const { token } = await registerUser();
    const { customerId, ...rest } = validOrder(new mongoose.Types.ObjectId());

    const res = await request(app)
      .post("/api/orders")
      .set(authHeader(token))
      .send(rest);

    expect(res.status).toBe(400);
  });
});

// ─── GET /api/orders/:id ───────────────────────────────────────────────────
describe("GET /api/orders/:id", () => {
  it("401 – rejects unauthenticated request", async () => {
    const res = await request(app).get("/api/orders/507f1f77bcf86cd799439011");
    expect(res.status).toBe(401);
  });

  it("200 – returns an existing order", async () => {
    const { token } = await registerUser();
    const customer = await createCustomer(app, token);
    const created = await request(app)
      .post("/api/orders")
      .set(authHeader(token))
      .send(validOrder(customer._id));
    expect(created.status).toBe(201);

    const orderId = created.body.data._id;
    const res = await request(app)
      .get(`/api/orders/${orderId}`)
      .set(authHeader(token));

    expect(res.status).toBe(200);
    expect(res.body.data._id).toBe(orderId);
  });

  it("404 – returns 404 for a non-existent order", async () => {
    const { token } = await registerUser();
    const res = await request(app)
      .get("/api/orders/507f1f77bcf86cd799439011")
      .set(authHeader(token));

    expect(res.status).toBe(404);
  });

  it("404 – cannot access another user's order", async () => {
    const { token: t1 } = await registerUser();
    const { token: t2 } = await registerUser();
    const customer = await createCustomer(app, t1);

    const created = await request(app)
      .post("/api/orders")
      .set(authHeader(t1))
      .send(validOrder(customer._id));
    expect(created.status).toBe(201);

    const orderId = created.body.data._id;
    const res = await request(app)
      .get(`/api/orders/${orderId}`)
      .set(authHeader(t2));

    expect(res.status).toBe(404);
  });
});

// ─── PUT /api/orders/:id/status ────────────────────────────────────────────
describe("PUT /api/orders/:id/status", () => {
  it("401 – rejects unauthenticated request", async () => {
    const res = await request(app)
      .put("/api/orders/507f1f77bcf86cd799439011/status")
      .send({ status: "confirmed" });
    expect(res.status).toBe(401);
  });

  it("200 – updates the order status", async () => {
    const { token } = await registerUser();
    const customer = await createCustomer(app, token);
    const created = await request(app)
      .post("/api/orders")
      .set(authHeader(token))
      .send(validOrder(customer._id));
    expect(created.status).toBe(201);

    const orderId = created.body.data._id;
    const res = await request(app)
      .put(`/api/orders/${orderId}/status`)
      .set(authHeader(token))
      .send({ status: "confirmed" });

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe("confirmed");
  });
});

// ─── DELETE /api/orders/:id ────────────────────────────────────────────────
describe("DELETE /api/orders/:id", () => {
  it("401 – rejects unauthenticated request", async () => {
    const res = await request(app).delete("/api/orders/507f1f77bcf86cd799439011");
    expect(res.status).toBe(401);
  });

  it("200 – deletes an existing order", async () => {
    const { token } = await registerUser();
    const customer = await createCustomer(app, token);
    const created = await request(app)
      .post("/api/orders")
      .set(authHeader(token))
      .send(validOrder(customer._id));
    expect(created.status).toBe(201);

    const orderId = created.body.data._id;
    const res = await request(app)
      .delete(`/api/orders/${orderId}`)
      .set(authHeader(token));

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    // Verify deleted
    const getRes = await request(app)
      .get(`/api/orders/${orderId}`)
      .set(authHeader(token));
    expect(getRes.status).toBe(404);
  });

  it("404 – returns 404 for a non-existent order", async () => {
    const { token } = await registerUser();
    const res = await request(app)
      .delete("/api/orders/507f1f77bcf86cd799439011")
      .set(authHeader(token));
    expect(res.status).toBe(404);
  });
});
