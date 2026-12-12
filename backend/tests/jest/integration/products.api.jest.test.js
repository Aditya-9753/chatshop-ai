/**
 * Integration Tests: Products API (/api/products/*)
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
  await setupDB("products_api_tests");
  app = require("../../../src/app");
  await mongoose.connection.asPromise();
});

afterAll(() => teardownDB());
beforeEach(() => clearDB());

// ─── Shared helpers ────────────────────────────────────────────────────────
async function registerUser(overrides = {}) {
  const data = {
    name: "Shop Owner",
    email: `owner-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`,
    password: "Password123",
    phone: "+919999900000",
    ...overrides,
  };
  const res = await request(app).post("/api/auth/register").send(data);
  if (res.status !== 201) throw new Error(`Register failed: ${JSON.stringify(res.body)}`);
  return { token: res.body.data.token, user: res.body.data.user };
}

function authHeader(token) {
  return { Authorization: `Bearer ${token}` };
}

const validProduct = () => ({
  name: "Test Widget",
  description: "A widget for testing",
  price: 299.99,
  stock: 50,
  category: "Electronics",
  sku: "WIDGET-001",
});

// ─── GET /api/products ─────────────────────────────────────────────────────
describe("GET /api/products", () => {
  it("401 – rejects unauthenticated request", async () => {
    const res = await request(app).get("/api/products");
    expect(res.status).toBe(401);
  });

  it("200 – returns empty list for a new user", async () => {
    const { token } = await registerUser();
    const res = await request(app)
      .get("/api/products")
      .set(authHeader(token));

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data.length).toBe(0);
    expect(res.body.pagination).toBeDefined();
  });

  it("200 – returns only the authenticated user's products", async () => {
    const { token: t1 } = await registerUser();
    const { token: t2 } = await registerUser();

    // User 1 creates a product
    await request(app)
      .post("/api/products")
      .set(authHeader(t1))
      .send(validProduct());

    // User 2 should see zero products
    const res = await request(app)
      .get("/api/products")
      .set(authHeader(t2));

    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(0);
  });

  it("200 – lists all products for the authenticated user", async () => {
    const { token } = await registerUser();

    await request(app).post("/api/products").set(authHeader(token)).send(validProduct());
    await request(app).post("/api/products").set(authHeader(token)).send({ ...validProduct(), name: "Widget B", sku: "WIDGET-002" });

    const res = await request(app).get("/api/products").set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(2);
  });
});

// ─── POST /api/products ────────────────────────────────────────────────────
describe("POST /api/products", () => {
  it("401 – rejects unauthenticated request", async () => {
    const res = await request(app).post("/api/products").send(validProduct());
    expect(res.status).toBe(401);
  });

  it("201 – creates a product with valid data", async () => {
    const { token } = await registerUser();
    const res = await request(app)
      .post("/api/products")
      .set(authHeader(token))
      .send(validProduct());

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.name).toBe("Test Widget");
    expect(res.body.data.price).toBe(299.99);
    expect(res.body.data._id).toBeDefined();
  });

  it("400 – rejects product without a name", async () => {
    const { token } = await registerUser();
    const { name, ...rest } = validProduct();
    const res = await request(app)
      .post("/api/products")
      .set(authHeader(token))
      .send(rest);

    expect(res.status).toBe(400);
  });

  it("400 – rejects product without a price", async () => {
    const { token } = await registerUser();
    const { price, ...rest } = validProduct();
    const res = await request(app)
      .post("/api/products")
      .set(authHeader(token))
      .send(rest);

    expect(res.status).toBe(400);
  });

  it("201 – stores the userId scoped to the authenticated user", async () => {
    const { token, user } = await registerUser();
    const res = await request(app)
      .post("/api/products")
      .set(authHeader(token))
      .send(validProduct());

    expect(res.status).toBe(201);
    // The product's userId should match the creating user
    expect(res.body.data.userId.toString()).toBe(user.id.toString());
  });
});

// ─── GET /api/products/:id ─────────────────────────────────────────────────
describe("GET /api/products/:id", () => {
  it("401 – rejects unauthenticated request", async () => {
    const res = await request(app).get("/api/products/507f1f77bcf86cd799439011");
    expect(res.status).toBe(401);
  });

  it("200 – returns a product by its ID", async () => {
    const { token } = await registerUser();
    const created = await request(app)
      .post("/api/products")
      .set(authHeader(token))
      .send(validProduct());

    const productId = created.body.data._id;
    const res = await request(app)
      .get(`/api/products/${productId}`)
      .set(authHeader(token));

    expect(res.status).toBe(200);
    expect(res.body.data._id).toBe(productId);
    expect(res.body.data.name).toBe("Test Widget");
  });

  it("404 – returns 404 for a valid ID belonging to another user", async () => {
    const { token: t1 } = await registerUser();
    const { token: t2 } = await registerUser();

    const created = await request(app)
      .post("/api/products")
      .set(authHeader(t1))
      .send(validProduct());

    const productId = created.body.data._id;
    const res = await request(app)
      .get(`/api/products/${productId}`)
      .set(authHeader(t2));

    expect(res.status).toBe(404);
  });

  it("404 – returns 404 for a non-existent product ID", async () => {
    const { token } = await registerUser();
    const res = await request(app)
      .get("/api/products/507f1f77bcf86cd799439011")
      .set(authHeader(token));

    expect(res.status).toBe(404);
  });
});

// ─── PUT /api/products/:id ─────────────────────────────────────────────────
describe("PUT /api/products/:id", () => {
  it("401 – rejects unauthenticated request", async () => {
    const res = await request(app)
      .put("/api/products/507f1f77bcf86cd799439011")
      .send({ name: "Updated" });

    expect(res.status).toBe(401);
  });

  it("200 – updates a product successfully", async () => {
    const { token } = await registerUser();
    const created = await request(app)
      .post("/api/products")
      .set(authHeader(token))
      .send(validProduct());

    const productId = created.body.data._id;
    const res = await request(app)
      .put(`/api/products/${productId}`)
      .set(authHeader(token))
      .send({ name: "Updated Widget", price: 399 });

    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe("Updated Widget");
    expect(res.body.data.price).toBe(399);
  });

  it("400 – cannot update another user's product", async () => {
    const { token: t1 } = await registerUser();
    const { token: t2 } = await registerUser();

    const created = await request(app)
      .post("/api/products")
      .set(authHeader(t1))
      .send(validProduct());

    const productId = created.body.data._id;
    const res = await request(app)
      .put(`/api/products/${productId}`)
      .set(authHeader(t2))
      .send({ name: "Hacked" });

    expect([400, 404]).toContain(res.status);
  });
});

// ─── DELETE /api/products/:id ──────────────────────────────────────────────
describe("DELETE /api/products/:id", () => {
  it("401 – rejects unauthenticated request", async () => {
    const res = await request(app).delete("/api/products/507f1f77bcf86cd799439011");
    expect(res.status).toBe(401);
  });

  it("200 – deletes a product successfully", async () => {
    const { token } = await registerUser();
    const created = await request(app)
      .post("/api/products")
      .set(authHeader(token))
      .send(validProduct());

    const productId = created.body.data._id;
    const res = await request(app)
      .delete(`/api/products/${productId}`)
      .set(authHeader(token));

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    // Verify the product is gone
    const getRes = await request(app)
      .get(`/api/products/${productId}`)
      .set(authHeader(token));
    expect(getRes.status).toBe(404);
  });

  it("404 – returns 404 when deleting a non-existent product", async () => {
    const { token } = await registerUser();
    const res = await request(app)
      .delete("/api/products/507f1f77bcf86cd799439011")
      .set(authHeader(token));

    expect(res.status).toBe(404);
  });

  it("404 – cannot delete another user's product", async () => {
    const { token: t1 } = await registerUser();
    const { token: t2 } = await registerUser();

    const created = await request(app)
      .post("/api/products")
      .set(authHeader(t1))
      .send(validProduct());

    const productId = created.body.data._id;
    const res = await request(app)
      .delete(`/api/products/${productId}`)
      .set(authHeader(t2));

    expect(res.status).toBe(404);
  });
});
