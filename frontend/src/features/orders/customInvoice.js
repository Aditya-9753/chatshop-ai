import { assetUrl } from "../../config/api.config";
import { formatCurrency, formatDate } from "../../utils/format";

const esc = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (character) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]
  );
const money = (value) => esc(formatCurrency(value, { precise: true }));
const FONTS = { sans: "Arial, sans-serif", serif: "Georgia, serif", mono: "monospace" };
const COLUMN_LABELS = { item: "Item", quantity: "Qty", price: "Price", amount: "Amount" };
const DEFAULT_SECTION_ORDER = ["customer", "items", "totals", "notes", "terms", "qrCode", "signature"];

function imageUrl(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  if (value.startsWith("/uploads/")) return assetUrl(value);
  return /^(blob:|https?:\/\/[^\s"'<>]+$)/i.test(value) ? value : "";
}

export function buildCustomInvoiceHtml(order, user, design = {}, autoPrint = false) {
  const business = user?.businessInfo || {};
  const customer = order.customerId || {};
  const shipping = order.shippingAddress || {};
  const color = typeof design.accentColor === "string" && /^#[0-9a-f]{6}$/i.test(design.accentColor)
    ? design.accentColor
    : "#2563eb";
  const font = FONTS[design.fontFamily] || FONTS.sans;
  const layout = ["classic", "modern", "compact", "centered", "split", "custom"].includes(design.layout) ? design.layout : "classic";
  const headerAlignment = ["left", "center", "right"].includes(design.headerAlignment) ? design.headerAlignment : "left";
  const tableStyle = ["plain", "striped", "grid"].includes(design.tableStyle) ? design.tableStyle : "plain";
  const sectionSpacing = ["compact", "normal", "relaxed"].includes(design.sectionSpacing) ? design.sectionSpacing : "normal";
  const totalsAlignment = ["left", "right"].includes(design.totalsAlignment) ? design.totalsAlignment : "right";
  const columns = Array.isArray(design.columns)
    ? design.columns.filter((column) => Object.prototype.hasOwnProperty.call(COLUMN_LABELS, column))
    : ["item", "quantity", "price", "amount"];
  const requestedOrder = Array.isArray(design.sectionsOrder)
    ? design.sectionsOrder.filter((section) => DEFAULT_SECTION_ORDER.includes(section))
    : [];
  const sectionOrder = [...new Set([...requestedOrder, ...DEFAULT_SECTION_ORDER])];
  const selectedColumns = [...new Set(["item", ...columns, "amount"])];
  const rows = (order.items || [])
    .map(
      (item) => `<tr>${selectedColumns
        .map((column) => {
          if (column === "item") return `<td>${esc(item.name)}</td>`;
          if (column === "quantity") return `<td class="num">${esc(item.quantity)}</td>`;
          if (column === "price") return `<td class="num">${money(item.price)}</td>`;
          return `<td class="num">${money(item.total ?? item.price * item.quantity)}</td>`;
        })
        .join("")}</tr>`
    )
    .join("");
  const logo = design.showLogo && imageUrl(design.logoPath)
    ? `<img class="logo" src="${esc(imageUrl(design.logoPath))}" alt="Shop logo">`
    : "";
  const sellerDetails = [
    design.showAddress && business.address ? esc(business.address) : "",
    design.showPhone && (business.businessPhone || user?.phone) ? esc(business.businessPhone || user.phone) : "",
    design.showGst && business.gstNumber ? `GSTIN ${esc(business.gstNumber)}` : "",
  ].filter(Boolean).join("<br>");
  const customerSection = design.showCustomer
    ? `<section class="party"><div><h2>Bill to</h2><strong>${esc(customer.name || "Customer")}</strong><br><span class="muted">${esc(customer.phone)}${customer.email ? `<br>${esc(customer.email)}` : ""}</span></div>${
        design.showShipping
          ? `<div class="right"><h2>Ship to</h2><strong>${esc(shipping.name || customer.name || "")}</strong><br><span class="muted">${esc(shipping.address || "Same as billing")}${shipping.city ? `<br>${esc(shipping.city)}, ${esc(shipping.state)} ${esc(shipping.pincode)}` : ""}${shipping.phone ? `<br>${esc(shipping.phone)}` : ""}</span></div>`
          : ""
      }</section>`
    : "";
  const totals = `
    <div><span class="muted">Subtotal</span><span>${money(order.subtotal ?? order.total)}</span></div>
    ${order.discount ? `<div><span class="muted">Discount</span><span>− ${money(order.discount)}</span></div>` : ""}
    ${
      design.showTax && order.tax
        ? order.taxType === "cgst_sgst"
          ? `<div><span class="muted">CGST (${(order.taxRate || 0) / 2}%)</span><span>${money(order.tax / 2)}</span></div><div><span class="muted">SGST (${(order.taxRate || 0) / 2}%)</span><span>${money(order.tax / 2)}</span></div>`
          : `<div><span class="muted">${order.taxType === "gst" ? "GST" : "Tax"}${order.taxRate ? ` (${order.taxRate}%)` : ""}</span><span>${money(order.tax)}</span></div>`
        : ""
    }
    ${order.shipping ? `<div><span class="muted">Shipping</span><span>${money(order.shipping)}</span></div>` : ""}
    <div class="grand"><span>Total</span><span>${money(order.total)}</span></div>
    ${design.showPaymentMethod ? `<div><span class="muted">Payment method</span><span>${esc((order.paymentMethod || "cod").toUpperCase())}</span></div>` : ""}`;
  const terms = Array.isArray(design.terms) ? design.terms.filter((term) => typeof term === "string" && term.trim()).slice(0, 20) : [];
  const qrCode = design.showQrCode && imageUrl(design.qrCodePath)
    ? `<section class="asset"><h2>Scan to pay</h2><img class="qr" src="${esc(imageUrl(design.qrCodePath))}" alt="Shop payment QR code"></section>`
    : "";
  const signature = design.showSignature && imageUrl(design.signaturePath)
    ? `<section class="signature"><img src="${esc(imageUrl(design.signaturePath))}" alt="Authorized signature"><div>Authorized signature</div></section>`
    : "";
  const sectionContent = {
    customer: customerSection,
    items: `<section class="line-items"><table class="table-${tableStyle}"><thead><tr>${selectedColumns.map((column) => `<th class="${column === "quantity" || column === "price" || column === "amount" ? "num" : ""}">${COLUMN_LABELS[column]}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></section>`,
    totals: `<section class="totals-section"><div class="totals">${totals}</div></section>`,
    notes: design.showNotes && order.notes ? `<section><h2>Notes</h2>${esc(order.notes)}</section>` : "",
    terms: terms.length ? `<section><h2>Terms &amp; conditions</h2><ol>${terms.map((term) => `<li>${esc(term)}</li>`).join("")}</ol></section>` : "",
    qrCode,
    signature,
  };
  const orderedSections = sectionOrder.map((section) => sectionContent[section]).filter(Boolean).join("");

  return `<!doctype html>
<html><head><meta charset="utf-8"><title>${esc(design.headerText || "Invoice")} ${esc(order.orderNumber)}</title>
<style>
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; }
  html, body { width: 210mm; min-height: 297mm; }
  body { --accent: ${color}; font: 12px/1.5 ${font}; color: #171717; margin: 0; background: #e9edf3; }
  .invoice-page { width: 210mm; min-height: 297mm; margin: 0 auto; padding: 16mm; background: white; box-shadow: 0 8px 28px #17203324; }
  header { display: flex; justify-content: space-between; gap: 24px; align-items: flex-start; border-bottom: 2px solid var(--accent); padding: 0 0 16px; margin-bottom: 22px; }
  .brand { display: flex; gap: 12px; align-items: center; min-width: 0; }
  .logo { max-width: 90px; max-height: 64px; object-fit: contain; }
  h1 { font-size: 21px; line-height: 1.25; margin: 0 0 5px; color: var(--accent); }
  h2 { font-size: 10px; text-transform: uppercase; letter-spacing: .07em; color: var(--accent); margin: 0 0 7px; }
  .muted { color: #666; }
  .right { text-align: right; }
  .party { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 22px; }
  .party > div { min-width: 0; padding: 12px; border: 1px solid #e5e7eb; border-radius: 6px; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th { text-align: left; color: var(--accent); background: #f5f7fa; border-bottom: 1px solid #dfe3e8; padding: 9px 8px; font-size: 10px; text-transform: uppercase; letter-spacing: .04em; }
  td { border-bottom: 1px solid #e9ebef; padding: 10px 8px; vertical-align: top; overflow-wrap: anywhere; }
  th:first-child, td:first-child { width: 45%; }
  .line-items { margin-bottom: 16px; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .totals { margin: 0 0 0 auto; width: min(100%, 290px); padding: 10px 12px; border: 1px solid #e5e7eb; border-radius: 6px; }
  .totals div { display: flex; justify-content: space-between; gap: 12px; padding: 5px 0; }
  .grand { border-top: 1px solid var(--accent); margin-top: 6px; padding-top: 9px !important; font-weight: 700; font-size: 14px; color: var(--accent); }
  section { margin-bottom: 18px; }
  footer { margin-top: 28px; border-top: 1px solid #dfe3e8; padding-top: 12px; color: #555; white-space: pre-wrap; }
  .asset { text-align: right; }
  .qr { width: 112px; height: 112px; object-fit: contain; }
  .signature { margin: 30px 0 0 auto; width: 190px; text-align: center; break-inside: avoid; }
  .signature img { max-width: 170px; max-height: 72px; object-fit: contain; }
  .signature div { border-top: 1px solid #777; margin-top: 6px; padding-top: 4px; }
  .compact { font-size: 10px; }
  .compact td, .compact th { padding: 4px; }
  .compact .party > div { padding: 8px; }
  .compact .totals { padding: 7px 9px; }
  .modern header { background: #f5f7fa; border: 0; border-bottom: 5px solid var(--accent); border-radius: 7px 7px 0 0; padding: 16px; margin: -2mm -2mm 20px; }
  .centered header, .header-center header { flex-direction: column; align-items: center; text-align: center; }
  .centered .brand, .header-center .brand { justify-content: center; }
  .centered .right, .header-center .right { text-align: center; }
  .header-right header { flex-direction: row-reverse; }
  .header-right .brand { flex-direction: row-reverse; text-align: right; }
  .header-right .right { text-align: left; }
  .split header { background: #f5f7fa; border: 0; border-left: 5px solid var(--accent); padding: 16px; border-radius: 5px; }
  .table-striped tbody tr:nth-child(even) td { background: #f6f7f9; }
  .table-grid th, .table-grid td { border: 1px solid #dfe3e8; }
  .table-grid { border-collapse: collapse; }
  .spacing-compact section { margin-bottom: 10px; }
  .spacing-normal section { margin-bottom: 18px; }
  .spacing-relaxed section { margin-bottom: 28px; }
  .totals-left .totals { margin-left: 0; margin-right: auto; }
  @media screen and (max-width: 560px) {
    .invoice-page { padding: 10mm; }
    .party { grid-template-columns: 1fr; }
    header { gap: 12px; }
    h1 { font-size: 18px; }
  }
  @media print {
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    html, body { width: auto; min-height: 0; background: white; }
    .invoice-page { width: auto; min-height: 0; margin: 0; box-shadow: none; }
  }
</style></head>
<body class="${layout} header-${headerAlignment} table-${tableStyle} spacing-${sectionSpacing} totals-${totalsAlignment}">
  <main class="invoice-page">
  <header>
    <div class="brand">${logo}<div><h1>${esc(business.businessName || user?.name || "Your business")}</h1>${sellerDetails ? `<div class="muted">${sellerDetails}</div>` : ""}</div></div>
    <div class="right"><h1>${esc(design.headerText || "Invoice")}</h1><div>${esc(order.orderNumber)}</div><div class="muted">Issued ${esc(formatDate(order.createdAt))}</div><div>${esc((order.paymentStatus || "pending").toUpperCase())}</div></div>
  </header>
  ${orderedSections}
  ${design.footerText ? `<footer>${esc(design.footerText)}</footer>` : ""}
  </main>
  ${autoPrint ? "<script>window.onload = () => window.print();</script>" : ""}
</body></html>`;
}

export function printCustomInvoice(order, user) {
  const design = user?.businessInfo?.invoiceSettings?.customDesign || {};
  const html = buildCustomInvoiceHtml(order, user, design, true);
  const win = window.open("", "_blank", "width=900,height=1000");
  if (!win) return false;
  win.document.open();
  win.document.write(html);
  win.document.close();
  return true;
}
