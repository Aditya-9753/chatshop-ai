/**
 * Page Tests: Register.jsx
 * Tests form validation, submission flow, error handling.
 */
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import Register from "../../pages/Register";
import * as AuthContextModule from "../../context/AuthContext";
import { ThemeProvider } from "../../context/ThemeContext";

// Mock Toast
vi.mock("../../components/Toast", () => ({
  useToast: () => vi.fn(),
}));

const mockRegister = vi.fn();
const mockLogin = vi.fn();

function setupAuthMock(overrides = {}) {
  vi.spyOn(AuthContextModule, "useAuth").mockReturnValue({
    user: null,
    loading: false,
    isAuthenticated: false,
    isAdmin: false,
    login: mockLogin,
    register: mockRegister,
    logout: vi.fn(),
    updateUser: vi.fn(),
    loginWithCode: vi.fn(),
    ...overrides,
  });
}

function renderRegister() {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={["/register"]}>
        <Routes>
          <Route path="/register" element={<Register />} />
          <Route path="/dashboard" element={<div>Dashboard</div>} />
          <Route path="/login" element={<div>Login</div>} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>
  );
}

describe("Register page", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockRegister.mockReset();
    mockLogin.mockReset();
  });

  it("renders all required form fields", () => {
    setupAuthMock();
    renderRegister();

    expect(screen.getByLabelText(/^your name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/phone/i)).toBeInTheDocument();
  });

  it("renders a submit button", () => {
    setupAuthMock();
    renderRegister();
    expect(screen.getByRole("button", { name: /create account/i })).toBeInTheDocument();
  });

  it("redirects authenticated users to dashboard", () => {
    setupAuthMock({ isAuthenticated: true, user: { id: "u1", role: "user" } });
    renderRegister();
    expect(screen.getByText("Dashboard")).toBeInTheDocument();
  });

  it("shows validation error when name is empty", async () => {
    setupAuthMock();
    const user = userEvent.setup();
    renderRegister();

    await user.click(screen.getByRole("button", { name: /create account/i }));

    await waitFor(() => {
      expect(screen.getByText(/enter your name/i)).toBeInTheDocument();
    });
    expect(mockRegister).not.toHaveBeenCalled();
  });

  it("shows validation error for invalid email", async () => {
    setupAuthMock();
    const user = userEvent.setup();
    renderRegister();

    const nameInput = screen.getByLabelText(/^your name/i);
    await user.type(nameInput, "Alice");
    const emailInput = screen.getByLabelText(/email/i);
    await user.type(emailInput, "not-valid");
    await user.click(screen.getByRole("button", { name: /create account/i }));

    await waitFor(() => {
      expect(screen.getByText(/valid email/i)).toBeInTheDocument();
    });
  });

  it("shows validation error when password is too short", async () => {
    setupAuthMock();
    const user = userEvent.setup();
    renderRegister();

    await user.type(screen.getByLabelText(/^your name/i), "Alice");
    await user.type(screen.getByLabelText(/email/i), "alice@test.com");
    await user.type(screen.getByLabelText(/phone/i), "+919876543210");

    // Find password field (first password-type input)
    const passwordInputs = document.querySelectorAll("input[type='password'], input[name='password']");
    if (passwordInputs[0]) await user.type(passwordInputs[0], "abc");
    if (passwordInputs[1]) await user.type(passwordInputs[1], "abc");

    await user.click(screen.getByRole("button", { name: /create account/i }));

    await waitFor(() => {
      expect(screen.getByText(/use at least 6 characters/i)).toBeInTheDocument();
    });
  });

  it("shows validation error when passwords do not match", async () => {
    setupAuthMock();
    const user = userEvent.setup();
    renderRegister();

    await user.type(screen.getByLabelText(/^your name/i), "Alice");
    await user.type(screen.getByLabelText(/email/i), "alice@test.com");
    await user.type(screen.getByLabelText(/phone/i), "+919876543210");

    const passwordInputs = document.querySelectorAll("input[type='password'], input[name='password']");
    if (passwordInputs[0]) await user.type(passwordInputs[0], "Password123");
    if (passwordInputs[1]) await user.type(passwordInputs[1], "Different123");

    await user.click(screen.getByRole("button", { name: /create account/i }));

    await waitFor(() => {
      expect(screen.getByText(/passwords don't match/i)).toBeInTheDocument();
    });
  });

  it("shows server error message when registration fails", async () => {
    setupAuthMock();
    mockRegister.mockRejectedValue(new Error("User already exists with this email"));

    const user = userEvent.setup();
    renderRegister();

    await user.type(screen.getByLabelText(/^your name/i), "Alice");
    await user.type(screen.getByLabelText(/email/i), "alice@test.com");
    await user.type(screen.getByLabelText(/phone/i), "+919876543210");
    const passwordInputs = document.querySelectorAll("input[type='password'], input[name='password']");
    if (passwordInputs[0]) await user.type(passwordInputs[0], "Password123");
    if (passwordInputs[1]) await user.type(passwordInputs[1], "Password123");

    await user.click(screen.getByRole("button", { name: /create account/i }));

    await waitFor(() => {
      expect(screen.getByText(/already exists/i)).toBeInTheDocument();
    });
  });
});
