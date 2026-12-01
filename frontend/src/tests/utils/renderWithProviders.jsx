/**
 * Shared render utility that wraps components in all required Providers.
 */
import React from "react";
import { render } from "@testing-library/react";
import { BrowserRouter, MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../context/AuthContext";
import { ThemeProvider } from "../../context/ThemeContext";

/**
 * Render a component inside MemoryRouter + AuthProvider + ThemeProvider.
 * @param {React.ReactElement} ui
 * @param {{ route?: string, ...renderOptions }} options
 */
export function renderWithProviders(ui, { route = "/", ...renderOptions } = {}) {
  function Wrapper({ children }) {
    return (
      <MemoryRouter initialEntries={[route]}>
        <AuthProvider>
          <ThemeProvider>{children}</ThemeProvider>
        </AuthProvider>
      </MemoryRouter>
    );
  }
  return render(ui, { wrapper: Wrapper, ...renderOptions });
}

/**
 * Render with a real BrowserRouter (for cases that need it).
 */
export function renderWithRouter(ui, options = {}) {
  return render(ui, {
    wrapper: ({ children }) => (
      <BrowserRouter>
        <AuthProvider>
          <ThemeProvider>{children}</ThemeProvider>
        </AuthProvider>
      </BrowserRouter>
    ),
    ...options,
  });
}
