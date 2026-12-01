// @ts-check
const { test, expect } = require("@playwright/test");

/**
 * E2E Tests: Product Management Workflow
 * Exercises the authenticated product UI against a deterministic API mock.
 */

function formField(body, field) {
  const match = body.match(new RegExp(`name="${field}"\\r\\n\\r\\n([^\\r]*)`));
  return match?.[1] ?? "";
}

async function mockProductApi(page, initialProducts = []) {
  const products = initialProducts.map((product) => ({ ...product }));
  let nextId = 1;

  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-test-token");
    localStorage.setItem(
      "user",
      JSON.stringify({
        id: "playwright-test-user",
        name: "Playwright Shop",
        email: "playwright@example.test",
        role: "user",
        subscription: { status: "active", plan: "premium" },
      })
    );
  });

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const method = request.method();

    if (pathname.endsWith("/products") && method === "GET") {
      return route.fulfill({
        json: {
          success: true,
          data: products,
          pagination: { currentPage: 1, totalPages: 1, total: products.length, limit: 1000 },
        },
      });
    }

    if (pathname.endsWith("/products") && method === "POST") {
      const body = request.postData() || "";
      const product = {
        _id: `playwright-product-${nextId++}`,
        name: formField(body, "name"),
        price: Number(formField(body, "price")),
        stock: Number(formField(body, "stock")),
        category: formField(body, "category"),
        sku: formField(body, "sku"),
        isActive: formField(body, "isActive") !== "false",
        images: [],
      };
      products.unshift(product);
      return route.fulfill({ status: 201, json: { success: true, data: product } });
    }

    const productPath = pathname.match(/\/api\/products\/([^/]+)$/);
    if (productPath && method === "PUT") {
      const product = products.find((item) => item._id === productPath[1]);
      if (!product) {
        return route.fulfill({ status: 404, json: { success: false, message: "Product not found" } });
      }
      const body = request.postData() || "";
      Object.assign(product, {
        name: formField(body, "name"),
        price: Number(formField(body, "price")),
        stock: Number(formField(body, "stock")),
        category: formField(body, "category"),
        sku: formField(body, "sku"),
        isActive: formField(body, "isActive") !== "false",
      });
      return route.fulfill({ json: { success: true, data: product } });
    }

    if (productPath && method === "DELETE") {
      const index = products.findIndex((item) => item._id === productPath[1]);
      if (index === -1) {
        return route.fulfill({ status: 404, json: { success: false, message: "Product not found" } });
      }
      products.splice(index, 1);
      return route.fulfill({ json: { success: true, data: null } });
    }

    const data = method === "GET" ? [] : {};
    return route.fulfill({ json: { success: true, data } });
  });
}

test.describe("Product Management", () => {
  test("navigates to Products page from the sidebar", async ({ page }) => {
    await mockProductApi(page);
    await page.goto("/dashboard/products");
    await page.getByRole("link", { name: /^customers$/i }).click();
    await expect(page).toHaveURL(/\/dashboard\/customers/);
    await page.getByRole("link", { name: /^products$/i }).click();
    await expect(page).toHaveURL(/\/dashboard\/products/);
    await expect(page.getByRole("heading", { name: "Products", exact: true })).toBeVisible();
  });

  test("creates a new product via the UI", async ({ page }) => {
    await mockProductApi(page);
    const productName = `E2E Widget ${Date.now()}`;
    await page.goto("/dashboard/products");
    await page.getByRole("button", { name: "Add product" }).first().click();

    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(productName);
    await dialog.getByLabel(/^Price/).fill("199.99");
    await dialog.getByRole("spinbutton", { name: "Stock" }).fill("25");
    await dialog.getByRole("button", { name: "Add product" }).click();

    await expect(page.getByText(productName, { exact: true })).toBeVisible();
    await expect(page.getByText("₹200")).toBeVisible();
  });

  test("edits and deletes a product", async ({ page }) => {
    const product = {
      _id: "playwright-product-0",
      name: "Existing Widget",
      price: 99,
      stock: 5,
      category: "Tools",
      sku: "WIDGET-1",
      isActive: true,
      images: [],
    };
    await mockProductApi(page, [product]);
    await page.goto("/dashboard/products");

    await page.getByRole("button", { name: "Edit Existing Widget" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill("Updated Widget");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Updated Widget", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Actions for Updated Widget" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await page.getByRole("button", { name: "Delete product" }).click();
    await expect(page.getByText("Updated Widget", { exact: true })).toHaveCount(0);
  });
});

// ─── Core navigation (no auth required) ──────────────────────────────────
test.describe("Core page structure", () => {
  test("login page has correct meta title", async ({ page }) => {
    await page.route("**/api/**", (route) =>
      route.fulfill({ json: { success: true, data: { platformName: "ChatShop AI" } } })
    );
    await page.goto("/login");
    await expect(page).toHaveTitle(/.+/);
  });

  test("register page renders form elements", async ({ page }) => {
    await page.route("**/api/**", (route) =>
      route.fulfill({ json: { success: true, data: { platformName: "ChatShop AI" } } })
    );
    await page.goto("/register");
    const form = page.locator("form");
    await expect(form).toBeVisible();
  });

  test("forgot-password page renders email field", async ({ page }) => {
    await page.route("**/api/**", (route) =>
      route.fulfill({ json: { success: true, data: { platformName: "ChatShop AI" } } })
    );
    await page.goto("/forgot-password");
    await expect(page.getByLabel(/email/i)).toBeVisible();
  });
});
