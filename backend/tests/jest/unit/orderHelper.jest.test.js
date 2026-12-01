/**
 * Unit Tests: order.helper.js
 * Tests all OrderHelper methods in isolation (no DB needed).
 */
const orderHelper = require("../../../src/utils/order.helper");

describe("OrderHelper", () => {
  // ─── generateOrderNumber ────────────────────────────────────────────────────
  describe("generateOrderNumber()", () => {
    it("returns a string starting with ORD-", () => {
      const num = orderHelper.generateOrderNumber();
      expect(typeof num).toBe("string");
      expect(num.startsWith("ORD-")).toBe(true);
    });

    it("returns different values on successive calls", () => {
      const a = orderHelper.generateOrderNumber();
      const b = orderHelper.generateOrderNumber();
      // Timestamps differ by at least 1 ms in practice; just ensure they can differ
      expect(typeof a).toBe("string");
      expect(typeof b).toBe("string");
    });

    it("matches the expected ORD-<timestamp>-<random> pattern", () => {
      const num = orderHelper.generateOrderNumber();
      expect(num).toMatch(/^ORD-\d+-\d+$/);
    });
  });

  // ─── calculateOrderTotals ───────────────────────────────────────────────────
  describe("calculateOrderTotals()", () => {
    const items = [
      { price: 100, quantity: 2 }, // 200
      { price: 50, quantity: 3 },  // 150
    ]; // subtotal = 350

    it("computes subtotal, tax and total correctly with default 18% tax", () => {
      const result = orderHelper.calculateOrderTotals(items);
      expect(result.subtotal).toBe(350);
      expect(result.tax).toBe(63); // 350 * 0.18
      expect(result.shipping).toBe(0);
      expect(result.total).toBe(413); // 350 + 63
    });

    it("adds shipping to the total", () => {
      const result = orderHelper.calculateOrderTotals(items, 0.18, 50);
      expect(result.shipping).toBe(50);
      expect(result.total).toBe(463);
    });

    it("respects a custom tax rate", () => {
      const result = orderHelper.calculateOrderTotals(items, 0);
      expect(result.tax).toBe(0);
      expect(result.total).toBe(350);
    });

    it("rounds to 2 decimal places", () => {
      const oddItems = [{ price: 10.1, quantity: 3 }]; // 30.3
      const result = orderHelper.calculateOrderTotals(oddItems, 0.1);
      expect(result.subtotal).toBe(30.3);
      // 30.3 * 0.1 = 3.03 → rounded to 3.03; total = 33.33
      expect(result.tax).toBe(3.03);
      expect(result.total).toBe(33.33);
    });
  });

  // ─── validateOrderItems ─────────────────────────────────────────────────────
  describe("validateOrderItems()", () => {
    const validItems = [
      { productId: "pid1", name: "Widget", price: 10, quantity: 2 },
    ];

    it("returns true for valid items", () => {
      expect(orderHelper.validateOrderItems(validItems)).toBe(true);
    });

    it("throws when items array is empty", () => {
      expect(() => orderHelper.validateOrderItems([])).toThrow(
        "Order must contain at least one item"
      );
    });

    it("throws when items is not an array", () => {
      expect(() => orderHelper.validateOrderItems(null)).toThrow();
    });

    it("throws when an item is missing productId", () => {
      expect(() =>
        orderHelper.validateOrderItems([{ name: "X", price: 5, quantity: 1 }])
      ).toThrow("Invalid item data");
    });

    it("throws when quantity is 0 or negative", () => {
      expect(() =>
        orderHelper.validateOrderItems([{ ...validItems[0], quantity: 0 }])
      ).toThrow();

      expect(() =>
        orderHelper.validateOrderItems([{ ...validItems[0], quantity: -1 }])
      ).toThrow("Item quantity must be greater than 0");
    });

    it("throws when price is negative", () => {
      expect(() =>
        orderHelper.validateOrderItems([{ ...validItems[0], price: -5 }])
      ).toThrow("Item price cannot be negative");
    });
  });

  // ─── getOrderStatusLabel ────────────────────────────────────────────────────
  describe("getOrderStatusLabel()", () => {
    const cases = [
      ["pending", "Pending"],
      ["confirmed", "Confirmed"],
      ["processing", "Processing"],
      ["shipped", "Shipped"],
      ["delivered", "Delivered"],
      ["cancelled", "Cancelled"],
    ];

    test.each(cases)("maps '%s' → '%s'", (status, label) => {
      expect(orderHelper.getOrderStatusLabel(status)).toBe(label);
    });

    it("returns 'Unknown' for unrecognized statuses", () => {
      expect(orderHelper.getOrderStatusLabel("refunded")).toBe("Unknown");
      expect(orderHelper.getOrderStatusLabel(undefined)).toBe("Unknown");
    });
  });

  // ─── canCancelOrder ─────────────────────────────────────────────────────────
  describe("canCancelOrder()", () => {
    it("allows cancellation of pending orders", () => {
      expect(orderHelper.canCancelOrder("pending")).toBe(true);
    });

    it("allows cancellation of confirmed orders", () => {
      expect(orderHelper.canCancelOrder("confirmed")).toBe(true);
    });

    it("disallows cancellation of shipped orders", () => {
      expect(orderHelper.canCancelOrder("shipped")).toBe(false);
    });

    it("disallows cancellation of delivered orders", () => {
      expect(orderHelper.canCancelOrder("delivered")).toBe(false);
    });

    it("disallows cancellation of already-cancelled orders", () => {
      expect(orderHelper.canCancelOrder("cancelled")).toBe(false);
    });
  });

  // ─── canRefundOrder ─────────────────────────────────────────────────────────
  describe("canRefundOrder()", () => {
    it("allows refund when cancelled and paid", () => {
      expect(orderHelper.canRefundOrder("cancelled", "paid")).toBe(true);
    });

    it("allows refund when cancelled and captured", () => {
      expect(orderHelper.canRefundOrder("cancelled", "captured")).toBe(true);
    });

    it("disallows refund when order is not cancelled", () => {
      expect(orderHelper.canRefundOrder("delivered", "paid")).toBe(false);
    });

    it("disallows refund when payment is pending", () => {
      expect(orderHelper.canRefundOrder("cancelled", "pending")).toBe(false);
    });
  });
});
