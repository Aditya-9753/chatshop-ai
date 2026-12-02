import { afterEach, describe, expect, it, vi } from "vitest";
import { printInvoice } from "../../../features/orders/invoice";

describe("printInvoice", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps the existing standard invoice independent from custom design settings", () => {
    const write = vi.fn();
    const popup = { document: { open: vi.fn(), write, close: vi.fn() } };
    vi.spyOn(window, "open").mockReturnValue(popup);

    expect(
      printInvoice(
        {
          orderNumber: "ORD-1",
          createdAt: "2026-11-01T10:00:00Z",
          items: [{ name: "Rice", quantity: 1, price: 40, total: 40 }],
          subtotal: 40,
          total: 40,
          paymentStatus: "paid",
        },
        {
          name: "Shop",
          businessInfo: {
            invoiceSettings: {
              customDesign: {
                layout: "modern",
                headerText: "Custom heading",
                terms: ["Custom term"],
                showGst: false,
              },
            },
          },
        }
      )
    ).toBe(true);

    const html = write.mock.calls[0][0];
    expect(html).toContain("<h1>Invoice</h1>");
    expect(html).toContain("<th>Item</th>");
    expect(html).not.toContain("Custom heading");
    expect(html).not.toContain("Custom term");
    expect(html).not.toContain("template-modern");
  });
});
