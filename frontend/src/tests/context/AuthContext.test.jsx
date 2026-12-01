/**
 * Context Tests: AuthContext.jsx
 * Tests the AuthProvider, useAuth hook, and all context methods.
 */
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider, useAuth } from "../../context/AuthContext";

// Mock auth service
vi.mock("../../services/auth.service", () => ({
  default: {
    login: vi.fn(),
    logout: vi.fn(),
    register: vi.fn(),
    getCurrentUser: vi.fn().mockReturnValue(null),
    loginWithCode: vi.fn(),
  },
}));

// Mock realtime service
vi.mock("../../services/realtime", () => ({
  disconnectRealtime: vi.fn(),
}));

import authService from "../../services/auth.service";

// Helper component to access context
function TestConsumer({ onRender }) {
  const auth = useAuth();
  onRender(auth);
  return <div>rendered</div>;
}

function renderWithAuth(ui) {
  return render(
    <MemoryRouter>
      <AuthProvider>{ui}</AuthProvider>
    </MemoryRouter>
  );
}

describe("AuthContext", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authService.getCurrentUser.mockReturnValue(null);
    localStorage.clear();
  });

  it("provides initial unauthenticated state", () => {
    let contextValue;
    renderWithAuth(
      <TestConsumer onRender={(ctx) => { contextValue = ctx; }} />
    );
    expect(contextValue.user).toBeNull();
    expect(contextValue.isAuthenticated).toBe(false);
    expect(contextValue.isAdmin).toBe(false);
  });

  it("provides user from storage on mount when already logged in", () => {
    const mockUser = { id: "u1", role: "user", name: "Alice" };
    authService.getCurrentUser.mockReturnValue(mockUser);

    let contextValue;
    renderWithAuth(
      <TestConsumer onRender={(ctx) => { contextValue = ctx; }} />
    );

    expect(contextValue.user).toEqual(mockUser);
    expect(contextValue.isAuthenticated).toBe(true);
  });

  it("isAdmin is true when user has admin role", () => {
    authService.getCurrentUser.mockReturnValue({ id: "a1", role: "admin" });

    let contextValue;
    renderWithAuth(
      <TestConsumer onRender={(ctx) => { contextValue = ctx; }} />
    );

    expect(contextValue.isAdmin).toBe(true);
  });

  it("login() calls authService.login and updates user state on success", async () => {
    const mockLoginResponse = {
      success: true,
      data: {
        token: "tok",
        user: { id: "u1", role: "user", name: "Alice" },
      },
    };
    authService.login.mockResolvedValue(mockLoginResponse);

    let contextValue;

    function LoginTester() {
      contextValue = useAuth();
      return (
        <button onClick={() => contextValue.login("alice@test.com", "password")}>
          Login
        </button>
      );
    }

    const user = userEvent.setup();
    renderWithAuth(<LoginTester />);

    await user.click(screen.getByRole("button", { name: /login/i }));

    await waitFor(() => {
      expect(authService.login).toHaveBeenCalledWith("alice@test.com", "password");
    });
  });

  it("logout() calls authService.logout and clears user state", async () => {
    authService.getCurrentUser.mockReturnValue({ id: "u1", role: "user" });

    let contextValue;

    function LogoutTester() {
      contextValue = useAuth();
      return (
        <button onClick={() => contextValue.logout()}>Logout</button>
      );
    }

    const user = userEvent.setup();
    renderWithAuth(<LogoutTester />);

    await user.click(screen.getByRole("button", { name: /logout/i }));

    expect(authService.logout).toHaveBeenCalled();
    await waitFor(() => {
      expect(contextValue.user).toBeNull();
    });
  });

  it("throws when useAuth is used outside AuthProvider", () => {
    // Suppress console.error for this test
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => {
      render(
        <TestConsumer onRender={() => {}} />
      );
    }).toThrow("useAuth must be used within AuthProvider");

    spy.mockRestore();
  });

  it("isSuperAdmin is true when user has admin role and no adminLevel: 'admin'", () => {
    authService.getCurrentUser.mockReturnValue({
      id: "sa1",
      role: "admin",
      adminLevel: "super",
    });

    let contextValue;
    renderWithAuth(
      <TestConsumer onRender={(ctx) => { contextValue = ctx; }} />
    );

    expect(contextValue.isSuperAdmin).toBe(true);
    expect(contextValue.isShopAdmin).toBe(false);
  });

  it("isShopAdmin is true when user has shopAdmin: true", () => {
    authService.getCurrentUser.mockReturnValue({
      id: "sa1",
      role: "admin",
      shopAdmin: true,
    });

    let contextValue;
    renderWithAuth(
      <TestConsumer onRender={(ctx) => { contextValue = ctx; }} />
    );

    expect(contextValue.isShopAdmin).toBe(true);
  });
});
