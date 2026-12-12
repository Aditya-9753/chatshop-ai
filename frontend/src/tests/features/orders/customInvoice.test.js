import { describe, expect, it } from "vitest";
import { buildCustomInvoiceHtml } from "../../../features/orders/customInvoice";

const sampleOrder = {
  orderNumber: "ORD-1",
  createdAt: "2026-11-01T10:00:00Z",
  customerId: { name: "Customer" },
  items: [{ name: "Rice", quantity: 2, price: 40, total: 80 }],
  subtotal: 80,
  tax: 14.4,
  taxType: "cgst_sgst",
  taxRate: 18,
  total: 94.4,
};

describe("buildCustomInvoiceHtml", () => {
  it("renders a custom layout, selected columns, sections and safe terms", () => {
    const html = buildCustomInvoiceHtml(sampleOrder, { businessInfo: { businessName: "Shop" } }, {
      layout: "modern",
      headerAlignment: "center",
      tableStyle: "striped",
      sectionSpacing: "relaxed",
      totalsAlignment: "left",
      accentColor: "#16a34a",
      fontFamily: "serif",
      headerText: "<Shop bill>",
      columns: ["item", "amount"],
      showCustomer: false,
      showTax: false,
      terms: ["<script>unsafe()</script>"],
      footerText: "Thanks",
      sectionsOrder: ["terms", "items", "totals", "customer", "notes", "qrCode", "signature"],
    });

    expect(html).toContain('class="modern header-center table-striped spacing-relaxed totals-left"');
    expect(html).toContain("--accent: #16a34a");
    expect(html).toContain("&lt;Shop bill&gt;");
    expect(html).toContain('<th class="">Item</th><th class="num">Amount</th>');
    expect(html).toContain('<table class="table-striped">');
    expect(html).not.toContain("Customer</strong>");
    expect(html).not.toContain("CGST");
    expect(html).toContain("&lt;script&gt;unsafe()&lt;/script&gt;");
    expect(html).not.toContain("<script>unsafe()</script>");
    expect(html).toContain("<footer>Thanks</footer>");
    expect(html.indexOf("Terms &amp; conditions")).toBeLessThan(html.indexOf('<table class="table-striped">'));
  });

  it("includes uploaded logo, payment QR and signature when selected", () => {
    const html = buildCustomInvoiceHtml(sampleOrder, {}, {
      logoPath: "blob:logo-preview",
      qrCodePath: "/uploads/invoice-design/qr.png",
      signaturePath: "/uploads/invoice-design/signature.png",
      showLogo: true,
      showQrCode: true,
      showSignature: true,
    });

    expect(html).toContain('alt="Shop logo"');
    expect(html).toContain('alt="Shop payment QR code"');
    expect(html).toContain('alt="Authorized signature"');
  });
});
