/**
 * Component Tests: ProtectedRoute.jsx
 * Tests redirect behavior for unauthenticated/unauthorized users.
 */
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import ProtectedRoute from "../../components/ProtectedRoute";
import * as AuthContextModule from "../../context/AuthContext";

// Helper to mock useAuth
function mockUseAuth(overrides = {}) {
  vi.spyOn(AuthContextModule, "useAuth").mockReturnValue({
    user: null,
    loading: false,
    isAuthenticated: false,
    isAdmin: false,
    login: vi.fn(),
    logout: vi.fn(),
    ...overrides,
  });
}

describe("ProtectedRoute", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders children when user is authenticated", () => {
    mockUseAuth({
      user: { id: "u1", role: "user" },
      isAuthenticated: true,
    });

    render(
      <MemoryRouter initialEntries={["/dashboard"]}>
        <Routes>
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute>
                <div>Protected Content</div>
              </ProtectedRoute>
            }
          />
          <Route path="/login" element={<div>Login Page</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText("Protected Content")).toBeInTheDocument();
  });

  it("redirects to /login when user is not authenticated", () => {
    mockUseAuth({ user: null, isAuthenticated: false });

    render(
      <MemoryRouter initialEntries={["/dashboard"]}>
        <Routes>
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute>
                <div>Protected Content</div>
              </ProtectedRoute>
            }
          />
          <Route path="/login" element={<div>Login Page</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText("Login Page")).toBeInTheDocument();
    expect(screen.queryByText("Protected Content")).not.toBeInTheDocument();
  });

  it("redirects to /admin/login when adminOnly and user is not authenticated", () => {
    mockUseAuth({ user: null, isAuthenticated: false });

    render(
      <MemoryRouter initialEntries={["/admin/dashboard"]}>
        <Routes>
          <Route
            path="/admin/dashboard"
            element={
              <ProtectedRoute adminOnly>
                <div>Admin Content</div>
              </ProtectedRoute>
            }
          />
          <Route path="/admin/login" element={<div>Admin Login</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText("Admin Login")).toBeInTheDocument();
    expect(screen.queryByText("Admin Content")).not.toBeInTheDocument();
  });

  it("redirects non-admin users to /dashboard when adminOnly is set", () => {
    mockUseAuth({
      user: { id: "u1", role: "user" },
      isAuthenticated: true,
    });

    render(
      <MemoryRouter initialEntries={["/admin/dashboard"]}>
        <Routes>
          <Route
            path="/admin/dashboard"
            element={
              <ProtectedRoute adminOnly>
                <div>Admin Content</div>
              </ProtectedRoute>
            }
          />
          <Route path="/dashboard" element={<div>User Dashboard</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText("User Dashboard")).toBeInTheDocument();
    expect(screen.queryByText("Admin Content")).not.toBeInTheDocument();
  });

  it("renders admin children when user is an admin and adminOnly is true", () => {
    mockUseAuth({
      user: { id: "admin1", role: "admin" },
      isAuthenticated: true,
      isAdmin: true,
    });

    render(
      <MemoryRouter initialEntries={["/admin/dashboard"]}>
        <Routes>
          <Route
            path="/admin/dashboard"
            element={
              <ProtectedRoute adminOnly>
                <div>Admin Content</div>
              </ProtectedRoute>
            }
          />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText("Admin Content")).toBeInTheDocument();
  });

  it("shows a loader when auth is still loading", () => {
    mockUseAuth({ user: null, loading: true });

    const { container } = render(
      <MemoryRouter initialEntries={["/dashboard"]}>
        <Routes>
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute>
                <div>Protected Content</div>
              </ProtectedRoute>
            }
          />
          <Route path="/login" element={<div>Login</div>} />
        </Routes>
      </MemoryRouter>
    );

    // Should NOT show login or content while loading
    expect(screen.queryByText("Protected Content")).not.toBeInTheDocument();
    expect(screen.queryByText("Login")).not.toBeInTheDocument();
  });
});
