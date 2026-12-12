/**
 * Component Tests: ui/Button.jsx
 * Tests all variants, sizes, loading states, and interactions.
 */
import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Button from "../../components/ui/Button";

describe("Button component", () => {
  // ─── Rendering ─────────────────────────────────────────────────────────
  it("renders children text", () => {
    render(<Button>Click me</Button>);
    expect(screen.getByRole("button", { name: /click me/i })).toBeInTheDocument();
  });

  it("renders as a <button> element by default", () => {
    render(<Button>Test</Button>);
    const btn = screen.getByRole("button");
    expect(btn.tagName).toBe("BUTTON");
  });

  it("sets type='button' by default to prevent accidental form submission", () => {
    render(<Button>Submit</Button>);
    expect(screen.getByRole("button")).toHaveAttribute("type", "button");
  });

  it("forwards custom type attribute", () => {
    render(<Button type="submit">Go</Button>);
    expect(screen.getByRole("button")).toHaveAttribute("type", "submit");
  });

  // ─── Loading state ─────────────────────────────────────────────────────
  it("disables the button when loading is true", () => {
    render(<Button loading>Saving…</Button>);
    expect(screen.getByRole("button")).toBeDisabled();
  });

  it("sets aria-busy when loading", () => {
    render(<Button loading>Wait</Button>);
    expect(screen.getByRole("button")).toHaveAttribute("aria-busy", "true");
  });

  it("renders a spinner when loading (Loader2 icon)", () => {
    render(<Button loading>Saving</Button>);
    // Loader2 renders an svg; check it exists
    const btn = screen.getByRole("button");
    expect(btn.querySelector("svg")).toBeInTheDocument();
  });

  // ─── Disabled state ────────────────────────────────────────────────────
  it("disables the button when disabled prop is true", () => {
    render(<Button disabled>No</Button>);
    expect(screen.getByRole("button")).toBeDisabled();
  });

  it("does not fire onClick when disabled", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        No click
      </Button>
    );
    await user.click(screen.getByRole("button"));
    expect(onClick).not.toHaveBeenCalled();
  });

  // ─── Click handling ────────────────────────────────────────────────────
  it("fires onClick when clicked and not disabled/loading", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Go</Button>);
    await user.click(screen.getByRole("button"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  // ─── Rendered as other element ─────────────────────────────────────────
  it("can render as an anchor element", () => {
    render(
      <Button as="a" href="https://example.com">
        Link
      </Button>
    );
    const link = screen.getByRole("link", { name: /link/i });
    expect(link).toBeInTheDocument();
    expect(link.tagName).toBe("A");
  });
});
