/**
 * MSW (Mock Service Worker) handler definitions.
 * These mock the backend REST API so frontend tests run in isolation.
 */
import { http, HttpResponse } from "msw";

const API_BASE = "http://localhost:5000/api";

// ─── Mock Data ───────────────────────────────────────────────────────────────
const mockUser = {
  id: "user123",
  name: "Test User",
  email: "test@example.com",
  role: "user",
  isVerified: true,
  subscription: { status: "active", plan: "premium", trial: false },
};

const mockProduct = {
  _id: "prod123",
  name: "Test Widget",
  description: "A widget for testing",
  price: 299.99,
  stock: 50,
  category: "Electronics",
  isActive: true,
  userId: "user123",
  images: [],
};

const mockOrder = {
  _id: "order123",
  orderNumber: "ORD-1234567890-123",
  status: "pending",
  total: 299.99,
  items: [{ name: "Test Widget", quantity: 1, price: 299.99 }],
  userId: "user123",
};

// ─── Handlers ────────────────────────────────────────────────────────────────
export const handlers = [
  // Auth
  http.post(`${API_BASE}/auth/login`, async ({ request }) => {
    const body = await request.json();
    if (body.email === "test@example.com" && body.password === "Password123") {
      return HttpResponse.json({
        success: true,
        message: "Login successful",
        data: { token: "mock-jwt-token", user: mockUser },
      });
    }
    return HttpResponse.json(
      { success: false, message: "Invalid email or password" },
      { status: 401 }
    );
  }),

  http.post(`${API_BASE}/auth/register`, async ({ request }) => {
    const body = await request.json();
    if (!body.email || !body.password || !body.name || !body.phone) {
      return HttpResponse.json(
        { success: false, message: "All fields required" },
        { status: 400 }
      );
    }
    return HttpResponse.json(
      {
        success: true,
        message: "Registration successful! Please verify your email.",
        data: {
          token: "mock-jwt-token",
          user: { ...mockUser, email: body.email, name: body.name },
        },
      },
      { status: 201 }
    );
  }),

  http.post(`${API_BASE}/auth/forgot-password`, () =>
    HttpResponse.json({
      success: true,
      message: "If an account exists for that email, we've sent a link to reset the password.",
    })
  ),

  http.post(`${API_BASE}/auth/reset-password`, async ({ request }) => {
    const body = await request.json();
    if (body.token === "valid-reset-token") {
      return HttpResponse.json({
        success: true,
        message: "Password reset. You can now log in with your new password.",
      });
    }
    return HttpResponse.json(
      { success: false, message: "This reset link has expired or was already used" },
      { status: 400 }
    );
  }),

  // Products
  http.get(`${API_BASE}/products`, () =>
    HttpResponse.json({
      success: true,
      message: "Success",
      data: [mockProduct],
      pagination: { currentPage: 1, totalPages: 1, total: 1, limit: 20 },
    })
  ),

  http.post(`${API_BASE}/products`, async ({ request }) => {
    const body = await request.json();
    return HttpResponse.json(
      {
        success: true,
        message: "Product created successfully",
        data: { ...mockProduct, ...body, _id: "new-prod-id" },
      },
      { status: 201 }
    );
  }),

  http.get(`${API_BASE}/products/:id`, ({ params }) => {
    if (params.id === "prod123") {
      return HttpResponse.json({ success: true, data: mockProduct });
    }
    return HttpResponse.json({ success: false, message: "Product not found" }, { status: 404 });
  }),

  http.put(`${API_BASE}/products/:id`, async ({ params, request }) => {
    const body = await request.json();
    return HttpResponse.json({
      success: true,
      message: "Product updated successfully",
      data: { ...mockProduct, ...body },
    });
  }),

  http.delete(`${API_BASE}/products/:id`, () =>
    HttpResponse.json({ success: true, message: "Product deleted successfully" })
  ),

  // Orders
  http.get(`${API_BASE}/orders`, () =>
    HttpResponse.json({
      success: true,
      data: [mockOrder],
      pagination: { currentPage: 1, totalPages: 1, total: 1, limit: 20 },
    })
  ),

  http.post(`${API_BASE}/orders`, async ({ request }) => {
    const body = await request.json();
    return HttpResponse.json(
      { success: true, message: "Order created successfully", data: { ...mockOrder, ...body } },
      { status: 201 }
    );
  }),

  http.get(`${API_BASE}/orders/stats`, () =>
    HttpResponse.json({
      success: true,
      data: { total: 1, pending: 1, confirmed: 0, delivered: 0 },
    })
  ),

  // Users (profile)
  http.get(`${API_BASE}/users/profile`, () =>
    HttpResponse.json({ success: true, data: mockUser })
  ),

  // Settings (public)
  http.get(`${API_BASE}/settings/public`, () =>
    HttpResponse.json({
      success: true,
      data: { platformName: "ChatShop AI", supportEmail: "support@chatshopai.com" },
    })
  ),
];
