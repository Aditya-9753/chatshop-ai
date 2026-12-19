import { inr } from "./api";
import { FINANCE_LABELS, METHOD_LABELS } from "./components";

const esc = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const money = (paise) => esc(inr(paise));

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const twoDigits = (n) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`);
const threeDigits = (n) => [n >= 100 && `${ONES[Math.floor(n / 100)]} Hundred`, n % 100 && twoDigits(n % 100)].filter(Boolean).join(" ");

// 123456 -> "One Lakh Twenty Three Thousand Four Hundred Fifty Six" (Indian system)
function words(n) {
  if (n === 0) return "Zero";
  const parts = [];
  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const rest = n % 1000;
  if (crore) parts.push(`${words(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rest) parts.push(threeDigits(rest));
  return parts.join(" ");
}

export const amountInWords = (paise) => {
  const rupees = Math.floor(paise / 100);
  const p = paise % 100;
  return `Rupees ${words(rupees)}${p ? ` and ${twoDigits(p)} Paise` : ""} Only`;
};

const qtyText = (l) => `${esc(l.qty)}${l.unit && l.unit !== "pc" ? ` ${esc(l.unit)}` : ""}`;
// Price per unit as charged (GST included), from the line total
const rate = (l) => (l.unitPrice ? l.unitPrice : l.qty ? Math.round(l.gross / l.qty) : l.gross);
const termsList = (terms) =>
  String(terms || "")
    .split("\n")
    .map((t) => t.trim())
    .filter(Boolean);

// GST per rate (what a GST bill shows under the items)
function taxSummary(lines) {
  const byRate = new Map();
  for (const l of lines) {
    const row = byRate.get(l.gstRatePct) || { rate: l.gstRatePct, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
    row.taxable += l.taxable || 0;
    row.cgst += l.cgst || 0;
    row.sgst += l.sgst || 0;
    row.igst += l.igst || 0;
    byRate.set(l.gstRatePct, row);
  }
  return [...byRate.values()].sort((a, b) => a.rate - b.rate);
}

const financeNote = ({ invoice, contract, nbfcCase }) =>
  contract
    ? `<strong>Shop EMI:</strong> ${esc(contract.tenureMonths)} monthly installments of ${money(contract.emiAmount)} at ${esc(contract.annualRatePct)}% p.a. (reducing balance), first due ${esc(contract.nextDueDate || "")}. Contract ${esc(contract.contractNo)}.`
    : nbfcCase
      ? `<strong>NBFC finance:</strong> ${money(nbfcCase.loanAmount)} financed by ${esc(nbfcCase.partnerName)}${nbfcCase.doNumber ? `, DO ${esc(nbfcCase.doNumber)}` : ""}.`
      : invoice.financeType === "CREDIT"
        ? `<strong>Udhaar (pay later):</strong> paid ${money(invoice.amountPaid)} of ${money(invoice.grossTotal)}; <strong>${money(invoice.balanceDue)} due${invoice.dueDate ? ` by ${esc(invoice.dueDate)}` : ""}</strong>.`
        : "";

const openAndPrint = (html, size) => {
  const win = window.open("", "_blank", size);
  if (!win) return false;
  win.document.write(html);
  win.document.close();
  return true;
};

const PRINT_SCRIPT = `<script>window.onload = () => { setTimeout(() => window.print(), 150); };</script>`;

/**
 * Open a bill in a new window and print it. "Save as PDF" in the print
 * dialog gives the customer a copy.
 *  - format "a4": full GST tax invoice, fits one A4 page for a normal bill;
 *    long bills flow onto more pages with the column headings repeated
 *  - format "thermal": 3-inch (80 mm) receipt for counter printers
 * `terms`: the shop's terms & conditions (the invoice's own snapshot wins).
 */
export function printTaxInvoice({ invoice, payments = [], contract, nbfcCase, terms, format = "a4" }) {
  const data = { invoice, payments, contract, nbfcCase, terms: termsList(invoice.seller?.terms ?? terms) };
  return format === "thermal" ? openAndPrint(thermalHtml(data), "width=420,height=900") : openAndPrint(a4Html(data), "width=900,height=1100");
}

function a4Html({ invoice, payments, contract, nbfcCase, terms }) {
  const seller = invoice.seller || {};
  const buyer = invoice.customer || {};
  const igst = invoice.igst > 0;
  const noGst = invoice.taxMode === "NONE";
  const title = noGst ? "INVOICE" : "TAX INVOICE";
  const shopName = seller.legalName || seller.name || "";
  const cancelled = invoice.status === "CANCELLED";
  const totalQty = invoice.lines.reduce((a, l) => a + (Number(l.qty) || 0), 0);

  const rows = invoice.lines
    .map(
      (l, i) => `<tr>
        <td class="c">${i + 1}</td>
        <td><div class="item">${esc(l.name)}</div>${l.imei ? `<div class="sub">IMEI ${esc(l.imei)}</div>` : ""}${l.discount ? `<div class="sub">Discount ${money(l.discount)}</div>` : ""}</td>
        ${noGst ? "" : `<td class="c">${esc(l.hsn || "—")}</td>`}
        <td class="num">${qtyText(l)}</td>
        <td class="num">${money(rate(l))}</td>
        ${noGst ? "" : `<td class="num">${esc(l.gstRatePct)}%</td>`}
        <td class="num strong">${money(l.gross)}</td>
      </tr>`
    )
    .join("");

  const gstRows = noGst
    ? ""
    : taxSummary(invoice.lines)
        .map(
          (r) => `<tr><td>${esc(r.rate)}%</td><td class="num">${money(r.taxable)}</td>${
            igst ? `<td class="num">${money(r.igst)}</td>` : `<td class="num">${money(r.cgst)}</td><td class="num">${money(r.sgst)}</td>`
          }<td class="num">${money(r.cgst + r.sgst + r.igst)}</td></tr>`
        )
        .join("");

  const paymentRows = payments
    .filter((p) => (p.purpose === "SALE" || p.purpose === "DUE") && p.status !== "REVERSED")
    .map((p) => `<tr><td>${esc(p.receiptNo)}</td><td>${esc(p.date || "")}</td><td>${esc(METHOD_LABELS[p.method] || p.method)}${p.txnRef ? ` · ${esc(p.txnRef)}` : ""}</td><td class="num">${money(p.amount)}</td></tr>`)
    .join("");

  const finance = financeNote({ invoice, contract, nbfcCase });
  const balance = invoice.balanceDue > 0 && invoice.status !== "CANCELLED";

  return `<!doctype html>
<html><head><meta charset="utf-8"><title>${noGst ? "Invoice" : "Tax Invoice"} ${esc(invoice.invoiceNo)}</title>
<style>
  @page { size: A4; margin: 10mm 11mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { margin: 0; }
  body { font: 11px/1.45 Inter, system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif; color: #111827; }
  .sheet { max-width: 190mm; margin: 0 auto; padding: 8mm 0; }
  @media print { .sheet { padding: 0; } }
  .muted { color: #6b7280; }
  .sub { color: #6b7280; font-size: 9.5px; margin-top: 1px; }
  .strong { font-weight: 600; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .c { text-align: center; }

  .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 20px; padding-bottom: 12px; border-bottom: 3px solid #312e81; }
  .shop { font-size: 21px; font-weight: 800; letter-spacing: -.01em; color: #1e1b4b; margin: 0 0 3px; }
  .shop-lines div { color: #374151; }
  .doc { text-align: right; flex-shrink: 0; }
  .doc-title { display: inline-block; background: #312e81; color: #fff; font-weight: 700; font-size: 12px; letter-spacing: .14em; padding: 5px 12px; border-radius: 4px; }
  .doc-sub { font-size: 9.5px; color: #6b7280; margin-top: 4px; letter-spacing: .04em; }
  .cancel { margin-top: 6px; color: #dc2626; border: 2px solid #dc2626; display: inline-block; padding: 1px 10px; font-weight: 800; letter-spacing: .1em; transform: rotate(-4deg); }

  .meta { display: grid; grid-template-columns: repeat(4, 1fr); border: 1px solid #e5e7eb; border-radius: 6px; margin-top: 12px; overflow: hidden; }
  .meta > div { padding: 7px 10px; border-right: 1px solid #e5e7eb; }
  .meta > div:last-child { border-right: 0; }
  .label { font-size: 8.5px; font-weight: 600; text-transform: uppercase; letter-spacing: .08em; color: #6b7280; margin-bottom: 2px; }

  .parties { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 10px; }
  .box { border: 1px solid #e5e7eb; border-radius: 6px; padding: 8px 10px; }
  .box .name { font-size: 12.5px; font-weight: 700; }

  table { width: 100%; border-collapse: collapse; }
  .items { margin-top: 12px; }
  .items thead { display: table-header-group; }
  .items th { background: #eef2ff; color: #312e81; font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; padding: 7px 6px; text-align: left; border-top: 1px solid #c7d2fe; border-bottom: 1px solid #c7d2fe; }
  .items th.num { text-align: right; } .items th.c { text-align: center; }
  .items td { padding: 6px 6px; border-bottom: 1px solid #f0f0f3; vertical-align: top; }
  .items tbody tr:nth-child(even) td { background: #fafafb; }
  .items tr { break-inside: avoid; page-break-inside: avoid; }
  .item { font-weight: 500; }
  .items tfoot td { border-top: 1.5px solid #111827; border-bottom: 0; font-weight: 700; padding-top: 7px; }

  .after { display: grid; grid-template-columns: 1fr 74mm; gap: 14px; margin-top: 12px; break-inside: avoid; page-break-inside: avoid; }
  .totals td { padding: 3.5px 8px; }
  .totals tr.grand td { background: #312e81; color: #fff; font-size: 14px; font-weight: 800; padding: 8px; }
  .totals tr.grand td:first-child { border-radius: 5px 0 0 5px; } .totals tr.grand td:last-child { border-radius: 0 5px 5px 0; }
  .totals tr.due td { color: #b91c1c; font-weight: 700; }
  .words { margin-top: 6px; font-size: 10px; color: #374151; }
  .gst th { font-size: 8.5px; text-transform: uppercase; letter-spacing: .06em; color: #6b7280; text-align: left; padding: 4px 6px; border-bottom: 1px solid #e5e7eb; }
  .gst th.num { text-align: right; }
  .gst td { padding: 3.5px 6px; border-bottom: 1px solid #f3f4f6; }
  .section-title { font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; color: #6b7280; margin: 0 0 4px; }
  .note { margin-top: 10px; padding: 7px 10px; border-left: 3px solid #312e81; background: #f8fafc; border-radius: 0 6px 6px 0; }

  .foot { display: grid; grid-template-columns: 1fr 60mm; gap: 16px; margin-top: 16px; padding-top: 10px; border-top: 1px solid #e5e7eb; break-inside: avoid; page-break-inside: avoid; }
  .terms ol { margin: 0; padding-left: 15px; color: #374151; font-size: 9.5px; }
  .terms li { margin: 1px 0; }
  .sign { text-align: right; align-self: end; }
  .sign .line { height: 40px; border-bottom: 1px solid #9ca3af; margin-bottom: 4px; }
  .thanks { text-align: center; margin-top: 14px; color: #6b7280; font-size: 9.5px; letter-spacing: .02em; }
</style></head>
<body><div class="sheet">
  <div class="head">
    <div class="shop-lines">
      <h1 class="shop">${esc(shopName)}</h1>
      ${seller.name && seller.legalName && seller.legalName !== seller.name ? `<div class="strong">${esc(seller.name)}</div>` : ""}
      ${seller.address ? `<div>${esc(seller.address)}</div>` : ""}
      <div>${[seller.phone && `Ph: ${esc(seller.phone)}`, seller.gstin && `<strong>GSTIN: ${esc(seller.gstin)}</strong>`].filter(Boolean).join(" &nbsp;·&nbsp; ")}</div>
    </div>
    <div class="doc">
      <div class="doc-title">${title}</div>
      <div class="doc-sub">${noGst ? "GST NOT CHARGED" : "ORIGINAL FOR RECIPIENT"}</div>
      ${cancelled ? '<div class="cancel">CANCELLED</div>' : ""}
    </div>
  </div>

  <div class="meta">
    <div><div class="label">Invoice no.</div><div class="strong">${esc(invoice.invoiceNo)}</div></div>
    <div><div class="label">Date</div><div>${esc(invoice.date)}</div></div>
    <div><div class="label">Payment</div><div>${esc(FINANCE_LABELS[invoice.financeType] || "Paid")}</div></div>
    <div><div class="label">${noGst ? "Store" : "Place of supply"}</div><div>${noGst ? esc(seller.storeName || "") : `State ${esc(buyer.stateCode || seller.stateCode || "")}${igst ? " (IGST)" : ""}`}</div></div>
  </div>

  <div class="parties">
    <div class="box">
      <div class="label">Bill to</div>
      <div class="name">${esc(buyer.name)}</div>
      ${buyer.phone ? `<div class="muted">Ph: ${esc(buyer.phone)}</div>` : ""}
      ${buyer.address ? `<div class="muted">${esc(buyer.address)}</div>` : ""}
      ${buyer.gstin || buyer.pan ? `<div class="muted">${[buyer.gstin && `GSTIN ${esc(buyer.gstin)}`, buyer.pan && `PAN ${esc(buyer.pan)}`].filter(Boolean).join(" · ")}</div>` : ""}
    </div>
    <div class="box">
      <div class="label">${noGst ? "Supply" : "Tax"}</div>
      <div>${noGst ? "Without GST" : igst ? "Inter-state supply (IGST)" : "Intra-state supply (CGST + SGST)"}</div>
      <div class="muted">${seller.storeName ? `Store: ${esc(seller.storeName)}` : ""}${!noGst && seller.stateCode ? ` · State code ${esc(seller.stateCode)}` : ""}</div>
      ${noGst ? "" : '<div class="muted">Prices are inclusive of GST</div>'}
    </div>
  </div>

  <table class="items">
    <thead><tr>
      <th class="c" style="width:28px">#</th><th>Item</th>${noGst ? "" : '<th class="c" style="width:62px">HSN</th>'}
      <th class="num" style="width:62px">Qty</th><th class="num" style="width:80px">Rate</th>${noGst ? "" : '<th class="num" style="width:44px">GST</th>'}
      <th class="num" style="width:92px">Amount</th>
    </tr></thead>
    <tbody>${rows}</tbody>
    <tfoot><tr>
      <td></td><td>Total (${invoice.lines.length} item${invoice.lines.length === 1 ? "" : "s"})</td>${noGst ? "" : "<td></td>"}
      <td class="num">${esc(Math.round(totalQty * 1000) / 1000)}</td><td></td>${noGst ? "" : "<td></td>"}
      <td class="num">${money(invoice.grossTotal)}</td>
    </tr></tfoot>
  </table>

  <div class="after">
    <div>
      ${
        gstRows
          ? `<p class="section-title">GST summary</p>
      <table class="gst"><thead><tr><th>Rate</th><th class="num">Taxable</th>${igst ? '<th class="num">IGST</th>' : '<th class="num">CGST</th><th class="num">SGST</th>'}<th class="num">Total tax</th></tr></thead><tbody>${gstRows}</tbody></table>`
          : ""
      }
      ${paymentRows ? `<p class="section-title" style="margin-top:10px">Payments received</p><table class="gst"><tbody>${paymentRows}</tbody></table>` : ""}
      ${finance ? `<div class="note">${finance}</div>` : ""}
    </div>
    <div>
      <table class="totals">
        ${noGst ? "" : `<tr><td>Taxable value</td><td class="num">${money(invoice.taxable)}</td></tr>`}
        ${noGst ? "" : igst ? `<tr><td>IGST</td><td class="num">${money(invoice.igst)}</td></tr>` : `<tr><td>CGST</td><td class="num">${money(invoice.cgst)}</td></tr><tr><td>SGST</td><td class="num">${money(invoice.sgst)}</td></tr>`}
        ${invoice.discount ? `<tr><td>Discount (included)</td><td class="num">− ${money(invoice.discount)}</td></tr>` : ""}
        <tr class="grand"><td>Grand total</td><td class="num">${money(invoice.grossTotal)}</td></tr>
        ${balance ? `<tr><td>Received</td><td class="num">${money(invoice.amountPaid || 0)}</td></tr><tr class="due"><td>Balance due</td><td class="num">${money(invoice.balanceDue)}</td></tr>` : ""}
      </table>
      <div class="words"><span class="label" style="display:block">Amount in words</span>${esc(amountInWords(invoice.grossTotal))}</div>
    </div>
  </div>

  <div class="foot">
    <div class="terms">
      ${terms.length ? `<p class="section-title">Terms &amp; conditions</p><ol>${terms.map((t) => `<li>${esc(t)}</li>`).join("")}</ol>` : '<div class="muted" style="font-size:9.5px">This is a computer generated invoice.</div>'}
    </div>
    <div class="sign">
      <div class="strong">For ${esc(shopName)}</div>
      <div class="line"></div>
      <div class="muted">Authorised signatory</div>
    </div>
  </div>
  <div class="thanks">Thank you for shopping with us! &nbsp;·&nbsp; Dhanyavaad, phir padhariye</div>
</div>
${PRINT_SCRIPT}
</body></html>`;
}

// 3-inch thermal receipt: one narrow column, no colour fills, big total
function thermalHtml({ invoice, payments, contract, nbfcCase, terms }) {
  const seller = invoice.seller || {};
  const buyer = invoice.customer || {};
  const noGst = invoice.taxMode === "NONE";
  const igst = invoice.igst > 0;
  const shopName = seller.legalName || seller.name || "";
  const finance = financeNote({ invoice, contract, nbfcCase });
  const paid = payments.filter((p) => (p.purpose === "SALE" || p.purpose === "DUE") && p.status !== "REVERSED");

  const rows = invoice.lines
    .map(
      (l) => `<tr><td colspan="3" class="item">${esc(l.name)}${l.imei ? ` <span class="sub">IMEI ${esc(l.imei)}</span>` : ""}</td></tr>
      <tr class="line"><td>${qtyText(l)} × ${money(rate(l))}</td><td class="num">${noGst ? "" : `${esc(l.gstRatePct)}%`}</td><td class="num strong">${money(l.gross)}</td></tr>`
    )
    .join("");

  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Bill ${esc(invoice.invoiceNo)}</title>
<style>
  @page { size: 80mm auto; margin: 3mm; }
  * { box-sizing: border-box; }
  body { width: 72mm; margin: 0 auto; font: 11px/1.35 "Segoe UI", Roboto, Arial, sans-serif; color: #000; }
  .c { text-align: center; } .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .strong { font-weight: 700; } .sub { font-size: 9.5px; }
  h1 { font-size: 15px; margin: 0; text-align: center; }
  .rule { border-top: 1px dashed #000; margin: 5px 0; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 1px 0; vertical-align: top; }
  .item { padding-top: 3px; font-weight: 600; }
  .grand td { font-size: 15px; font-weight: 800; padding-top: 3px; }
  ol { margin: 0; padding-left: 14px; font-size: 9.5px; }
</style></head>
<body>
  <h1>${esc(shopName)}</h1>
  <div class="c">${esc(seller.address || "")}</div>
  <div class="c">${[seller.phone && `Ph ${esc(seller.phone)}`, seller.gstin && `GSTIN ${esc(seller.gstin)}`].filter(Boolean).join(" · ")}</div>
  <div class="rule"></div>
  <div class="c strong">${noGst ? "INVOICE" : "TAX INVOICE"}${invoice.status === "CANCELLED" ? " — CANCELLED" : ""}</div>
  <table><tr><td>No: <strong>${esc(invoice.invoiceNo)}</strong></td><td class="num">${esc(invoice.date)}</td></tr></table>
  <div>To: ${esc(buyer.name)}${buyer.phone ? ` (${esc(buyer.phone)})` : ""}</div>
  <div class="rule"></div>
  <table>${rows}</table>
  <div class="rule"></div>
  <table>
    ${noGst ? "" : `<tr><td>Taxable</td><td class="num">${money(invoice.taxable)}</td></tr>`}
    ${noGst ? "" : igst ? `<tr><td>IGST</td><td class="num">${money(invoice.igst)}</td></tr>` : `<tr><td>CGST</td><td class="num">${money(invoice.cgst)}</td></tr><tr><td>SGST</td><td class="num">${money(invoice.sgst)}</td></tr>`}
    ${invoice.discount ? `<tr><td>Discount</td><td class="num">− ${money(invoice.discount)}</td></tr>` : ""}
    <tr class="grand"><td>TOTAL</td><td class="num">${money(invoice.grossTotal)}</td></tr>
    ${paid.map((p) => `<tr><td>${esc(METHOD_LABELS[p.method] || p.method)}</td><td class="num">${money(p.amount)}</td></tr>`).join("")}
    ${invoice.balanceDue > 0 && invoice.status !== "CANCELLED" ? `<tr class="strong"><td>Balance due</td><td class="num">${money(invoice.balanceDue)}</td></tr>` : ""}
  </table>
  <div class="sub">${esc(amountInWords(invoice.grossTotal))}</div>
  ${finance ? `<div class="rule"></div><div class="sub">${finance}</div>` : ""}
  ${terms.length ? `<div class="rule"></div><div class="strong sub">Terms &amp; conditions</div><ol>${terms.map((t) => `<li>${esc(t)}</li>`).join("")}</ol>` : ""}
  <div class="rule"></div>
  <div class="c strong">Thank you! Visit again</div>
${PRINT_SCRIPT}
</body></html>`;
}
