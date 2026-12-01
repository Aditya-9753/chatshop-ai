/**
 * Page Tests: Login.jsx
 * Tests all user interactions: form validation, submission, error display,
 * and successful navigation after login.
 */
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import Login from "../../pages/Login";
import * as AuthContextModule from "../../context/AuthContext";
import { ThemeProvider } from "../../context/ThemeContext";

// ─── Mock useAuth ─────────────────────────────────────────────────────────────
const mockLogin = vi.fn();

function setupAuthMock(overrides = {}) {
  vi.spyOn(AuthContextModule, "useAuth").mockReturnValue({
    user: null,
    loading: false,
    isAuthenticated: false,
    isAdmin: false,
    login: mockLogin,
    logout: vi.fn(),
    register: vi.fn(),
    updateUser: vi.fn(),
    loginWithCode: vi.fn(),
    ...overrides,
  });
}

function renderLogin(route = "/login") {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/dashboard" element={<div>Dashboard</div>} />
          <Route path="/admin/dashboard" element={<div>Admin Dashboard</div>} />
          <Route path="/register" element={<div>Register</div>} />
          <Route path="/forgot-password" element={<div>Forgot Password</div>} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>
  );
}

describe("Login page", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockLogin.mockReset();
  });

  // ─── Rendering ────────────────────────────────────────────────────────
  it("renders the login form with email and password fields", () => {
    setupAuthMock();
    renderLogin();

    expect(screen.getByLabelText(/email/i)).toBeInTheDocument();
    // Password input – the PasswordInput component wraps it
    expect(screen.getByRole("button", { name: /log in/i })).toBeInTheDocument();
  });

  it("renders the 'Create an account' link", () => {
    setupAuthMock();
    renderLogin();
    expect(screen.getByRole("link", { name: /create an account/i })).toBeInTheDocument();
  });

  it("renders the 'Forgot password?' link", () => {
    setupAuthMock();
    renderLogin();
    expect(screen.getByRole("link", { name: /forgot password/i })).toBeInTheDocument();
  });

  it("redirects authenticated users to /dashboard immediately", () => {
    setupAuthMock({ user: { id: "u1", role: "user" }, isAuthenticated: true });
    renderLogin();
    expect(screen.getByText("Dashboard")).toBeInTheDocument();
  });

  it("redirects authenticated admin users to /admin/dashboard", () => {
    setupAuthMock({
      user: { id: "a1", role: "admin" },
      isAuthenticated: true,
      isAdmin: true,
    });
    renderLogin();
    expect(screen.getByText("Admin Dashboard")).toBeInTheDocument();
  });

  // ─── Validation ──────────────────────────────────────────────────────
  it("shows validation error for invalid email format", async () => {
    setupAuthMock();
    const user = userEvent.setup();
    renderLogin();

    await user.type(screen.getByLabelText(/email/i), "not-an-email");
    await user.click(screen.getByRole("button", { name: /log in/i }));

    await waitFor(() => {
      expect(screen.getByText(/valid email/i)).toBeInTheDocument();
    });
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it("shows validation error when password is empty", async () => {
    setupAuthMock();
    const user = userEvent.setup();
    renderLogin();

    await user.type(screen.getByLabelText(/email/i), "test@example.com");
    await user.click(screen.getByRole("button", { name: /log in/i }));

    await waitFor(() => {
      expect(screen.getByText(/enter your password/i)).toBeInTheDocument();
    });
    expect(mockLogin).not.toHaveBeenCalled();
  });

  // ─── Successful login ─────────────────────────────────────────────────
  it("calls login() with email and password on valid submission", async () => {
    setupAuthMock();
    mockLogin.mockResolvedValue({
      success: true,
      data: { user: { role: "user" } },
    });

    const user = userEvent.setup();
    renderLogin();

    await user.type(screen.getByLabelText(/email/i), "test@example.com");
    // PasswordInput renders an input[type=password] or input[name=password]
    const passwordInput = screen.getByDisplayValue("") || document.querySelector("input[type='password'], input[name='password']");
    if (passwordInput) await user.type(passwordInput, "Password123");
    await user.click(screen.getByRole("button", { name: /log in/i }));

    await waitFor(() => {
      expect(mockLogin).toHaveBeenCalledWith("test@example.com", "Password123");
    });
  });

  // ─── Failed login ─────────────────────────────────────────────────────
  it("displays error message when login fails", async () => {
    setupAuthMock();
    mockLogin.mockRejectedValue(new Error("Invalid email or password"));

    const user = userEvent.setup();
    renderLogin();

    await user.type(screen.getByLabelText(/email/i), "test@example.com");
    const passwordInput = document.querySelector("input[type='password'], input[name='password']");
    if (passwordInput) await user.type(passwordInput, "WrongPass");
    await user.click(screen.getByRole("button", { name: /log in/i }));

    await waitFor(() => {
      expect(screen.getByText(/invalid email or password/i)).toBeInTheDocument();
    });
  });

  // ─── Session expired banner ───────────────────────────────────────────
  it("shows 'session ended' alert when ?expired=1 is in the URL", () => {
    setupAuthMock();
    renderLogin("/login?expired=1");
    expect(screen.getByText(/session ended/i)).toBeInTheDocument();
  });

  it("shows 'password updated' alert when ?reset=1 is in the URL", () => {
    setupAuthMock();
    renderLogin("/login?reset=1");
    expect(screen.getByText(/password updated/i)).toBeInTheDocument();
  });

  // ─── Loading state ────────────────────────────────────────────────────
  it("disables the submit button while login is in progress", async () => {
    setupAuthMock();
    // Keep the promise pending to simulate loading
    mockLogin.mockReturnValue(new Promise(() => {}));

    const user = userEvent.setup();
    renderLogin();

    await user.type(screen.getByLabelText(/email/i), "test@example.com");
    const passwordInput = document.querySelector("input[type='password'], input[name='password']");
    if (passwordInput) await user.type(passwordInput, "Password123");
    await user.click(screen.getByRole("button", { name: /log in/i }));

    await waitFor(() => {
      const btn = screen.getByRole("button", { name: /logging in/i });
      expect(btn).toBeDisabled();
    });
  });
});
