// @ts-check
const { test, expect } = require("@playwright/test");

/**
 * E2E Tests: Authentication page validation and navigation.
 */

// Generate a unique email for each test run to avoid collisions
const uniqueEmail = () =>
  `e2e-${Date.now()}-${Math.random().toString(36).slice(2)}@test.example.com`;

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, data: {} }),
    })
  );
});

// ─── Login Page ────────────────────────────────────────────────────────────
test.describe("Login Page", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/login");
  });

  test("displays the login form", async ({ page }) => {
    await expect(page.getByText("Welcome back")).toBeVisible();
    await expect(page.getByLabel(/email/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /log in/i })).toBeVisible();
  });

  test("shows validation error for empty email", async ({ page }) => {
    await page.getByRole("button", { name: /log in/i }).click();
    await expect(page.getByText(/valid email/i)).toBeVisible();
  });

  test("shows validation error for empty password", async ({ page }) => {
    await page.getByLabel(/email/i).fill("test@example.com");
    await page.getByRole("button", { name: /log in/i }).click();
    await expect(page.getByText(/enter your password/i)).toBeVisible();
  });

  test("shows error message for incorrect credentials", async ({ page }) => {
    await page.route("**/api/auth/login", (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ success: false, message: "Invalid email or password" }),
      })
    );
    await page.getByLabel(/email/i).fill("nobody@nowhere.com");
    await page.locator("input[type='password'], input[name='password']").first().fill("WrongPass");
    await page.getByRole("button", { name: /log in/i }).click();
    await expect(page.getByText(/invalid|incorrect|failed/i)).toBeVisible();
  });

  test("navigates to register page", async ({ page }) => {
    await page.getByRole("link", { name: /create an account/i }).click();
    await expect(page).toHaveURL(/\/register/);
  });

  test("navigates to forgot password page", async ({ page }) => {
    await page.getByRole("link", { name: /forgot password/i }).click();
    await expect(page).toHaveURL(/\/forgot-password/);
  });
});

// ─── Register Page ─────────────────────────────────────────────────────────
test.describe("Register Page", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/register");
  });

  test("displays the registration form", async ({ page }) => {
    await expect(page.getByText(/create/i).first()).toBeVisible();
    await expect(page.getByLabel("Your name")).toBeVisible();
    await expect(page.getByLabel("Work email")).toBeVisible();
    await expect(page.getByLabel("Phone")).toBeVisible();
  });

  test("shows validation error for missing name", async ({ page }) => {
    await page.getByRole("button", { name: /create account/i }).click();
    await expect(page.getByText(/enter your name/i)).toBeVisible();
  });

  test("shows validation error for invalid email", async ({ page }) => {
    await page.getByLabel("Your name").fill("Test User");
    await page.getByLabel("Work email").fill("invalid-email");
    await page.getByRole("button", { name: /create account/i }).click();
    await expect(page.getByText("Enter a valid email address", { exact: true })).toBeVisible();
  });

  test("shows validation error for password mismatch", async ({ page }) => {
    await page.getByLabel("Your name").fill("Test User");
    await page.getByLabel("Work email").fill(uniqueEmail());
    await page.getByLabel("Phone").fill("+919876543210");

    const passwordInputs = page.locator("input[type='password'], input[name='password']");
    await passwordInputs.nth(0).fill("Password123");
    await passwordInputs.nth(1).fill("Different123");
    await page.getByRole("button", { name: /create account/i }).click();
    await expect(page.getByText(/don't match/i)).toBeVisible();
  });

  test("navigates to login from register page", async ({ page }) => {
    await page.getByRole("link", { name: /log in/i }).click();
    await expect(page).toHaveURL(/\/login/);
  });
});

// ─── Forgot Password Page ──────────────────────────────────────────────────
test.describe("Forgot Password Page", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/forgot-password");
  });

  test("displays the forgot password form", async ({ page }) => {
    await expect(page.getByLabel(/email/i)).toBeVisible();
  });

  test("shows validation for invalid email", async ({ page }) => {
    await page.getByLabel(/email/i).fill("not-email");
    await page.getByRole("button", { name: /send/i }).click();
    await expect(page.getByRole("alert")).toContainText(/valid email/i);
  });
});

// ─── Routing & Navigation ──────────────────────────────────────────────────
test.describe("Routing & navigation guards", () => {
  test("unauthenticated users are redirected from /dashboard to /login", async ({ page }) => {
    // Clear any stored auth
    await page.goto("/login");
    await page.evaluate(() => {
      localStorage.removeItem("token");
      localStorage.removeItem("user");
    });
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);
  });

  test("unauthenticated users are redirected from /admin/dashboard to /admin/login", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.evaluate(() => {
      localStorage.removeItem("token");
      localStorage.removeItem("user");
    });
    await page.goto("/admin/dashboard");
    await expect(page).toHaveURL(/\/admin\/login/);
  });

  test("navigating to an unknown route shows the landing page or 404", async ({ page }) => {
    await page.goto("/this-route-does-not-exist-at-all");
    // The app should handle this gracefully (SPA fallback or 404 component)
    // At minimum, the page should not crash
    await expect(page.locator("body")).not.toBeEmpty();
  });
});

// ─── Landing page ──────────────────────────────────────────────────────────
test.describe("Landing Page", () => {
  test("loads the landing / home page", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle(/.+/);
    await expect(page.locator("body")).not.toBeEmpty();
  });
});
